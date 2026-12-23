import { EmailNotConfirmed } from '@steady/native-session'
import { afterEach, expect, test, vi } from 'vitest'

import { createSessionApi } from './session-api'

const api = createSessionApi({ sso: 'https://steady.test/sso', focus: 'https://steady.test/focus' })
const email = 'a@example.test'
const credentials = { email, password: 'long enough' }
const entry = { ...credentials, code: '123456' }

function answer(status: number, headers: Record<string, string> = {}) {
  const requests: { path: string; body: unknown }[] = []
  vi.stubGlobal('fetch', async (request: Request) => {
    requests.push({ path: new URL(request.url).pathname, body: await request.json() })
    const empty = status === 202 || status === 204
    return new Response(empty ? null : '{"detail":"refused"}', {
      status,
      headers: empty
        ? { 'Content-Length': '0' }
        : { 'Content-Type': 'application/json', ...headers },
    })
  })
  return requests
}
afterEach(() => vi.unstubAllGlobals())

test('a right password of an unconfirmed email is told from a wrong one', async () => {
  answer(403)
  await expect(api.signIn(credentials)).rejects.toBeInstanceOf(EmailNotConfirmed)
  answer(401)
  expect(await api.signIn(credentials)).toBeNull()
})

test.each([
  ['/sso/accounts', () => api.register(credentials), credentials],
  ['/sso/accounts/confirmation/code', () => api.resendConfirmationCode(email), { email }],
  ['/sso/password-resets', () => api.requestPasswordReset(email), { email }],
] as const)('%s tells what became of the letter', async (path, request, body) => {
  const requests = answer(202)
  expect(await request()).toEqual({ status: 'sent' })
  expect(requests).toEqual([{ path, body }])
  answer(429, { 'Retry-After': '41' })
  expect(await request()).toEqual({ status: 'wait', seconds: 41 })
  answer(422)
  expect(await request()).toEqual({ status: 'invalidEmail' })
  answer(503)
  await expect(request()).rejects.toThrow('Не удалось отправить письмо с кодом.')
})

test.each([
  ['/sso/accounts/confirmation', () => api.confirmEmail(entry)],
  ['/sso/password-resets/confirmation', () => api.resetPassword(entry)],
] as const)('%s tells what became of the code', async (path, request) => {
  const requests = answer(204)
  expect(await request()).toBe('accepted')
  expect(requests).toEqual([{ path, body: entry }])
  answer(400)
  expect(await request()).toBe('wrongCode')
  answer(429)
  expect(await request()).toBe('tooManyAttempts')
  answer(503)
  await expect(request()).rejects.toThrow('Не удалось проверить код.')
})
