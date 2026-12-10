import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'

const storage = vi.hoisted(() => ({
  getPath: vi.fn(),
  decryptStringAsync: vi.fn(),
  encryptStringAsync: vi.fn(),
  isAsyncEncryptionAvailable: vi.fn(),
}))
vi.mock('electron', () => ({ app: { getPath: storage.getPath }, safeStorage: storage }))

import { createDesktopSession } from './account-session'

test('only the owner confirmed for the readable encrypted session can open its offline workspace', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'steady-offline-owner-'))
  const origins = { focus: 'https://steady.test/focus', sso: 'https://steady.test/sso' }
  const account = { id: 'ead06aae-43ad-4178-96e7-9e83d159c4a0', email: 'account@example.test' }
  storage.getPath.mockReturnValue(profile)
  storage.isAsyncEncryptionAvailable.mockResolvedValue(true)
  storage.decryptStringAsync.mockImplementation(async (bytes: Buffer) => ({
    result: bytes.toString(),
  }))
  storage.encryptStringAsync.mockImplementation(async (plain: string) => Buffer.from(plain))
  const fetch = vi.fn(async () => Response.json(account))
  vi.stubGlobal('fetch', fetch)
  try {
    await writeFile(
      join(profile, 'account-session.enc'),
      JSON.stringify({ access_token: 'a', refresh_token: 'r' }),
    )
    const first = createDesktopSession(origins)
    expect(await first.getAccountContext()).toMatchObject({ kind: 'signedIn', account })
    fetch.mockRejectedValue(new TypeError('Network unavailable'))
    const reopened = createDesktopSession(origins)
    const offline = await reopened.getAccountContext()
    expect(offline).toMatchObject({ kind: 'unavailable', account, scope: expect.any(String) })
    expect(reopened.taskOwner(offline.scope)).toBe(account.id)
    fetch
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(Response.json({ access_token: 'a2', refresh_token: 'r2' }))
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
    expect(await reopened.getAccountContext()).toEqual(offline)
    storage.decryptStringAsync.mockRejectedValue(new Error('Keychain unavailable'))
    await expect(reopened.getAccountContext()).rejects.toThrow()
    expect(() => reopened.taskOwner(offline.scope)).toThrow()
  } finally {
    vi.unstubAllGlobals()
    await rm(profile, { recursive: true, force: true })
  }
})

test.each(['guest', 'B'])(
  'a late response from A cannot acquire or invalidate the new workspace for %s',
  async (next) => {
    const profile = await mkdtemp(join(tmpdir(), 'steady-late-owner-'))
    const origins = { focus: 'https://steady.test/focus', sso: 'https://steady.test/sso' }
    const accountA = { id: 'ead06aae-43ad-4178-96e7-9e83d159c4a0', email: 'a@example.test' }
    const accountB = { id: '01e5e0dc-b55f-4281-a7cd-7974a4b8fa78', email: 'b@example.test' }
    storage.getPath.mockReturnValue(profile)
    storage.isAsyncEncryptionAvailable.mockResolvedValue(true)
    storage.encryptStringAsync.mockImplementation(async (plain: string) => Buffer.from(plain))
    storage.decryptStringAsync.mockImplementation(async (bytes: Buffer) => ({
      result: bytes.toString(),
    }))
    let markStarted!: () => void
    let goOffline!: (error: Error) => void
    let finishCheck!: (response: Response) => void
    const started = new Promise<void>((resolve) => {
      markStarted = resolve
    })
    const delayed = new Promise<Response>((resolve, reject) => {
      finishCheck = resolve
      goOffline = reject
    })
    let holdA = false
    vi.stubGlobal('fetch', async (request: Request) => {
      if (request.url.endsWith('/sessions'))
        return Response.json({ access_token: 'b', refresh_token: 'rb' })
      if (request.url.endsWith('/logout')) return new Response(null, { status: 204 })
      if (request.headers.get('authorization') === 'Bearer b') return Response.json(accountB)
      if (!holdA) return Response.json(accountA)
      markStarted()
      return delayed
    })
    try {
      await writeFile(
        join(profile, 'account-session.enc'),
        JSON.stringify({ access_token: 'a', refresh_token: 'ra' }),
      )
      const session = createDesktopSession(origins)
      const first = await session.getAccountContext()
      holdA = true
      const stale = session.getAccountContext()
      await started
      await session.signOut()
      if (next === 'B') await session.signIn({ email: accountB.email, password: 'test' })
      const current = await session.getAccountContext()
      if (next === 'B') goOffline(new Error('offline'))
      else finishCheck(Response.json(accountA))
      await expect(stale).rejects.toThrow()
      expect(() => session.taskOwner(first.scope)).toThrow()
      expect(session.taskOwner(current.scope)).toBe(next === 'B' ? accountB.id : 'guest')
      await session.flushRevocations()
    } finally {
      vi.unstubAllGlobals()
      await rm(profile, { recursive: true, force: true })
    }
  },
)

test('concurrent and repeated account checks restore the saved token once per launch', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'steady-account-'))
  const account = { id: 'ead06aae-43ad-4178-96e7-9e83d159c4a0', email: 'account@example.test' }
  storage.getPath.mockReturnValue(profile)
  storage.isAsyncEncryptionAvailable.mockResolvedValue(true)
  storage.encryptStringAsync.mockImplementation(async (plain: string) => Buffer.from(plain))
  storage.decryptStringAsync.mockResolvedValue({
    result: JSON.stringify({ access_token: 'test-access', refresh_token: 'test-refresh' }),
  })
  const focus = vi.fn(async () => Response.json(account))
  vi.stubGlobal('fetch', focus)
  try {
    await writeFile(join(profile, 'account-session.enc'), 'test payload')
    const session = createDesktopSession({
      focus: 'https://steady.test/focus',
      sso: 'https://steady.test/sso',
    })
    expect(await Promise.all([session.getAccount(), session.getAccount()])).toEqual([
      account,
      account,
    ])
    expect(await session.getAccount()).toEqual(account)
    expect(storage.decryptStringAsync).toHaveBeenCalledTimes(1)
    expect(focus).toHaveBeenCalledTimes(3)
  } finally {
    vi.unstubAllGlobals()
    await rm(profile, { recursive: true, force: true })
  }
})

test('a legacy session rotates once for concurrent 401s and restores the replacement on restart', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'steady-rotation-'))
  const account = { id: 'ead06aae-43ad-4178-96e7-9e83d159c4a0', email: 'account@example.test' }
  const origins = { focus: 'https://steady.test/focus', sso: 'https://steady.test/sso' }
  const exchanges: unknown[] = []
  let generation = 0
  let validAccess = false
  storage.getPath.mockReturnValue(profile)
  storage.isAsyncEncryptionAvailable.mockResolvedValue(true)
  storage.decryptStringAsync.mockImplementation(async (bytes: Buffer) => ({
    result: bytes.toString(),
  }))
  storage.encryptStringAsync.mockImplementation(async (plain: string) => Buffer.from(plain))
  vi.stubGlobal('fetch', async (request: Request) => {
    if (request.url === origins.focus + '/account') {
      return validAccess && request.headers.get('authorization') === 'Bearer a' + generation
        ? Response.json(account)
        : new Response(null, { status: 401 })
    }
    expect([request.method, request.url]).toEqual(['POST', origins.sso + '/sessions/refresh'])
    const body = (await request.json()) as { refresh_token: string }
    exchanges.push(body)
    if (body.refresh_token !== 'r' + generation) return new Response(null, { status: 401 })
    generation++
    validAccess = true
    return Response.json({ access_token: 'a' + generation, refresh_token: 'r' + generation })
  })
  try {
    await writeFile(
      join(profile, 'account-session.enc'),
      JSON.stringify({ access_token: 'a0', refresh_token: 'r0' }),
    )
    const session = createDesktopSession(origins)
    expect(await Promise.all([session.getAccount(), session.getAccount()])).toEqual([
      account,
      account,
    ])
    validAccess = false
    expect(await createDesktopSession(origins).getAccount()).toEqual(account)
    expect(exchanges).toEqual([{ refresh_token: 'r0' }, { refresh_token: 'r1' }])
  } finally {
    vi.unstubAllGlobals()
    await rm(profile, { recursive: true, force: true })
  }
})

test('a session that sso closed keeps its account and tasks until the next sign-in or sign-out', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'steady-closed-session-'))
  const origins = { focus: 'https://steady.test/focus', sso: 'https://steady.test/sso' }
  const account = { id: 'ead06aae-43ad-4178-96e7-9e83d159c4a0', email: 'account@example.test' }
  storage.getPath.mockReturnValue(profile)
  storage.isAsyncEncryptionAvailable.mockResolvedValue(true)
  storage.decryptStringAsync.mockImplementation(async (bytes: Buffer) => ({
    result: bytes.toString(),
  }))
  storage.encryptStringAsync.mockImplementation(async (plain: string) => Buffer.from(plain))
  const requests: string[] = []
  // Focus no longer accepts the access token and sso refuses to renew the session.
  vi.stubGlobal('fetch', async (request: Request) => {
    requests.push(new URL(request.url).pathname)
    return new Response(null, { status: 401 })
  })
  try {
    await writeFile(
      join(profile, 'account-session.enc'),
      JSON.stringify({
        tokens: { access_token: 'a', refresh_token: 'r' },
        pendingRevocations: [],
        owner: account,
      }),
    )
    const session = createDesktopSession(origins)
    const closed = await session.getAccountContext()
    expect(requests).toEqual(['/focus/account', '/sso/sessions/refresh'])
    expect(closed).toEqual({ kind: 'signInRequired', account, scope: expect.any(String) })
    expect(session.taskOwner(closed.scope)).toBe(account.id)

    const relaunched = createDesktopSession(origins)
    const lapsed = await relaunched.getAccountContext()
    expect(lapsed).toMatchObject({ kind: 'signInRequired', account })
    // Sign-out leaves the unsent task changes of this account on the device.
    expect(await relaunched.storedAccountId()).toBe(account.id)
    // Its tasks close once no command of the old scope can reopen them.
    const closeTasks = vi.fn(async () => {
      expect(() => relaunched.taskOwner(lapsed.scope)).toThrow()
    })
    await relaunched.signOut(closeTasks)
    expect(closeTasks).toHaveBeenCalledOnce()
    expect(await relaunched.storedAccountId()).toBeNull()
    expect(await relaunched.getAccountContext()).toMatchObject({ kind: 'guest' })
    expect(await createDesktopSession(origins).getAccountContext()).toMatchObject({
      kind: 'guest',
    })
  } finally {
    vi.unstubAllGlobals()
    await rm(profile, { recursive: true, force: true })
  }
})
