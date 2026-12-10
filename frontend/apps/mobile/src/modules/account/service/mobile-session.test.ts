import type { Account } from '@steady/native-session'

// Expo's Jest preset loads CommonJS. Exercise the same MobX store through its Node entry.
jest.mock('mobx', () => jest.requireActual('mobx/dist/index.js'))
const mockKeychain = new Map<string, string>()
const mockRequest = jest.fn<Promise<Response>, [Request]>()
jest.mock('expo/fetch', () => ({ fetch: (request: Request) => mockRequest(request) }))
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) => mockKeychain.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => {
    mockKeychain.set(key, value)
  },
}))

const accountA = { id: '00aed6a7-6e05-422e-a299-c46ee8251654', email: 'a@example.test' }
const accountB = { id: '3ac9c010-4555-4484-b08e-aebb94a84169', email: 'b@example.test' }
const credentials = (account: Account) => ({ email: account.email, password: 'test-password' })
const tokens = (token: string) => ({ access_token: 'access-' + token, refresh_token: token })

function launch() {
  jest.resetModules()
  return jest.requireActual<typeof import('./mobile-session')>('./mobile-session')
}

beforeEach(() => {
  mockKeychain.clear()
  mockRequest.mockReset()
})

test('overlapping foreground and menu checks deliver a definitive refresh denial to Today', async () => {
  launch()
  const { accountStore } =
    jest.requireActual<typeof import('../model/account-store')>('../model/account-store')
  expect(accountStore.workspaceOwner).toBeNull()
  await accountStore.restore()
  expect(accountStore.workspaceOwner).toBe('guest')
  mockRequest
    .mockResolvedValueOnce(Response.json(tokens('r1')))
    .mockResolvedValueOnce(Response.json(accountA))
  await accountStore.signIn(credentials(accountA))
  expect(accountStore.workspaceOwner).toBe(accountA.id)
  let probes = 0
  mockRequest.mockImplementation(async (request) => {
    if (new URL(request.url).pathname.endsWith('/account') && ++probes > 1)
      throw new TypeError('Network unavailable')
    return new Response(null, { status: 401 })
  })
  await Promise.all([accountStore.restore(), accountStore.restore()])
  expect(accountStore.account).toBeNull()
  // Today keeps the tasks of A, whose changes wait for a sign-in to A.
  expect(accountStore.lapsed).toEqual(accountA)
  expect(accountStore.workspaceOwner).toBe(accountA.id)
  expect(accountStore.needsSignIn).toBe(true)
  expect(probes).toBe(1)
})

test('the account of a closed session stays after a relaunch until the user signs out', async () => {
  const app = launch()
  const { accountStore } =
    jest.requireActual<typeof import('../model/account-store')>('../model/account-store')
  mockRequest
    .mockResolvedValueOnce(Response.json(tokens('r1')))
    .mockResolvedValueOnce(Response.json(accountA))
  await accountStore.signIn(credentials(accountA))
  mockRequest.mockImplementation(async () => new Response(null, { status: 401 }))
  await accountStore.restore()
  expect(await app.readLocalAccount()).toEqual({ account: null, lapsed: accountA })

  const relaunched = launch()
  const store =
    jest.requireActual<typeof import('../model/account-store')>(
      '../model/account-store',
    ).accountStore
  await store.restore()
  expect(store.workspaceOwner).toBe(accountA.id)
  await store.signOut()
  expect(store.workspaceOwner).toBe('guest')
  expect(await relaunched.readLocalAccount()).toEqual({ account: null, lapsed: null })
})

test('a pending offline logout survives login as B and relaunch and revokes only A', async () => {
  let online = false
  const revoked: string[] = []
  mockRequest.mockImplementation(async (request) => {
    switch (new URL(request.url).pathname) {
      case '/sessions': {
        const { email } = await request.json()
        return Response.json(tokens(email === accountA.email ? 'A' : 'B'))
      }
      case '/account':
        return Response.json(
          request.headers.get('Authorization') === 'Bearer access-A' ? accountA : accountB,
        )
      case '/sessions/logout':
        if (!online) throw new TypeError('Network unavailable')
        revoked.push((await request.json()).refresh_token)
        return new Response(null, { status: 204 })
      default:
        throw new Error('Unexpected request')
    }
  })
  const first = launch()
  expect(await first.mobileSession.signIn(credentials(accountA))).toEqual(accountA)
  await first.signOutDevice()
  await expect(first.mobileSession.flushRevocations()).rejects.toThrow()
  expect(await first.readLocalAccount()).toEqual({ account: null, lapsed: null })
  expect(await first.mobileSession.signIn(credentials(accountB))).toEqual(accountB)
  const next = launch()
  expect(await next.readLocalAccount()).toEqual({ account: accountB, lapsed: null })
  online = true
  await next.mobileSession.flushRevocations()
  expect(revoked).toEqual(['A'])
  expect(await next.mobileSession.getAccount()).toEqual(accountB)
})

test('a late check from A cannot clear a successful menu check from B', async () => {
  launch()
  const { accountStore } =
    jest.requireActual<typeof import('../model/account-store')>('../model/account-store')
  const started = Promise.withResolvers<void>()
  const delayed = Promise.withResolvers<Response>()
  let delayA = false
  mockRequest.mockImplementation(async (request) => {
    const path = new URL(request.url).pathname
    if (path.endsWith('/sessions/logout')) return new Response(null, { status: 204 })
    if (path.endsWith('/sessions')) {
      return Response.json(tokens((await request.json()).email === accountA.email ? 'A' : 'B'))
    }
    if (request.headers.get('Authorization') === 'Bearer access-B') return Response.json(accountB)
    if (delayA) {
      started.resolve()
      return delayed.promise
    }
    return Response.json(accountA)
  })
  await accountStore.restore()
  await accountStore.signIn(credentials(accountA))
  delayA = true
  const previous = accountStore.restore()
  await started.promise
  await accountStore.signOut()
  await accountStore.signIn(credentials(accountB))
  await accountStore.restore()
  delayed.resolve(new Response(null, { status: 401 }))
  await previous
  expect(accountStore.account).toEqual(accountB)
  expect(accountStore.confirmed).toBe(true)
  expect(accountStore.needsSignIn).toBe(false)
})

test('concurrent Focus reads share one exchange and the replacement survives a restart', async () => {
  let current = 1
  let expired = false
  const exchanged: string[] = []
  mockRequest.mockImplementation(async (request) => {
    switch (new URL(request.url).pathname) {
      case '/sessions':
        return Response.json(tokens('r1'))
      case '/account':
        return !expired && request.headers.get('Authorization') === 'Bearer access-r' + current
          ? Response.json(accountA)
          : new Response(null, { status: 401 })
      case '/sessions/refresh': {
        const { refresh_token } = await request.json()
        exchanged.push(refresh_token)
        if (refresh_token !== 'r' + current) return new Response(null, { status: 401 })
        expired = false
        return Response.json(tokens('r' + ++current))
      }
      default:
        throw new Error('Unexpected request')
    }
  })
  const { mobileSession } = launch()
  await mobileSession.signIn(credentials(accountA))
  expired = true
  expect(await Promise.all([mobileSession.getAccount(), mobileSession.getAccount()])).toEqual([
    accountA,
    accountA,
  ])
  expect(exchanged).toEqual(['r1'])
  const relaunched = launch()
  expect((await relaunched.readLocalAccount()).account).toEqual(accountA)
  expired = true
  expect(await relaunched.mobileSession.getAccount()).toEqual(accountA)
  expect(exchanged).toEqual(['r1', 'r2'])
})

test.each([true, false])(
  'restoring Today after an interrupted exchange (server rotated = %s)',
  async (rotated) => {
    const app = launch()
    const { accountStore } =
      jest.requireActual<typeof import('../model/account-store')>('../model/account-store')
    const unauthorized = () => new Response(null, { status: 401 })
    mockRequest
      .mockResolvedValueOnce(Response.json(tokens('r1')))
      .mockResolvedValueOnce(Response.json(accountA))
    expect(await accountStore.signIn(credentials(accountA))).toBe(true)
    mockRequest
      .mockResolvedValueOnce(unauthorized())
      .mockRejectedValueOnce(new TypeError('Connection lost'))
    await accountStore.restore()
    expect(accountStore.account).toEqual(accountA)
    expect(accountStore.confirmed).toBe(false)
    expect(accountStore.needsSignIn).toBe(false)
    expect((await app.readLocalAccount()).account).toEqual(accountA)

    mockRequest.mockResolvedValueOnce(unauthorized())
    if (rotated) {
      mockRequest.mockResolvedValueOnce(unauthorized())
      await accountStore.restore()
      expect(accountStore.needsSignIn).toBe(true)
      expect(accountStore.account).toBeNull()
      expect(accountStore.workspaceOwner).toBe(accountA.id)
      expect(await app.readLocalAccount()).toEqual({ account: null, lapsed: accountA })
      mockRequest
        .mockResolvedValueOnce(Response.json(tokens('new-session')))
        .mockResolvedValueOnce(Response.json(accountA))
      expect(await accountStore.signIn(credentials(accountA))).toBe(true)
    } else {
      mockRequest
        .mockResolvedValueOnce(Response.json(tokens('r2')))
        .mockResolvedValueOnce(Response.json(accountA))
      await accountStore.restore()
    }
    expect(accountStore.account).toEqual(accountA)
    expect(accountStore.confirmed).toBe(true)
    expect(accountStore.needsSignIn).toBe(false)
    const attempts = mockRequest.mock.calls.filter(([request]) =>
      new URL(request.url).pathname.endsWith('/sessions/refresh'),
    )
    expect(await Promise.all(attempts.map(([request]) => request.json()))).toEqual([
      { refresh_token: 'r1' },
      { refresh_token: 'r1' },
    ])
  },
)
