import { act, fireEvent, render, screen } from '@testing-library/react-native'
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
const warning =
  'Изменения задач ещё не отправлены. Они сохранены на этом устройстве и будут отправлены, ' +
  'когда вы снова войдёте в аккаунт a@example.test.'
const lapsedNote = `Сессия ${accountA.email} завершилась. Войдите снова, чтобы отправить изменения задач.`
/** Emails that asked sso for a session: none means no tokens were issued. */
let signIns: string[] = []
let issued = 0

/** sso and Focus of the stand: each account signs in with its own email and gets itself. */
function standAnswers() {
  mockRequest.mockImplementation(async (request) => {
    const path = new URL(request.url).pathname
    if (path.endsWith('/sessions')) {
      const { email } = (await request.json()) as { email: string }
      signIns.push(email)
      const account = [accountA, accountB].find((it) => it.email === email.toLowerCase())
      // Every session has its own tokens, as sso issues them.
      issued++
      return account
        ? Response.json({ access_token: `${account.id}.${issued}`, refresh_token: `r${issued}` })
        : new Response(null, { status: 401 })
    }
    if (path.endsWith('/account')) {
      const access = request.headers.get('authorization') ?? ''
      const account = [accountA, accountB].find((it) => access.startsWith(`Bearer ${it.id}.`))
      return account ? Response.json(account) : new Response(null, { status: 401 })
    }
    return new Response(null, { status: 204 })
  })
}

/** Each test starts with A, whose session sso has closed: Today keeps it until a sign-in. */
beforeEach(async () => {
  standAnswers()
  await accountStore.restore()
  if (accountStore.account || accountStore.lapsed) await accountStore.signOut()
  expect(await accountStore.signIn({ email: accountA.email, password: 'test-password' })).toBe(true)
  mockRequest.mockImplementation(async () => new Response(null, { status: 401 }))
  await accountStore.restore()
  expect(accountStore.lapsed).toEqual(accountA)
  standAnswers()
  signIns = []
})

async function openMenu(
  unsentChanges: (owner: string) => Promise<number>,
  saveInput = async (): Promise<string | null> => null,
) {
  const close = jest.fn()
  await render(
    <AccountMenu
      close={close}
      holdScreen={() => {}}
      saveInput={saveInput}
      unsentChanges={unsentChanges}
    />,
  )
  expect(await screen.findByText(lapsedNote)).toBeVisible()
  return close
}

async function submitSignIn(email: string) {
  await act(() => fireEvent.changeText(screen.getByTestId('sign-in-email'), email))
  await act(() => fireEvent.changeText(screen.getByTestId('sign-in-password'), 'test-password'))
  await act(() => fireEvent.press(screen.getByTestId('submit-sign-in')))
}

test('signing in to another account from a closed session warns that its changes stay', async () => {
  const unsent = jest.fn(async () => 1)
  const close = await openMenu(unsent)
  await submitSignIn(accountB.email)
  expect(await screen.findByText('Войти в другой аккаунт?')).toBeVisible()
  expect(unsent).toHaveBeenCalledWith(accountA.id)
  expect(screen.getByText(warning)).toBeVisible()
  expect(signIns).toEqual([])

  // Cancel keeps A, whose session waits for a sign-in, and asks sso for nothing.
  await act(() => fireEvent.press(screen.getByTestId('cancel-sign-in')))
  expect(await screen.findByText(lapsedNote)).toBeVisible()
  expect(accountStore.lapsed).toEqual(accountA)
  expect(accountStore.workspaceOwner).toBe(accountA.id)
  expect(signIns).toEqual([])
  expect(close).not.toHaveBeenCalled()

  await submitSignIn(accountB.email)
  expect(await screen.findByText(warning)).toBeVisible()
  await act(() => fireEvent.press(screen.getByTestId('confirm-sign-in')))
  expect(signIns).toEqual([accountB.email])
  expect(accountStore.account).toEqual(accountB)
  expect(accountStore.workspaceOwner).toBe(accountB.id)
  expect(close).toHaveBeenCalled()
})

test('signing in to the same account again asks nothing', async () => {
  const unsent = jest.fn(async () => 1)
  const close = await openMenu(unsent)
  await submitSignIn(' A@Example.test ')
  expect(screen.queryByText(warning)).toBeNull()
  expect(unsent).not.toHaveBeenCalled()
  expect(accountStore.account).toEqual(accountA)
  expect(close).toHaveBeenCalled()
})

test('signing in to another account asks nothing when the closed one has nothing unsent', async () => {
  const close = await openMenu(async () => 0)
  await submitSignIn(accountB.email)
  expect(screen.queryByText(warning)).toBeNull()
  expect(accountStore.account).toEqual(accountB)
  expect(close).toHaveBeenCalled()
})

test('a failed sign-in after the warning returns to the form of the closed session', async () => {
  const close = await openMenu(async () => 1)
  await submitSignIn('unknown@example.test')
  expect(await screen.findByText(warning)).toBeVisible()
  await act(() => fireEvent.press(screen.getByTestId('confirm-sign-in')))
  expect(screen.getByText('Неверный email или пароль.')).toBeVisible()
  expect(screen.getByText(lapsedNote)).toBeVisible()
  expect(accountStore.lapsed).toEqual(accountA)
  expect(close).not.toHaveBeenCalled()
})
