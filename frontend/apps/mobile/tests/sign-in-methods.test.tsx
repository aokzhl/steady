import { act, fireEvent, render, screen, within } from '@testing-library/react-native'
import { AccountMenu, accountStore } from '@/modules/account'
import { fakeSso, mailCode, offline, settle, type Google } from './account-sso'
import { browser, phone } from './fake-phone'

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

const anna = 'anna@gmail.com'
const boris = 'boris@example.test'
const password = 'long enough'
const press = (id: string) => act(async () => void fireEvent.press(screen.getByTestId(id)))
const type = (id: string, text: string) =>
  act(async () => void fireEvent.changeText(screen.getByTestId(id), text))

async function openPage() {
  await render(
    <AccountMenu
      close={() => {}}
      holdScreen={() => {}}
      saveInput={async () => null}
      unsentChanges={async () => 0}
    />,
  )
  await settle()
}
async function comeBack(google: Google) {
  const url = mockSso.googleReturns(google)
  await act(async () => browser.end?.({ type: 'success', url }))
  await settle()
}
/** The page of the account of Boris, who signs in with a password. */
async function openAccount(google: string | null = null) {
  mockSso.add(boris, { password, google })
  await accountStore.signIn({ email: boris, password })
  await openPage()
}
const refreshToken = () =>
  (
    JSON.parse(mockSso.keychain.get('steady.native-session')!) as {
      tokens: { refresh_token: string }
    }
  ).tokens.refresh_token

beforeEach(async () => {
  await accountStore.restore()
  if (accountStore.account || accountStore.lapsed) await accountStore.signOut()
  await settle()
  mockSso.reset()
  phone.reset()
  Object.assign(browser, { pages: [], isMissing: false, end: null })
})

test('Google is linked through the browser, and a cancel leaves it as it was', async () => {
  await openAccount()
  expect(screen.getByText('Не привязан')).toBeVisible()
  expect(screen.getByText('Задан')).toBeVisible()
  await press('link-google')
  await settle()
  expect(mockSso.sentTo('/account/sign-in-methods/google/start')[0]?.refresh_token).toBe(
    refreshToken(),
  )
  expect(screen.getByText('Продолжите в браузере')).toBeVisible()
  await press('cancel-link')
  await settle()
  expect(screen.getByText('Не привязан')).toBeVisible()
  await press('link-google')
  await settle()
  await act(async () => browser.end?.({ type: 'cancel' }))
  await settle()
  expect(screen.getByText('Не привязан')).toBeVisible()
  expect(screen.queryByRole('alert')).toBeNull()

  await press('link-google')
  await settle()
  await comeBack({ email: anna })
  expect(screen.getByText(anna)).toBeVisible()
  expect(screen.getByTestId('unlink-google')).toBeVisible()
})

test('a Google of another account is refused, and nothing changes', async () => {
  mockSso.add('vera@example.test', { google: anna })
  await openAccount()
  await press('link-google')
  await settle()
  await comeBack({ email: anna })
  expect(
    screen.getByText(
      'Этот Google уже привязан к другому аккаунту. Выберите другой Google или отвяжите этот в том аккаунте.',
    ),
  ).toBeVisible()
  expect(screen.getByText('Не привязан')).toBeVisible()
})

test('Google is unlinked after a question', async () => {
  await openAccount(anna)
  await press('unlink-google')
  const dialog = within(screen.getByTestId('ask-dialog'))
  expect(dialog.getByText('Отвязать Google?')).toBeVisible()
  expect(
    dialog.getByText(/больше не получится\. Все устройства, кроме этого, выйдут из аккаунта\./),
  ).toBeVisible()
  await press('ask-cancel')
  expect(screen.getByText(anna)).toBeVisible()
  await press('unlink-google')
  await press('ask-confirm')
  await settle()
  expect(screen.getByText('Не привязан')).toBeVisible()
  expect(accountStore.account?.email).toBe(boris)
})

test('a Google with the email of the account is told to come back', async () => {
  await openAccount(boris)
  await press('unlink-google')
  expect(
    screen.getByText(/Если снова войти через этот Google, он привяжется опять\./),
  ).toBeVisible()
  await press('ask-cancel')
})

test('the last way in stays until there is a password, which the code of a letter sets', async () => {
  mockSso.add(anna, { google: anna })
  await openPage()
  await press('continue-with-google')
  await settle()
  await comeBack({ email: anna })
  expect(screen.getByText('Не задан')).toBeVisible()
  expect(screen.getByTestId('unlink-google')).toBeDisabled()
  expect(screen.getByTestId('last-method')).toBeVisible()

  await press('set-password')
  await settle()
  expect(screen.getByRole('header', { name: 'Задать пароль' })).toBeVisible()
  expect(screen.getByText(/С новым паролем остальные устройства выйдут/)).toBeVisible()
  await type('method-code', '111111')
  await type('method-password', password)
  await press('save-password')
  await settle()
  expect(screen.getByText('Неверный или истёкший код')).toBeVisible()
  await type('method-code', mailCode)
  await press('save-password')
  await settle()
  // This device stays: sso is told which session is its own.
  expect(mockSso.sentTo('/password-resets/confirmation').at(-1)).toEqual({
    ...{ email: anna, code: mailCode, password },
    refresh_token: refreshToken(),
  })
  expect(screen.getByRole('header', { name: 'Аккаунт Steady' })).toBeVisible()
  expect(screen.getByText('Задан')).toBeVisible()
  expect(screen.getByTestId('unlink-google')).toBeEnabled()
  expect(screen.queryByTestId('last-method')).toBeNull()
})

test('«←» leaves the new password, and the list is there again', async () => {
  await openAccount()
  await press('set-password')
  await settle()
  expect(screen.getByRole('header', { name: 'Сменить пароль' })).toBeVisible()
  await press('page-back')
  expect(screen.getByRole('header', { name: 'Аккаунт Steady' })).toBeVisible()
})

test('a list that could not be read is read again', async () => {
  mockSso.answers['/account/sign-in-methods'] = [offline]
  await openAccount()
  expect(screen.getByText('Нет сети. Проверьте соединение и повторите попытку.')).toBeVisible()
  await press('read-methods')
  await settle()
  expect(screen.getByText('Не привязан')).toBeVisible()
  expect(screen.queryByRole('alert')).toBeNull()
})

test('a closed session has no ways to sign in, only the sign-in', async () => {
  await openAccount(anna)
  mockSso.closeSessions()
  await press('unlink-google')
  await press('ask-confirm')
  await settle()
  expect(screen.getByRole('header', { name: 'Вход в Steady' })).toBeVisible()
  expect(screen.getByText(/Сессия boris@example.test завершилась/)).toBeVisible()
  expect(screen.queryByText('Способы входа')).toBeNull()
  expect(mockSso.accounts[0]?.google).toBe(anna)
})
