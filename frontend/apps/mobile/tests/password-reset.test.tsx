import { act, fireEvent, render, screen } from '@testing-library/react-native'
import { AccessibilityInfo, BackHandler } from 'react-native'
import { AccountMenu, accountStore } from '@/modules/account'

// Expo's Jest preset loads CommonJS. Exercise the same MobX store through its Node entry.
jest.mock('mobx', () => jest.requireActual('mobx/dist/index.js'))
jest.mock('mobx-react-lite', () => jest.requireActual('mobx-react-lite/dist/index.js'))
// sso, Focus and the Keychain stand behind the device's network and secure store.
const mockKeychain = new Map<string, string>()
const mockRequest = jest.fn<Promise<Response>, [Request]>()
jest.mock('expo/fetch', () => ({ fetch: (request: Request) => mockRequest(request) }))
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) => mockKeychain.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => {
    mockKeychain.set(key, value)
  },
}))

const accountA = { id: 'ead06aae-43ad-4178-96e7-9e83d159c4a0', email: 'a@example.test' }
const accountB = { id: '01e5e0dc-b55f-4281-a7cd-7974a4b8fa78', email: 'b@example.test' }
const newPassword = 'correct horse'
const codeSent = 'Код из 6 цифр отправлен на b@example.test.'
const notSent = 'Не удалось отправить письмо с кодом. Повторите попытку.'
const notChecked = 'Не удалось проверить код. Повторите попытку.'
const wrongCode = 'Неверный или истёкший код'

/** The passwords sso knows. */
let passwords: Record<string, string> = {}
/** What sso answers instead of its usual answer to a path, one for each request. */
let answers: Record<string, (() => Response | Promise<Response>)[]> = {}
let sent: { path: string; body: Record<string, string> }[] = []
let issued = 0

const answer = (status: number, headers = {}) => new Response(null, { status, headers })
const offline = (): Response => {
  throw new TypeError('Network unavailable')
}
const sentTo = (path: string) => sent.filter((it) => it.path === path).map(({ body }) => body)

const announced = jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions')

beforeEach(async () => {
  jest.useFakeTimers({ now: Date.parse('2026-12-23T10:00:00Z') })
  passwords = { [accountA.email]: 'test-password', [accountB.email]: 'forgotten' }
  answers = {}
  sent = []
  announced.mockClear()
  mockRequest.mockImplementation(async (request) => {
    const path = new URL(request.url).pathname
    const account = [accountA, accountB]
    if (path === '/account') {
      const access = request.headers.get('authorization') ?? ''
      const owner = account.find((it) => access.startsWith(`Bearer ${it.id}.`))
      return owner ? Response.json(owner) : answer(401)
    }
    const body = (await request.json()) as Record<string, string>
    sent.push({ path, body })
    const special = answers[path]?.shift()
    if (special) return special()
    if (path === '/password-resets') return answer(202)
    if (path === '/password-resets/confirmation') {
      if (body.code !== '246810') return answer(400)
      passwords[body.email!] = body.password!
      return answer(204)
    }
    if (path === '/sessions') {
      const owner = account.find((it) => it.email === body.email)
      if (!owner || passwords[owner.email] !== body.password) return answer(401)
      issued++
      return Response.json({ access_token: `${owner.id}.${issued}`, refresh_token: `r${issued}` })
    }
    return answer(204)
  })
  await accountStore.restore()
  if (accountStore.account || accountStore.lapsed) await accountStore.signOut()
  accountStore.dismissSignIn()
  sent = []
})
afterEach(() => jest.useRealTimers())

const press = (id: string) => act(() => fireEvent.press(screen.getByTestId(id)))
const type = (id: string, text: string) =>
  act(() => fireEvent.changeText(screen.getByTestId(id), text))
const wait = (seconds: number) => act(() => jest.advanceTimersByTime(seconds * 1000))

async function openAccount(unsent = 0) {
  const close = jest.fn()
  const holdScreen = jest.fn()
  await render(
    <AccountMenu
      close={close}
      holdScreen={holdScreen}
      saveInput={async () => null}
      unsentChanges={async () => unsent}
    />,
  )
  return { close, holdScreen }
}

/** From the sign-in to the step with the code. */
async function getCode(email = accountB.email) {
  await press('forgot-password')
  await type('reset-email', ` ${email} `)
  await press('request-code')
}

async function changePassword(code = '246810', password = newPassword) {
  await type('reset-code', code)
  await type('new-password', password)
  await press('change-password')
}

test('a forgotten password is replaced by a code from the letter and signs in', async () => {
  const { close, holdScreen } = await openAccount()
  expect(screen.getByText('Нет аккаунта? Создайте его в Steady для Mac.')).toBeVisible()
  await type('sign-in-email', accountB.email)
  await type('sign-in-password', 'not this one')
  await press('forgot-password')
  expect(screen.getByRole('header', { name: 'Восстановление пароля' })).toBeVisible()
  expect(screen.getByTestId('reset-email')).toHaveDisplayValue(accountB.email)
  expect(holdScreen).toHaveBeenLastCalledWith(true)
  await press('request-code')
  expect(sentTo('/password-resets')).toEqual([{ email: accountB.email }])
  expect(screen.getByText(codeSent)).toBeVisible()
  expect(announced).toHaveBeenCalledWith(codeSent, { queue: true })
  // The password that did not come to mind is not offered as the new one.
  expect(screen.getByTestId('new-password')).toHaveDisplayValue('')

  // A code pasted from the letter comes with spaces.
  await changePassword(' 246 810 ')
  expect(sentTo('/password-resets/confirmation')).toEqual([
    { email: accountB.email, code: '246810', password: newPassword },
  ])
  expect(accountStore.account).toEqual(accountB)
  expect(close).toHaveBeenCalledTimes(1)
  expect([...mockKeychain.values()].join()).not.toContain(newPassword)
})

test('an incomplete code and a short password are told under their fields', async () => {
  await openAccount()
  await getCode()
  await changePassword('2468', 'short')
  expect(screen.getByText('Введите код из 6 цифр')).toBeVisible()
  expect(screen.getByText('Пароль короче 8 символов.')).toBeVisible()
  expect(sentTo('/password-resets/confirmation')).toEqual([])
  // The next digit is no mistake yet, and neither is a password still being typed.
  await type('reset-code', '24681')
  await type('new-password', 'shorter')
  expect(screen.queryByRole('alert')).toBeNull()
})

test('what is typed faster than the screen answers is neither lost nor written back', async () => {
  answers['/password-resets/confirmation'] = [() => answer(400)]
  await openAccount()
  await getCode()
  await changePassword('111111')
  expect(screen.getByText(wrongCode)).toBeVisible()
  const field = screen.getByTestId('reset-code')
  // A slow phone sends a text that the screen has not seen between two others.
  await act(() => {
    for (const text of ['2', '24', '246', '24', '246', '2468', '24681', '246810'])
      fireEvent.changeText(field, text)
  })
  expect(screen.queryByText(wrongCode)).toBeNull()
  // The same field, and no text of React in it that could take the place of a newer one.
  expect(screen.getByTestId('reset-code')).toBe(field)
  expect(field.props.value).toBeUndefined()
  expect(field.props.defaultValue).toBe('')
  await press('change-password')
  expect(sentTo('/password-resets/confirmation').at(-1)).toMatchObject({ code: '246810' })
})

test('a request that failed keeps the step and never says the code was sent', async () => {
  answers['/password-resets'] = [
    offline,
    () => answer(503),
    () => answer(422),
    () => answer(429, { 'Retry-After': '1500' }),
  ]
  await openAccount()
  await getCode()
  expect(screen.getByText(notSent)).toBeVisible()
  expect(announced).toHaveBeenLastCalledWith(notSent, { queue: true })
  expect(screen.getByRole('button', { name: 'Повторить' })).toBeVisible()
  await press('request-code')
  expect(screen.getByText(notSent)).toBeVisible()
  await press('request-code')
  expect(screen.getByText('Проверьте email.')).toBeVisible()
  await press('request-code')
  expect(screen.getByText('Слишком много запросов. Повторите через 25 мин.')).toBeVisible()

  // The last code of the hour still works.
  await press('have-code')
  expect(
    screen.getByText(`Введите последний код, отправленный на ${accountB.email}.`),
  ).toBeVisible()
  await changePassword()
  expect(accountStore.account).toEqual(accountB)
})

test('a request within a minute goes on with the code already sent', async () => {
  answers['/password-resets'] = [() => answer(429, { 'Retry-After': '20' })]
  await openAccount()
  await getCode()
  expect(
    screen.getByText(`Введите последний код, отправленный на ${accountB.email}.`),
  ).toBeVisible()
  expect(screen.getByText('Отправить код ещё раз через 0:20')).toBeVisible()
})

test('one more code waits for its minute, also while the app is away, and is told', async () => {
  await openAccount()
  await getCode()
  expect(screen.getByText('Отправить код ещё раз через 1:00')).toBeVisible()
  // A screen reader hears the same name every second.
  expect(screen.getByRole('button', { name: 'Отправить код ещё раз' })).toBeDisabled()
  expect(screen.getByTestId('resend-code')).toHaveProp('accessibilityHint', 'Можно через минуту')
  await type('reset-code', '111111')
  await type('new-password', newPassword)
  // The app sleeps in the background, and its clock goes on.
  jest.setSystemTime(Date.now() + 40_000)
  await wait(1)
  expect(screen.getByText('Отправить код ещё раз через 0:19')).toBeVisible()
  await wait(19)

  // The limit is told in words until its last minute, and the code entered stays.
  answers['/password-resets'] = [() => answer(429, { 'Retry-After': '3300' })]
  await press('resend-code')
  expect(screen.getByText('Слишком много запросов. Повторите через 55 мин.')).toBeVisible()
  expect(screen.queryByTestId('resend-code')).toBeNull()
  expect(screen.getByTestId('reset-code')).toHaveDisplayValue('111111')
  await wait(3240)
  expect(screen.getByText('Отправить код ещё раз через 1:00')).toBeVisible()
  announced.mockClear()
  await wait(60)
  expect(announced.mock.calls).toEqual([['Код можно отправить ещё раз.', { queue: true }]])

  announced.mockClear()
  await press('resend-code')
  expect(announced).toHaveBeenCalledWith(codeSent, { queue: true })
  expect(screen.getByTestId('reset-code')).toHaveDisplayValue('')
  expect(screen.getByTestId('new-password')).toHaveDisplayValue(newPassword)
  expect(screen.getByText('Отправить код ещё раз через 1:00')).toBeVisible()
})

test('a refused code is told at the code until it is changed', async () => {
  answers['/password-resets/confirmation'] = [() => answer(400), () => answer(429)]
  await openAccount()
  await getCode()
  await changePassword('111111')
  expect(screen.getByText(wrongCode)).toBeVisible()
  await press('change-password')
  expect(screen.getByText('Слишком много попыток — запросите новый код')).toBeVisible()
  // Nothing suggests that sso took the password, so it is not tried.
  expect(sentTo('/sessions')).toEqual([])
  await type('reset-code', '24681')
  expect(screen.queryByText('Слишком много попыток — запросите новый код')).toBeNull()
})

test('a lost answer to an accepted code does not turn it into a wrong one', async () => {
  answers['/password-resets/confirmation'] = [
    () => {
      passwords[accountB.email] = newPassword
      return offline()
    },
    () => answer(400),
  ]
  const { close } = await openAccount()
  await getCode()
  await changePassword()
  expect(screen.getByText(notChecked)).toBeVisible()
  expect(sentTo('/sessions')).toEqual([])
  await press('change-password')
  expect(accountStore.account).toEqual(accountB)
  expect(close).toHaveBeenCalled()
})

test('the password of a lost answer signs in and is named when another was typed after it', async () => {
  const accept = () => {
    passwords[accountB.email] = newPassword
    return offline()
  }
  // Another one was tried before, and only its answer tells that sso does not have it.
  answers['/password-resets/confirmation'] = [offline, accept, offline, () => answer(400)]
  const { close, holdScreen } = await openAccount()
  await getCode()
  await changePassword('246810', 'typed before')
  await changePassword()
  await changePassword('246810', 'typed the second time')
  await press('change-password')
  expect(accountStore.account).toEqual(accountB)
  const note = 'Действует пароль, введённый в первый раз.'
  expect(screen.getByText(note)).toBeVisible()
  expect(announced).toHaveBeenCalledWith(note, { queue: true })
  expect(holdScreen).toHaveBeenLastCalledWith(false)
  expect(close).not.toHaveBeenCalled()
  await press('close-account')
  expect(close).toHaveBeenCalled()
})

test('a code from an earlier letter is entered without a new request', async () => {
  await openAccount()
  await press('forgot-password')
  await press('have-code')
  expect(screen.getByText('Введите email')).toBeVisible()
  await type('reset-email', accountB.email)
  await press('have-code')
  await changePassword()
  expect(sentTo('/password-resets')).toEqual([])
  expect(accountStore.account).toEqual(accountB)
})

test('a code that was wrong all along is told so after a lost answer', async () => {
  // sso too busy to check the code has not taken it either.
  answers['/password-resets/confirmation'] = [() => answer(503)]
  answers['/sessions'] = [offline]
  await openAccount()
  await getCode()
  await changePassword('111111')
  await press('change-password')
  // sso refused the code, but the sign-in could not tell whether it had taken it before.
  expect(screen.getByText(notChecked)).toBeVisible()
  await press('change-password')
  expect(screen.getByText(wrongCode)).toBeVisible()
  expect(accountStore.account).toBeNull()
})

test('a sign-in that failed after the reset says that the password has changed', async () => {
  answers['/sessions'] = [() => answer(503)]
  const { close, holdScreen } = await openAccount()
  await getCode()
  await changePassword()
  expect(screen.getByText('Пароль изменён. Войдите с новым паролем.')).toBeVisible()
  expect(
    screen.getByText('Не удалось войти. Проверьте соединение и попробуйте ещё раз.'),
  ).toBeVisible()
  expect(holdScreen).toHaveBeenLastCalledWith(false)
  expect(close).not.toHaveBeenCalled()
  await press('submit-sign-in')
  expect(accountStore.account).toEqual(accountB)
})

test('the system back leaves one step at a time and an answer that came late is dropped', async () => {
  let back: () => boolean | null | undefined = () => false
  const listen = jest
    .spyOn(BackHandler, 'addEventListener')
    .mockImplementation((_event, handler) => {
      back = () => handler({} as never)
      return { remove: () => void (back = () => false) }
    })
  const { close } = await openAccount()
  expect(back()).toBe(false)
  await getCode()
  await type('new-password', newPassword)
  await act(() => expect(back()).toBe(true))
  // The same email within the minute needs no second letter.
  await press('request-code')
  expect(sentTo('/password-resets')).toHaveLength(1)
  expect(screen.getByTestId('new-password')).toHaveDisplayValue(newPassword)
  await act(() => void back())

  const late = Promise.withResolvers<Response>()
  answers['/password-resets'] = [() => late.promise]
  await type('reset-email', 'other@example.test')
  await press('request-code')
  await act(() => void back())
  await act(async () => late.resolve(answer(202)))
  expect(screen.getByRole('header', { name: 'Вход в Steady' })).toBeVisible()
  expect(screen.getByTestId('sign-in-password')).toHaveDisplayValue('')
  expect(close).not.toHaveBeenCalled()
  listen.mockRestore()
})

test('the reset of another account keeps the tasks of the closed session until confirmed', async () => {
  await accountStore.signIn({ email: accountA.email, password: 'test-password' })
  const usual = mockRequest.getMockImplementation()!
  mockRequest.mockImplementation(async () => answer(401))
  await accountStore.restore()
  mockRequest.mockImplementation(usual)
  expect(accountStore.lapsed).toEqual(accountA)
  sent = []

  await openAccount(1)
  await getCode()
  await changePassword()
  expect(screen.getByText('Войти в другой аккаунт?')).toBeVisible()
  expect(sentTo('/sessions')).toEqual([])
  await press('cancel-sign-in')
  expect(screen.getByText('Пароль изменён. Войдите с новым паролем.')).toBeVisible()
  expect(accountStore.workspaceOwner).toBe(accountA.id)

  await press('submit-sign-in')
  await press('confirm-sign-in')
  expect(accountStore.account).toEqual(accountB)
})

test('an account whose email waits for its code is sent to the Mac', async () => {
  answers['/sessions'] = [() => Response.json({ detail: 'email_not_confirmed' }, { status: 403 })]
  await openAccount()
  await type('sign-in-email', accountB.email)
  await type('sign-in-password', 'forgotten')
  await press('submit-sign-in')
  expect(screen.getByText('Подтвердите email в Steady для Mac.')).toBeVisible()
  expect(sentTo('/password-resets')).toEqual([])
})
