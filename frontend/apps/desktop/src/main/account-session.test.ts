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

test('concurrent and repeated account checks restore the saved token once per launch', async () => {
  const profile = await mkdtemp(join(tmpdir(), 'steady-account-'))
  const account = { id: 'ead06aae-43ad-4178-96e7-9e83d159c4a0', email: 'account@example.test' }
  storage.getPath.mockReturnValue(profile)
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
