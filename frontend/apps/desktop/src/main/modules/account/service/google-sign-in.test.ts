import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const electron = vi.hoisted(() => ({
  getPath: vi.fn(),
  decryptStringAsync: async (bytes: Buffer) => ({
    result: Buffer.from(bytes.toString(), 'base64').toString(),
  }),
  encryptStringAsync: async (plain: string) => Buffer.from(Buffer.from(plain).toString('base64')),
  isAsyncEncryptionAvailable: async () => true,
}))
vi.mock('electron', () => ({ app: { getPath: electron.getPath }, safeStorage: electron }))

import { createDesktopSession } from './account-session'
import { createGoogleSignIn, googlePage, returnAddress } from './google-sign-in'

const origins = { focus: 'https://steady.test/focus', sso: 'https://steady.test/sso' }
const account = { id: 'ead06aae-43ad-4178-96e7-9e83d159c4a0', email: 'anna@gmail.com' }
const page = 'https://accounts.google.com/o/oauth2/v2/auth?state=s'
let profile: string

beforeEach(async () => {
  profile = await mkdtemp(join(tmpdir(), 'steady-google-'))
  electron.getPath.mockReturnValue(profile)
  vi.stubGlobal('fetch', async (request: Request) => {
    const { pathname } = new URL(request.url)
    if (pathname.endsWith('/start'))
      return Response.json({ authorization_url: page, expires_in: 900 })
    if (pathname.endsWith('/result'))
      return Response.json({
        outcome: 'signed_in',
        tokens: { access_token: 'a', refresh_token: 'r' },
      })
    if (pathname === '/focus/account') return Response.json(account)
    return new Response(null, { status: 204 })
  })
})
afterEach(async () => {
  vi.unstubAllGlobals()
  await rm(profile, { recursive: true, force: true })
})

/** Steady as it starts with what the profile holds. */
function launched() {
  const session = createDesktopSession(origins)
  const openBrowser = vi.fn(async (_address: string) => {})
  const onReturn = vi.fn()
  const google = createGoogleSignIn({ origin: origins.sso, session, openBrowser, onReturn })
  return { session, google, openBrowser, onReturn }
}

test('a return to an app that was closed enters the account, and the secret is kept encrypted until then', async () => {
  const file = join(profile, 'provider-sign-in.enc')
  const closed = launched()
  expect(await closed.google.start('signIn')).toBeNull()
  expect(closed.openBrowser).toHaveBeenCalledExactlyOnceWith(page)
  expect(await readFile(file, 'utf8')).not.toContain('verifier')

  const { google, session, onReturn } = launched()
  const guest = await session.getAccountContext()
  expect(await google.returned(returnAddress + '?code=c0de')).toBe(true)
  expect(onReturn).toHaveBeenCalledExactlyOnceWith('signIn', {
    ...{ step: 'opened', email: account.email, linked: false },
  })
  expect(existsSync(file)).toBe(false)
  // The guest stays where they are until they enter it.
  expect(await session.getAccountContext()).toEqual(guest)
  expect(await google.enter()).toEqual(account)
  expect(await session.getAccountContext()).toMatchObject({ kind: 'signedIn', account })
  expect(() => session.taskOwner(guest.scope)).toThrow()
})

test('only a page of the web opens in the browser, and without HTTPS only the one of the checks', () => {
  expect(googlePage(page)).toBe(page)
  expect(googlePage('http://127.0.0.1:61774/auth')).toBe('http://127.0.0.1:61774/auth')
  for (const address of ['http://google.test/', 'file:///etc/passwd', 'javascript:1', 'x', ''])
    expect(googlePage(address)).toBeNull()
})
