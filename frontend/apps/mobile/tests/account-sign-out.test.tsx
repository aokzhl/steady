import { act, fireEvent, render, screen } from '@testing-library/react-native'
import { reaction } from 'mobx'
import { Text } from 'react-native'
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
const warning =
  'Изменения ещё не отправлены. Они сохранены на этом устройстве и будут отправлены, ' +
  'когда вы снова войдёте в аккаунт a@example.test.'
const checkError = 'Не удалось проверить аккаунт. Повторите попытку.'

/** Each test starts as the guest that the previous one left and signs in to A. */
beforeEach(async () => {
  mockRequest
    .mockReset()
    .mockResolvedValueOnce(Response.json({ access_token: 'access-r1', refresh_token: 'r1' }))
    .mockResolvedValueOnce(Response.json(accountA))
  await accountStore.restore()
  expect(await accountStore.signIn({ email: accountA.email, password: 'test-password' })).toBe(true)
  // Signing out reaches sso; the revocation outcome does not matter here.
  mockRequest.mockImplementation(async (request) =>
    new URL(request.url).pathname.endsWith('/account')
      ? Response.json(accountA)
      : new Response(null, { status: 204 }),
  )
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
  return close
}

test('sign-out with unsent task changes tells they stay on the device and still signs out', async () => {
  const unsent = jest.fn(async () => 1)
  const close = await openMenu(unsent)
  expect(await screen.findByText(accountA.email)).toBeVisible()
  await act(() => fireEvent.press(screen.getByTestId('sign-out')))
  expect(unsent).toHaveBeenCalledWith(accountA.id)
  expect(screen.getByText(warning)).toBeVisible()
  await act(() => fireEvent.press(screen.getByTestId('cancel-sign-out')))
  expect(screen.getByText(accountA.email)).toBeVisible()
  expect(accountStore.account).toEqual(accountA)

  await act(() => fireEvent.press(screen.getByTestId('sign-out')))
  // The account's tasks close before its session ends, so no command reaches them meanwhile.
  const owners: (string | null)[] = []
  const stop = reaction(
    () => accountStore.workspaceOwner,
    (owner) => owners.push(owner),
  )
  await act(() => fireEvent.press(screen.getByTestId('confirm-sign-out')))
  stop()
  expect(owners).toEqual([null, 'guest'])
  expect(close).toHaveBeenCalled()
})

test('sign-out from a session that sso closed warns about the changes that wait for it', async () => {
  // Focus and sso refuse the session: Today keeps A, whose changes wait for a sign-in.
  mockRequest.mockImplementation(async () => new Response(null, { status: 401 }))
  await accountStore.restore()
  expect(accountStore.lapsed).toEqual(accountA)
  const close = await openMenu(async () => 2)
  await act(() => fireEvent.press(screen.getByTestId('sign-out')))
  expect(screen.getByText(warning)).toBeVisible()
  await act(() => fireEvent.press(screen.getByTestId('confirm-sign-out')))
  expect(accountStore.workspaceOwner).toBe('guest')
  expect(close).toHaveBeenCalled()
})

test('sign-out without unsent task changes asks nothing', async () => {
  const close = await openMenu(async () => 0)
  expect(await screen.findByText(accountA.email)).toBeVisible()
  await act(() => fireEvent.press(screen.getByTestId('sign-out')))
  expect(screen.queryByText(warning)).toBeNull()
  expect(accountStore.workspaceOwner).toBe('guest')
  expect(close).toHaveBeenCalled()
})

test('a second press while it is checked what is unsent asks and signs out once', async () => {
  let answer = (_unsent: number) => {}
  const unsent = jest.fn(() => new Promise<number>((resolve) => (answer = resolve)))
  const close = await openMenu(unsent)
  const button = await screen.findByTestId('sign-out')
  await act(() => {
    fireEvent.press(button)
    fireEvent.press(button)
  })
  expect(unsent).toHaveBeenCalledTimes(1)
  expect(screen.getByTestId('sign-out')).toBeDisabled()
  await act(async () => answer(0))
  expect(accountStore.workspaceOwner).toBe('guest')
  expect(close).toHaveBeenCalledTimes(1)
})

test('sign-out tells about input that could not be saved together with the unsent changes', async () => {
  const lost = 'Название проекта не сохранено. Если сменить аккаунт, оно пропадёт.'
  let notSaved: string | null = lost
  const unsent = jest.fn(async () => 1)
  const close = await openMenu(unsent, async () => notSaved)
  await act(() => fireEvent.press(screen.getByTestId('sign-out')))
  expect(screen.getByText(lost)).toBeVisible()
  expect(screen.getByText(warning)).toBeVisible()
  await act(() => fireEvent.press(screen.getByTestId('cancel-sign-out')))
  expect(accountStore.account).toEqual(accountA)

  // The next try saves the input again.
  notSaved = null
  unsent.mockResolvedValue(0)
  await act(() => fireEvent.press(screen.getByTestId('sign-out')))
  expect(accountStore.workspaceOwner).toBe('guest')
  expect(close).toHaveBeenCalled()
})

test('a guest is told about input that signing in would lose', async () => {
  await accountStore.signOut()
  const lost = 'Название проекта не сохранено. Если сменить аккаунт, оно пропадёт.'
  const close = await openMenu(
    async () => 0,
    async () => lost,
  )
  await act(() => fireEvent.changeText(screen.getByTestId('sign-in-email'), accountA.email))
  await act(() => fireEvent.changeText(screen.getByTestId('sign-in-password'), 'test-password'))
  await act(() => fireEvent.press(screen.getByTestId('submit-sign-in')))
  expect(screen.getByRole('header', { name: 'Войти в аккаунт?' })).toBeVisible()
  expect(screen.getByText(lost)).toBeVisible()
  expect(accountStore.workspaceOwner).toBe('guest')
  mockRequest
    .mockResolvedValueOnce(Response.json({ access_token: 'access-r2', refresh_token: 'r2' }))
    .mockResolvedValueOnce(Response.json(accountA))
  await act(() => fireEvent.press(screen.getByTestId('confirm-sign-in')))
  expect(accountStore.workspaceOwner).toBe(accountA.id)
  expect(close).toHaveBeenCalled()
  await accountStore.signOut()
})

test('the account shows what of it waits to be sent', async () => {
  await render(
    <AccountMenu
      close={() => {}}
      holdScreen={() => {}}
      saveInput={async () => null}
      unsentChanges={async () => 0}
      pending={(owner) => <Text>{'Ожидает: ' + owner}</Text>}
    />,
  )
  expect(await screen.findByText('Ожидает: ' + accountA.id)).toBeVisible()
  await accountStore.signOut()
})

test('«Выйти» of the settings asks the same and signs out only then', async () => {
  accountStore.askSignOut()
  const close = await openMenu(async () => 1)
  expect(await screen.findByText(warning)).toBeVisible()
  expect(accountStore.workspaceOwner).toBe(accountA.id)
  await act(() => fireEvent.press(screen.getByTestId('cancel-sign-out')))
  // It is asked once.
  expect(screen.queryByText(warning)).toBeNull()
  await act(() => fireEvent.press(screen.getByTestId('sign-out')))
  await act(() => fireEvent.press(screen.getByTestId('confirm-sign-out')))
  expect(accountStore.workspaceOwner).toBe('guest')
  expect(close).toHaveBeenCalled()
})

test('an account check that Focus cannot answer still shows on the account screen', async () => {
  // Focus answers but cannot tell the account; sso still accepts the sign-out.
  mockRequest.mockImplementation(async (request) =>
    new URL(request.url).pathname.endsWith('/account')
      ? new Response(null, { status: 503 })
      : new Response(null, { status: 204 }),
  )
  const close = await openMenu(async () => 0)
  expect(await screen.findByText(checkError)).toBeVisible()
  expect(screen.getByText(accountA.email)).toBeVisible()
  await act(() => fireEvent.press(screen.getByTestId('sign-out')))
  expect(close).toHaveBeenCalled()
})

test('sign-out without network warns about unsent changes without an account check error', async () => {
  // The device is offline: sso and Focus are unreachable, so the account check fails.
  mockRequest.mockImplementation(async () => {
    throw new TypeError('Network request failed')
  })
  const close = await openMenu(async () => 1)
  // The account screen still tells the check failed.
  expect(await screen.findByText(checkError)).toBeVisible()
  await act(() => fireEvent.press(screen.getByTestId('sign-out')))
  expect(screen.getByText(warning)).toBeVisible()
  // Signing out does not need the check, so its confirmation does not repeat the failure.
  expect(screen.queryByText(checkError)).toBeNull()
  await act(() => fireEvent.press(screen.getByTestId('confirm-sign-out')))
  expect(accountStore.workspaceOwner).toBe('guest')
  expect(close).toHaveBeenCalled()
})
