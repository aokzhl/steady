import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'

const storage = vi.hoisted(() => ({ getPath: vi.fn(), decryptStringAsync: vi.fn() }))
vi.mock('electron', () => ({ app: { getPath: storage.getPath }, safeStorage: storage }))

import { AccountSession } from './account-session'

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
    const session = new AccountSession({
      focus: 'https://steady.test/focus',
      sso: 'https://steady.test/sso',
    })
    expect(await Promise.all([session.current(), session.current()])).toEqual([account, account])
    expect(await session.current()).toEqual(account)
    expect(storage.decryptStringAsync).toHaveBeenCalledTimes(1)
    expect(focus).toHaveBeenCalledTimes(3)
  } finally {
    vi.unstubAllGlobals()
    await rm(profile, { recursive: true, force: true })
  }
})
