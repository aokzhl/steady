import { EmailNotConfirmed } from '@steady/native-session'
import { createSessionApi } from './session-api'

const origins = { sso: 'https://steady.test/sso', focus: 'https://steady.test/focus' }
const credentials = { email: 'a@example.test', password: 'test-password' }
const account = { id: '00aed6a7-6e05-422e-a299-c46ee8251654', email: credentials.email }

test('signs in under the configured service path and confirms the account with Focus', async () => {
  const requests: Request[] = []
  const request = async (input: Request) => {
    requests.push(input)
    return Response.json(
      input.method === 'POST' ? { access_token: 'access', refresh_token: 'refresh' } : account,
    )
  }
  const api = createSessionApi(origins, request)
  const issued = await api.signIn(credentials)
  expect(issued).toEqual({ access_token: 'access', refresh_token: 'refresh' })
  expect(await api.account(issued!.access_token)).toEqual(account)
  expect(requests.map(({ url }) => url)).toEqual([
    'https://steady.test/sso/sessions',
    'https://steady.test/focus/account',
  ])
  expect(await requests[0]!.json()).toEqual(credentials)
  expect(requests[1]!.headers.get('Authorization')).toBe('Bearer access')
})

test('an email that still waits for its code is told apart from a refused password', async () => {
  const answer = (status: number) =>
    createSessionApi(origins, async () => Response.json({ detail: 'refused' }, { status }))
  await expect(answer(403).signIn(credentials)).rejects.toThrow(EmailNotConfirmed)
  await expect(answer(401).signIn(credentials)).resolves.toBeNull()
  // sso under load refuses nobody.
  await expect(answer(503).signIn(credentials)).rejects.not.toThrow(EmailNotConfirmed)
})

test('a password reset tells each answer of sso apart', async () => {
  const requests: Request[] = []
  const answer = (status: number, headers = {}) =>
    createSessionApi(origins, async (request) => {
      requests.push(request)
      return new Response(null, { status, headers })
    })
  const { email } = credentials
  await expect(answer(202).requestPasswordReset(email)).resolves.toEqual({ status: 'sent' })
  await expect(answer(422).requestPasswordReset(email)).resolves.toEqual({ status: 'invalidEmail' })
  await expect(answer(429, { 'Retry-After': '1500' }).requestPasswordReset(email)).resolves.toEqual(
    { status: 'wait', seconds: 1500 },
  )
  await expect(answer(503).requestPasswordReset(email)).rejects.toThrow()
  const entry = { email, code: '246810', password: 'new-password' }
  await expect(answer(204).resetPassword(entry)).resolves.toBe('accepted')
  await expect(answer(400).resetPassword(entry)).resolves.toBe('wrongCode')
  await expect(answer(429).resetPassword(entry)).resolves.toBe('tooManyAttempts')
  await expect(answer(503).resetPassword(entry)).rejects.toThrow()
  expect(requests[0]!.url).toBe('https://steady.test/sso/password-resets')
  expect(await requests[0]!.json()).toEqual({ email })
  expect(requests[4]!.url).toBe('https://steady.test/sso/password-resets/confirmation')
  expect(await requests[4]!.json()).toEqual(entry)
})

test('refresh and logout explicitly present the token for the selected device session', async () => {
  const requests: Request[] = []
  const api = createSessionApi(origins, async (request) => {
    requests.push(request)
    if (request.url.endsWith('/logout')) return new Response(null, { status: 204 })
    return Response.json({ access_token: 'a2', refresh_token: 'r2' })
  })
  await expect(api.refresh('r1')).resolves.toEqual({ access_token: 'a2', refresh_token: 'r2' })
  await api.revoke('r2')
  expect(requests.map(({ url }) => url)).toEqual([
    'https://steady.test/sso/sessions/refresh',
    'https://steady.test/sso/sessions/logout',
  ])
  expect(await requests[0]!.json()).toEqual({ refresh_token: 'r1' })
  expect(await requests[1]!.json()).toEqual({ refresh_token: 'r2' })
})

test('only an unauthorized account or refresh is treated as an invalid session', async () => {
  const denied = createSessionApi(origins, async () => new Response(null, { status: 401 }))
  expect(await denied.refresh('expired')).toBeNull()
  expect(await denied.account('expired')).toBeNull()
  const unavailable = createSessionApi(origins, async () => new Response(null, { status: 503 }))
  await expect(unavailable.account('valid')).rejects.toThrow()
  await expect(unavailable.revoke('pending')).rejects.toThrow()
  const malformed = createSessionApi(origins, async () =>
    Response.json({ email: credentials.email }),
  )
  await expect(malformed.account('valid')).rejects.toThrow()
  await expect(malformed.refresh('valid')).rejects.toThrow()
})

test('credentials are rejected before contacting a service configured over HTTP', async () => {
  const request = jest.fn()
  const api = createSessionApi({ ...origins, sso: 'http://steady.test/sso' }, request)
  await expect(api.signIn(credentials)).rejects.toThrow('HTTPS')
  expect(request).not.toHaveBeenCalled()
})

test('issues the sync and Assistant tokens for the device session and refuses an expired access token', async () => {
  const requests: Request[] = []
  const api = createSessionApi(origins, async (request) => {
    requests.push(request)
    if (request.headers.get('Authorization') === 'Bearer expired')
      return new Response(null, { status: 401 })
    const token = request.url.endsWith('/sync-tokens') ? 'sync-jwt' : 'assistant-jwt'
    return Response.json({ token, expires_in: 300 })
  })
  await expect(api.syncToken('access')).resolves.toEqual({ token: 'sync-jwt', expires_in: 300 })
  await expect(api.syncToken('expired')).resolves.toBeNull()
  expect(requests[0]!.url).toBe('https://steady.test/sso/sync-tokens')
  expect(requests[0]!.method).toBe('POST')
  expect(requests[0]!.headers.get('Authorization')).toBe('Bearer access')
  await expect(api.assistantToken('access')).resolves.toMatchObject({ token: 'assistant-jwt' })
  await expect(api.assistantToken('expired')).resolves.toBeNull()
  expect(requests[2]!.url).toBe('https://steady.test/sso/assistant-tokens')
})

test('delivers one upload transaction to Focus and keeps it queued while Focus cannot answer', async () => {
  const operations = [
    {
      id: '6c0e8a6e-8a2f-4f44-9bd1-0d2f6c8a4b11',
      table: 'tasks' as const,
      op: 'put' as const,
      row_id: '0f6c3f4e-2a8b-4c55-a2fb-33c6a0e1d7f2',
      data: { title: 'Задача с iPhone' },
    },
    {
      id: '2b7f3c1d-5e4a-4b6c-9d8e-7f6a5b4c3d2e',
      table: 'task_occurrences' as const,
      op: 'patch' as const,
      row_id: '9a8b7c6d-5e4f-4a3b-8c2d-1e0f9a8b7c6d',
      data: { completed: true },
      expected: { completed: 2 },
    },
  ]
  const outcomes = [
    { id: operations[0]!.id, status: 'applied', revisions: { title: 1 } },
    {
      id: operations[1]!.id,
      status: 'conflict',
      confirmed: { completed: false },
      revisions: { completed: 3 },
    },
  ]
  const requests: Request[] = []
  const api = createSessionApi(origins, async (request) => {
    requests.push(request)
    return Response.json({ outcomes })
  })
  await expect(api.applyTaskChanges('access', operations)).resolves.toEqual(outcomes)
  expect(requests[0]!.url).toBe('https://steady.test/focus/task-changes')
  expect(requests[0]!.headers.get('Authorization')).toBe('Bearer access')
  expect(await requests[0]!.json()).toEqual({ operations })

  const denied = createSessionApi(origins, async () => new Response(null, { status: 401 }))
  await expect(denied.applyTaskChanges('expired', operations)).resolves.toBeNull()
  const invalid = createSessionApi(origins, async () => Response.json({}, { status: 422 }))
  await expect(invalid.applyTaskChanges('access', operations)).resolves.toBe('invalid')
  const unavailable = createSessionApi(origins, async () => new Response(null, { status: 503 }))
  await expect(unavailable.applyTaskChanges('access', operations)).rejects.toThrow()
})
