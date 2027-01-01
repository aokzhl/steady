import { act, fireEvent, render, screen } from '@testing-library/react-native'
import { AccountMenu, accountStore } from '@/modules/account'
import { fakeSso, mailCode, offline, settle } from './account-sso'
import { goBack, phone } from './fake-phone'

// Expo's Jest preset loads CommonJS. Exercise the same MobX store through its Node entry.
jest.mock('mobx', () => jest.requireActual('mobx/dist/index.js'))
jest.mock('mobx-react-lite', () => jest.requireActual('mobx-react-lite/dist/index.js'))
const mockSso = fakeSso()
jest.mock('expo/fetch', () => ({ fetch: (request: Request) => mockSso.fetch(request) }))
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) => mockSso.keychain.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void mockSso.keychain.set(key, value),
  deleteItemAsync: async (key: string) => void mockSso.keychain.delete(key),
}))

const email = 'anna@example.test'
const password = 'long enough'
const notSent = 'Не удалось отправить письмо с кодом. Повторите попытку.'
const press = (id: string) => act(async () => void fireEvent.press(screen.getByTestId(id)))
const type = (id: string, text: string) =>
  act(async () => void fireEvent.changeText(screen.getByTestId(id), text))
const title = (name: string) => screen.getByRole('header', { name })

const close = jest.fn()
beforeEach(async () => {
  await accountStore.restore()
  if (accountStore.account || accountStore.lapsed) await accountStore.signOut()
  await settle()
  mockSso.reset()
  phone.reset()
  close.mockClear()
  await render(
    <AccountMenu
      close={close}
      holdScreen={() => {}}
      saveInput={async () => null}
      unsentChanges={async () => 0}
    />,
  )
  await settle()
})

async function signUp() {
  await press('open-sign-up')
  await type('sign-up-email', ` ${email} `)
  await type('sign-up-password', password)
  await press('submit-sign-up')
  await settle()
}
async function enterCode(code: string) {
  await type('confirm-code', code)
  await press('confirm-email')
  await settle()
}

test('a registration asks for the code of the letter and signs in', async () => {
  await press('open-sign-up')
  expect(title('Регистрация')).toBeVisible()
  expect(screen.getByTestId('continue-with-google')).toBeVisible()
  await type('sign-up-email', email)
  await type('sign-up-password', 'short')
  await press('submit-sign-up')
  expect(screen.getByText('Пароль короче 8 символов.')).toBeVisible()
  await type('sign-up-password', password)
  mockSso.answers['/accounts'] = [() => ({ status: 503 })]
  await press('submit-sign-up')
  await settle()
  expect(screen.getByText(notSent)).toBeVisible()
  expect(screen.getByText('Повторить')).toBeVisible()
  await press('submit-sign-up')
  await settle()
  expect(title('Подтвердите email')).toBeVisible()
  expect(screen.getByText(/Код из 6 цифр отправлен на/)).toBeVisible()
  await enterCode('111111')
  expect(screen.getByText('Неверный или истёкший код')).toBeVisible()
  await enterCode(mailCode)
  expect(mockSso.sentTo('/accounts/confirmation').at(-1)).toEqual({
    email,
    code: mailCode,
    password,
  })
  expect(accountStore.account?.email).toBe(email)
  expect(close).toHaveBeenCalledTimes(1)
  expect([...mockSso.keychain.values(), ...phone.kept.values()].join()).not.toContain(password)
})

test('the email can be changed, and every «back» leads one step back', async () => {
  await signUp()
  await press('change-email')
  expect(title('Регистрация')).toBeVisible()
  expect(screen.getByTestId('sign-up-email')).toHaveDisplayValue(` ${email} `)
  await press('submit-sign-up')
  await settle()
  await act(async () => void goBack())
  expect(title('Регистрация')).toBeVisible()
  await act(async () => void goBack())
  expect(title('Вход в Steady')).toBeVisible()
  await press('open-sign-up')
  await press('have-account')
  expect(title('Вход в Steady')).toBeVisible()
  expect(close).not.toHaveBeenCalled()
})

test('another code is sent after a minute, and a limit leaves the last one good', async () => {
  const now = jest.spyOn(Date, 'now')
  await signUp()
  expect(screen.getByTestId('resend-code')).toBeDisabled()
  now.mockReturnValue(Date.now() + 61_000)
  await press('change-email')
  mockSso.answers['/accounts'] = [() => ({ status: 429, headers: { 'Retry-After': '1500' } })]
  await press('submit-sign-up')
  await settle()
  expect(screen.getByText('Слишком много запросов. Повторите через 25 мин.')).toBeVisible()
  await press('have-code')
  expect(screen.getByText(/Введите последний код, отправленный на/)).toBeVisible()
  await enterCode(mailCode)
  expect(accountStore.account?.email).toBe(email)
  now.mockRestore()
})

test('a sign-in with an email that waits for its code goes on with a new letter', async () => {
  await signUp()
  await press('change-email')
  await press('have-account')
  await type('sign-in-email', email)
  await type('sign-in-password', password)
  await press('submit-sign-in')
  await settle()
  expect(title('Подтвердите email')).toBeVisible()
  expect(mockSso.sentTo('/accounts/confirmation/code')).toEqual([{ email }])
  await enterCode(mailCode)
  expect(accountStore.account?.email).toBe(email)
})

test('an accepted code whose sign-in failed leaves the password for «Войти»', async () => {
  await signUp()
  mockSso.answers['/sessions'] = [offline]
  await enterCode(mailCode)
  expect(title('Вход в Steady')).toBeVisible()
  expect(screen.getByText('Email подтверждён. Войдите в аккаунт.')).toBeVisible()
  expect(
    screen.getByText('Не удалось войти. Проверьте соединение и попробуйте ещё раз.'),
  ).toBeVisible()
  await press('submit-sign-in')
  await settle()
  expect(accountStore.account?.email).toBe(email)
})

test('a code whose answer was lost is settled by a sign-in', async () => {
  await signUp()
  mockSso.answers['/accounts/confirmation'] = [
    () => {
      // sso has taken the code, and the phone does not hear of it.
      mockSso.add(email, { password })
      return offline()
    },
    () => ({ status: 400 }),
  ]
  await enterCode(mailCode)
  expect(screen.getByText('Не удалось проверить код. Повторите попытку.')).toBeVisible()
  mockSso.answers['/sessions'] = [() => ({ status: 401 })]
  await enterCode(mailCode)
  expect(screen.getByText('Неверный или истёкший код')).toBeVisible()
  expect(title('Подтвердите email')).toBeVisible()
})
