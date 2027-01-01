import { act, fireEvent, render, renderHook, screen } from '@testing-library/react-native'
import { Platform } from 'react-native'
import { redirectSystemPath } from '@/app/+native-intent'
import { AccountMenu, accountStore, hasReturned, useSessionLifecycle } from '@/modules/account'
import { fakeSso, mailCode, offline, settle, type Google } from './account-sso'
import { browser, goBack, phone } from './fake-phone'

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

/** What has started the app. */
let mockAddress: string | null = null
jest.mock('expo-linking', () => ({ getLinkingURL: () => mockAddress }))

const secretKey = 'steady.provider-sign-in'
const anna = 'anna@gmail.com'
const boris = 'boris@example.test'
const question = 'Аккаунта с этим Google ещё нет'
const waiting = 'Продолжите в браузере. После входа вы вернётесь в Steady.'
const failed = 'Не удалось войти через Google. Повторите попытку.'

const press = (id: string) => act(async () => void fireEvent.press(screen.getByTestId(id)))
const type = (id: string, text: string) =>
  act(async () => void fireEvent.changeText(screen.getByTestId(id), text))

const close = jest.fn()
async function openPage({ unsent = 0, loses = null as string | null } = {}) {
  await render(
    <AccountMenu
      close={close}
      holdScreen={() => {}}
      saveInput={async () => loses}
      unsentChanges={async () => unsent}
    />,
  )
  await settle()
}
/** The browser of iPhone comes back into the app with an address of its own. */
async function comeBack(google: Google) {
  const url = mockSso.googleReturns(google)
  await act(async () => browser.end?.({ type: 'success', url }))
  await settle()
}
/** The system opens the app with an address, as Android does. */
async function openWith(path: string, initial = false) {
  let screenAt: string | null = null
  await act(async () => {
    screenAt = redirectSystemPath({ path, initial })
  })
  await settle()
  return screenAt
}
async function signInWithGoogle(google: Google) {
  await press('continue-with-google')
  await settle()
  await comeBack(google)
}
const signInBy = async (email: string, password: string) => {
  await type('sign-in-email', email)
  await type('sign-in-password', password)
  await press('submit-sign-in')
  await settle()
}

beforeEach(async () => {
  await accountStore.restore()
  if (accountStore.account || accountStore.lapsed) await accountStore.signOut()
  await settle()
  accountStore.noticeTold()
  mockSso.reset()
  phone.reset()
  Object.assign(browser, { pages: [], isMissing: false, end: null })
  close.mockClear()
})
afterEach(() => {
  mockAddress = null
  jest.restoreAllMocks()
})

test('Google makes an account only after «Создать аккаунт»', async () => {
  await openPage()
  await press('continue-with-google')
  expect(screen.getByText(waiting)).toBeVisible()
  expect(browser.pages).toEqual(['https://accounts.google.com/auth?state=1'])
  expect(mockSso.sentTo('/sign-in/google/start')[0]).toMatchObject({ app: 'iphone' })
  // The secret is with the session, and nowhere else.
  const { verifier } = JSON.parse(mockSso.keychain.get(secretKey)!) as { verifier: string }
  expect([...phone.kept.values()].join()).not.toContain(verifier)

  await comeBack({ email: anna })
  expect(screen.getByText(question)).toBeVisible()
  expect(screen.getByText(anna)).toBeVisible()
  expect(mockSso.accounts).toEqual([])
  expect(mockSso.keychain.has(secretKey)).toBe(false)

  await press('create-google-account')
  await settle()
  expect(accountStore.account?.email).toBe(anna)
  expect(close).toHaveBeenCalledTimes(1)
  // Nothing was linked to an account there was.
  expect(accountStore.notice).toBeNull()
  expect(hasReturned()).toBe(false)
})

test.each([
  ['the browser is closed', async () => browser.end?.({ type: 'cancel' })],
  ['«Отмена» is pressed', async () => void fireEvent.press(screen.getByTestId('cancel-google'))],
  ['the system back is pressed', async () => void goBack()],
])('when %s the sign-in is there again without an error', async (_how, leave) => {
  await openPage()
  await press('continue-with-google')
  await act(leave)
  await settle()
  expect(screen.getByRole('header', { name: 'Вход в Steady' })).toBeVisible()
  expect(screen.queryByRole('alert')).toBeNull()
  expect(mockSso.keychain.has(secretKey)).toBe(false)
  // And it can be begun again.
  await signInWithGoogle({ email: anna })
  expect(screen.getByText(question)).toBeVisible()
})

test('the person refuses at Google: no error either', async () => {
  await openPage()
  await signInWithGoogle({ email: anna, refusal: 'cancelled' })
  expect(screen.getByRole('header', { name: 'Вход в Steady' })).toBeVisible()
  expect(screen.queryByRole('alert')).toBeNull()
})

test('without a network, Google or a browser it is told under the button', async () => {
  await openPage()
  const start = '/sign-in/google/start'
  mockSso.answers[start] = [
    offline,
    () => ({ status: 503, body: { detail: 'provider_unavailable' } }),
  ]
  await press('continue-with-google')
  expect(screen.getByText('Нет сети. Проверьте соединение и повторите попытку.')).toBeVisible()
  await press('continue-with-google')
  expect(screen.getByText(failed)).toBeVisible()
  expect(browser.pages).toEqual([])
  browser.isMissing = true
  await press('continue-with-google')
  await settle()
  expect(screen.getByText('Не удалось открыть браузер. Повторите попытку.')).toBeVisible()
  expect(screen.getByRole('header', { name: 'Вход в Steady' })).toBeVisible()
  // Something else is gone on with.
  await press('open-sign-up')
  expect(screen.queryByRole('alert')).toBeNull()
})

test('a page that is not of the web is never opened', async () => {
  await openPage()
  mockSso.answers['/sign-in/google/start'] = [
    () => ({ status: 200, body: { authorization_url: 'steady://account', expires_in: 900 } }),
  ]
  await press('continue-with-google')
  await settle()
  expect(browser.pages).toEqual([])
  expect(screen.getByText('Не удалось открыть браузер. Повторите попытку.')).toBeVisible()
})

test('an account with the email is entered at once, and its link is told', async () => {
  mockSso.add(anna, { password: 'long enough' })
  await openPage()
  await signInWithGoogle({ email: anna })
  expect(accountStore.account?.email).toBe(anna)
  expect(close).toHaveBeenCalledTimes(1)
  expect(accountStore.notice).toBe(`Вы вошли как ${anna}. Google привязан к аккаунту`)
})

test('an account with another Google is refused with what to do', async () => {
  mockSso.add(anna, { password: 'long enough', google: 'other@gmail.com' })
  await openPage()
  await signInWithGoogle({ email: anna })
  expect(
    screen.getByText('К аккаунту привязан другой Google. Войдите через него или по паролю.'),
  ).toBeVisible()
  expect(accountStore.account).toBeNull()
})

test('«Войти в существующий» links the Google after a password, also after a new one', async () => {
  mockSso.add(boris, { password: 'forgotten' })
  await openPage()
  await signInWithGoogle({ email: anna })
  await press('choose-existing')
  expect(screen.queryByTestId('continue-with-google')).toBeNull()
  expect(screen.queryByTestId('open-sign-up')).toBeNull()
  expect(screen.getByText(anna)).toBeVisible()
  // «←» leads to the question and back.
  await press('page-back')
  expect(screen.getByText(question)).toBeVisible()
  await press('choose-existing')
  await type('sign-in-email', boris)
  await press('forgot-password')
  await press('request-code')
  await type('reset-code', mailCode)
  await type('new-password', 'correct horse')
  await press('change-password')
  await settle()
  expect(accountStore.account?.email).toBe(boris)
  expect(mockSso.accounts.map(({ google }) => google)).toEqual([anna])
  expect(accountStore.notice).toBe(`Вы вошли как ${boris}. Google привязан к аккаунту`)
})

test('an existing account with another Google keeps it, and the person is in', async () => {
  mockSso.add(boris, { password: 'long enough', google: 'other@gmail.com' })
  await openPage()
  await signInWithGoogle({ email: anna })
  await press('choose-existing')
  await signInBy(boris, 'long enough')
  expect(accountStore.account?.email).toBe(boris)
  expect(mockSso.accounts[0]?.google).toBe('other@gmail.com')
  expect(accountStore.notice).toBe('К аккаунту уже привязан другой Google')
})

test('a Google that does not vouch for its email needs the code from a letter', async () => {
  await openPage()
  await signInWithGoogle({ email: 'gleb@mail.test', vouches: false })
  expect(screen.getByRole('header', { name: 'Подтвердите email' })).toBeVisible()
  expect(mockSso.sentTo('/sign-in/email-code')).toHaveLength(1)
  expect(
    screen.getByText(/Подтвердите, что email этого Google ваш\. Код из 6 цифр отправлен на/),
  ).toBeVisible()
  await type('google-code', '111111')
  await press('confirm-google-code')
  await settle()
  expect(screen.getByText('Неверный или истёкший код')).toBeVisible()
  await type('google-code', mailCode)
  await press('confirm-google-code')
  await settle()
  expect(screen.getByText(question)).toBeVisible()
  await press('create-google-account')
  await settle()
  expect(accountStore.account?.email).toBe('gleb@mail.test')
})

test('an account that could not be made keeps the question', async () => {
  await openPage()
  await signInWithGoogle({ email: anna })
  mockSso.answers['/sign-in/account'] = [offline]
  await press('create-google-account')
  await settle()
  expect(screen.getByText(question)).toBeVisible()
  expect(screen.getByRole('alert')).toBeVisible()
  await press('create-google-account')
  await settle()
  expect(accountStore.account?.email).toBe(anna)
})

test('an account Focus does not name is not entered, and its session is closed', async () => {
  mockSso.add(anna, { google: anna })
  await openPage()
  mockSso.answers['/account'] = [() => ({ status: 503 })]
  await signInWithGoogle({ email: anna })
  expect(
    screen.getByText('Не удалось открыть аккаунт. Проверьте соединение и начните вход снова.'),
  ).toBeVisible()
  expect(accountStore.account).toBeNull()
  expect(mockSso.revoked).toHaveLength(1)
})

/** The device was in an account whose session sso has closed since. */
async function lapse(email: string) {
  mockSso.add(email, { password: 'long enough' })
  expect(await accountStore.signIn({ email, password: 'long enough' })).toBe(true)
  mockSso.closeSessions()
  await accountStore.restore()
  expect(accountStore.lapsed?.email).toBe(email)
}

test('unsent changes are warned about before another account is entered or made', async () => {
  await lapse(boris)
  mockSso.add(anna, { google: anna })
  await openPage({ unsent: 2 })
  await signInWithGoogle({ email: anna })
  expect(screen.getByText('Войти в другой аккаунт?')).toBeVisible()
  expect(accountStore.workspaceOwner).toBe(accountStore.lapsed?.id)
  // They stay: the session that waited is closed.
  await press('cancel-sign-in')
  await settle()
  expect(mockSso.revoked).toHaveLength(1)
  expect(accountStore.lapsed?.email).toBe(boris)
  expect(screen.getByTestId('continue-with-google')).toBeEnabled()

  await signInWithGoogle({ email: 'vera@gmail.com' })
  await press('create-google-account')
  expect(screen.getByText('Войти в другой аккаунт?')).toBeVisible()
  expect(mockSso.accounts).toHaveLength(2)
  await press('cancel-sign-in')
  expect(screen.getByText(question)).toBeVisible()
  await press('create-google-account')
  await press('confirm-sign-in')
  await settle()
  expect(accountStore.account?.email).toBe('vera@gmail.com')
  expect(mockSso.accounts).toHaveLength(3)
})

test('the same account is entered again without a question', async () => {
  await lapse(anna)
  await openPage({ unsent: 2 })
  await signInWithGoogle({ email: anna })
  expect(accountStore.account?.email).toBe(anna)
})

test('a guest is told what of their input would be lost first', async () => {
  mockSso.add(anna, { google: anna })
  await openPage({ loses: 'Название задачи не сохранено.' })
  await signInWithGoogle({ email: anna })
  expect(screen.getByText('Войти в аккаунт?')).toBeVisible()
  expect(accountStore.account).toBeNull()
  await press('confirm-sign-in')
  await settle()
  expect(accountStore.account?.email).toBe(anna)
})

/** «Продолжить с Google» in an app the system ends while the person is in the browser. */
async function beginAndEnd() {
  let ended: { googleSignIn: { start(): Promise<void> } } | null = null
  jest.isolateModules(() => {
    ended = jest.requireActual('@/modules/account/model/google-sign-in')
  })
  await ended!.googleSignIn.start()
}

test('a return that starts the app anew goes on with the same questions', async () => {
  await lapse(boris)
  mockSso.add(anna, { google: anna })
  await beginAndEnd()
  expect(hasReturned()).toBe(false)
  const address = mockSso.googleReturns({ email: anna })
  // No screen is at the address, and the page of the account is asked for.
  expect(await openWith(address, true)).toBe('/')
  expect(hasReturned()).toBe(true)
  expect(accountStore.workspaceOwner).toBe(accountStore.lapsed?.id)
  await openPage({ unsent: 2 })
  expect(hasReturned()).toBe(false)
  expect(screen.getByText('Войти в другой аккаунт?')).toBeVisible()
  await press('confirm-sign-in')
  await settle()
  expect(accountStore.account?.email).toBe(anna)
  expect(mockSso.keychain.has(secretKey)).toBe(false)
  // The system opens the app with the same address once more.
  await openWith(address, true)
  expect(hasReturned()).toBe(false)
})

test('the address that starts the app is not lost when the router did not get it', async () => {
  await beginAndEnd()
  const address = mockSso.googleReturns({ email: anna })
  mockAddress = address
  await renderHook(() => useSessionLifecycle())
  await settle()
  expect(hasReturned()).toBe(true)
  await openPage()
  expect(screen.getByText(question)).toBeVisible()
})

test('a return does not take a person out of the account they are in', async () => {
  await beginAndEnd()
  const address = mockSso.googleReturns({ email: anna })
  mockSso.add(boris, { password: 'long enough' })
  await accountStore.signIn({ email: boris, password: 'long enough' })
  await openWith(address, true)
  expect(hasReturned()).toBe(false)
  expect(accountStore.account?.email).toBe(boris)
})

test('a browser of iPhone that came back with nothing of use does not leave the page waiting', async () => {
  await openPage()
  await press('continue-with-google')
  await act(async () =>
    browser.end?.({ type: 'success', url: 'app.steady.mobile:/sign-in?code=foreign' }),
  )
  await settle()
  expect(screen.getByText('Вход через Google прервался. Начните его снова.')).toBeVisible()
  expect(screen.getByRole('header', { name: 'Вход в Steady' })).toBeVisible()
  expect(mockSso.keychain.has(secretKey)).toBe(false)
})

test('an address nobody waits for changes nothing and is no screen', async () => {
  await openPage()
  expect(await openWith('app.steady.mobile:/sign-in?code=foreign')).toBeNull()
  expect(await openWith('app.steady.mobile:/sign-in?code=foreign', true)).toBe('/')
  expect(await openWith('app.steady.mobile:/anything')).toBeNull()
  expect(await openWith('steady://account')).toBe('steady://account')
  expect(screen.getByRole('header', { name: 'Вход в Steady' })).toBeVisible()
  expect(screen.queryByRole('alert')).toBeNull()
  expect(mockSso.sentTo('/sign-in/result')).toEqual([])
  // A foreign one does not take the place of the real one either.
  await press('continue-with-google')
  await openWith('app.steady.mobile:/sign-in?code=foreign')
  expect(screen.getByText(waiting)).toBeVisible()
  await comeBack({ email: anna })
  expect(screen.getByText(question)).toBeVisible()
})

describe('on Android', () => {
  beforeEach(() => jest.replaceProperty(Platform, 'OS', 'android'))

  test('the return comes as an address of the system', async () => {
    await openPage()
    await press('continue-with-google')
    const url = mockSso.googleReturns({ email: anna })
    expect(await openWith(url)).toBeNull()
    await act(async () => browser.end?.({ type: 'success', url }))
    await settle()
    expect(screen.getByText(question)).toBeVisible()
    expect(mockSso.sentTo('/sign-in/result')).toHaveLength(1)
  })

  test('a foreign address closes the tab, and the page does not go on waiting for it', async () => {
    await openPage()
    await press('continue-with-google')
    const url = 'app.steady.mobile:/sign-in?code=foreign'
    await openWith(url)
    await act(async () => browser.end?.({ type: 'success', url }))
    await settle()
    expect(screen.getByText('Вход через Google прервался. Начните его снова.')).toBeVisible()
  })

  test('the code of a registration is not in the step of a late return', async () => {
    await openPage()
    await press('continue-with-google')
    const url = mockSso.googleReturns({ email: 'gleb@mail.test', vouches: false })
    await act(async () => browser.end?.({ type: 'dismiss' }))
    await settle()
    await press('open-sign-up')
    await type('sign-up-email', boris)
    await type('sign-up-password', 'long enough')
    await press('submit-sign-up')
    await settle()
    await type('confirm-code', '123')
    await openWith(url)
    expect(screen.getByTestId('google-code')).toHaveDisplayValue('')
  })

  test('who has only looked into Steady can still come back from the browser', async () => {
    await openPage()
    await press('continue-with-google')
    const url = mockSso.googleReturns({ email: anna })
    await act(async () => browser.end?.({ type: 'dismiss' }))
    await settle()
    expect(screen.getByRole('header', { name: 'Вход в Steady' })).toBeVisible()
    expect(screen.queryByRole('alert')).toBeNull()
    await openWith(url)
    expect(screen.getByText(question)).toBeVisible()
  })
})
