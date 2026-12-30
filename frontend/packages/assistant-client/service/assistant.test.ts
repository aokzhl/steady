import type { ReplyUpdate } from '@steady/stores/assistant-api'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createAssistant as create } from './assistant.ts'
import type { FunctionSpace } from './functions.ts'

/** Over the `fetch` that `createNetwork` puts in place of the real one. */
const createAssistant = (props: Omit<Parameters<typeof create>[0], 'fetch'>) =>
  create({ ...props, fetch: (request) => fetch(request) })

const chat = 'b1e0a8a4-0f0c-4d39-9f3e-7d2d2f6f5a10'
const reply = '7d3f0c52-9d43-4c0e-8a55-0f6f1a2b3c4d'
const asked = { id: reply, message: { id: 'message', text: 'Привет' } }
const origin = 'https://steady.test/assistant'

type Answer = { status?: number; body?: string | ReturnType<typeof createStream> }

/** The service as the network shows it: the requests it got and what it answers to each. */
function createNetwork(answers: Answer[]) {
  const requests: { method: string; path: string; token: string; body: unknown }[] = []
  vi.stubGlobal('fetch', async (request: Request) => {
    const { pathname, search } = new URL(request.url)
    requests.push({
      method: request.method,
      path: pathname.replace('/assistant/chats/' + chat, '') + search,
      token: request.headers.get('authorization') ?? '',
      body: request.body ? await request.json() : null,
    })
    const answer = answers.shift()
    if (!answer) throw new TypeError('fetch failed')
    const { status = 200, body = null } = answer
    if (body === null || typeof body === 'string')
      return new Response(body, { status, headers: { 'Content-Type': 'application/json' } })
    // The real `fetch` breaks the body off as well.
    request.signal.addEventListener('abort', body.cut)
    return new Response(body.body, { headers: { 'Content-Type': 'text/event-stream' } })
  })
  return requests
}

function createAccount() {
  let scope = 'scope'
  let issued = 0
  let isOpen = true
  return {
    session: {
      taskOwner(asking: unknown) {
        if (asking !== scope) throw new Error('Контекст задачи изменился.')
        return scope === 'guest' ? 'guest' : 'account'
      },
      issueAssistantToken: async () =>
        isOpen ? { token: 'token-' + ++issued, expires_in: 600 } : null,
    },
    changeTo: (next: string) => void (scope = next),
    close: () => void (isOpen = false),
  }
}

/** What the model is told of the Mac with each request. */
const context = {
  ...{ today: '2026-12-30', time: '01:30', time_zone: 'Asia/Almaty' },
  projects: [{ id: 'project', name: 'Личное' }],
  labels: [{ id: 'label', name: 'важное' }],
  seen: null,
}
/** The tasks of the account: only what a request tells of them. */
const space = (): FunctionSpace =>
  ({
    readAssignable: async () => ({
      projects: [{ id: 'project', name: 'Личное', color: null, archived: false }],
      labels: [{ id: 'label', name: 'важное', color: null }],
    }),
  }) as unknown as FunctionSpace

/** A stream the test writes to as the service does. */
function createStream() {
  let controller!: ReadableStreamDefaultController<Uint8Array>
  const body = new ReadableStream<Uint8Array>({ start: (own) => void (controller = own) })
  const encoder = new TextEncoder()
  return {
    body,
    write: (text: string) => controller.enqueue(encoder.encode(text)),
    writeBytes: (bytes: Uint8Array) => controller.enqueue(bytes),
    end: () => controller.close(),
    cut: () => controller.error(new TypeError('terminated')),
  }
}

const updates: ReplyUpdate[] = []
const listener = (update: ReplyUpdate) => void updates.push(update)
const settled = () => vi.advanceTimersByTimeAsync(0)

const { TZ } = process.env
beforeEach(() => {
  // Half past one at night: in UTC it is still the day before.
  process.env.TZ = 'Asia/Almaty'
  vi.useFakeTimers({ now: new Date('2026-12-29T20:30:00Z') })
  updates.length = 0
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  if (TZ === undefined) delete process.env.TZ
  else process.env.TZ = TZ
})

test('a reply comes event by event, however the network cuts it into pieces', async () => {
  const stream = createStream()
  const requests = createNetwork([{ body: stream }])
  const assistant = createAssistant({ origin, session: createAccount().session, space })
  assistant.startReply('scope', chat, asked, listener)
  await settled()
  expect(requests).toEqual([
    { method: 'POST', path: '/replies', token: 'Bearer token-1', body: { ...asked, context } },
  ])
  expect(updates).toEqual([{ kind: 'open' }])
  const bytes = new TextEncoder().encode(
    'id: 1\ndata: {"delta":"Привет"}\n\n: ping\n\nid: 2\ndata: [DONE]\n\n',
  )
  // In the middle of a letter.
  stream.writeBytes(bytes.slice(0, 26))
  await settled()
  expect(updates).toHaveLength(1)
  stream.writeBytes(bytes.slice(26))
  stream.end()
  await settled()
  expect(updates.slice(1)).toEqual([
    { kind: 'event', number: 1, data: '{"delta":"Привет"}' },
    { kind: 'event', number: 2, data: '[DONE]' },
    { kind: 'lost' },
  ])
})

test('a reply is followed from a number, and stopped listening to without an end of it', async () => {
  const stream = createStream()
  const requests = createNetwork([{ body: stream }])
  const assistant = createAssistant({ origin, session: createAccount().session, space })
  const leave = assistant.followReply('scope', chat, reply, 7, listener)
  await settled()
  expect(requests[0]).toMatchObject({ method: 'GET', path: `/replies/${reply}/events?after=7` })
  leave()
  await settled()
  await vi.advanceTimersByTimeAsync(120_000)
  expect(updates).toEqual([{ kind: 'open' }])
  expect(requests).toHaveLength(1)
})

test('a connection that is cut, or silent for longer than the pings of the service, is lost', async () => {
  const [cut, silent] = [createStream(), createStream()]
  createNetwork([{ body: cut }, { body: silent }])
  const assistant = createAssistant({ origin, session: createAccount().session, space })
  assistant.startReply('scope', chat, asked, listener)
  await settled()
  cut.cut()
  await settled()
  expect(updates.splice(0)).toEqual([{ kind: 'open' }, { kind: 'lost' }])
  assistant.followReply('scope', chat, reply, 1, listener)
  await settled()
  for (let ping = 0; ping < 5; ping += 1) {
    await vi.advanceTimersByTimeAsync(15_000)
    silent.write(': ping\n\n')
  }
  await settled()
  expect(updates.splice(0)).toEqual([{ kind: 'open' }])
  await vi.advanceTimersByTimeAsync(60_000)
  expect(updates).toEqual([{ kind: 'lost' }])
})

test.each([
  [404, { kind: 'refused', reason: 'unknown' }],
  [409, { kind: 'refused', reason: 'conflict' }],
  [410, { kind: 'refused', reason: 'gone' }],
  [422, { kind: 'refused', reason: 'failed' }],
  [429, { kind: 'lost' }],
  [503, { kind: 'lost' }],
] as const)('the answer %i is told as what it means', async (status, update) => {
  createNetwork([{ status, body: '{"detail":"no"}' }])
  const assistant = createAssistant({ origin, session: createAccount().session, space })
  assistant.startReply('scope', chat, asked, listener)
  await settled()
  expect(updates).toEqual([update])
})

test.each([
  ['daily_messages', 'day'],
  ['monthly_budget', 'month'],
] as const)('a limit that is used up, %s, is told with the moment it ends', async (detail, of) => {
  const until = '2026-12-31T19:00:00Z'
  createNetwork([{ status: 429, body: JSON.stringify({ detail, answers_again_at: until }) }])
  const assistant = createAssistant({ origin, session: createAccount().session, space })
  assistant.startReply('scope', chat, asked, listener)
  await settled()
  expect(updates).toEqual([{ kind: 'limited', limit: { of, until } }])
})

test('one token serves until it is old or refused', async () => {
  const requests = createNetwork([
    { status: 204 },
    { status: 204 },
    { status: 401, body: '{}' },
    { status: 204 },
    { status: 204 },
  ])
  const assistant = createAssistant({ origin, session: createAccount().session, space })
  const stop = () => assistant.stopReply('scope', chat, reply)
  expect([await stop(), await stop(), await stop()]).toEqual([true, true, true])
  await vi.advanceTimersByTimeAsync(600_000)
  expect(await stop()).toBe(true)
  expect(requests.map(({ token }) => token.at(-1))).toEqual(['1', '1', '1', '2', '3'])
  // Nothing answers any more.
  expect(await stop()).toBe(false)
})

test('a reply the service does not know is stopped as well, and one it did not hear of is not', async () => {
  createNetwork([
    { status: 404, body: '{"detail":"Not found"}' },
    { status: 503, body: '{}' },
  ])
  const assistant = createAssistant({ origin, session: createAccount().session, space })
  expect(await assistant.stopReply('scope', chat, reply)).toBe(true)
  expect(await assistant.stopReply('scope', chat, reply)).toBe(false)
})

test('a stopped service is no answer about a chat, though something else gives a 404 in its place', async () => {
  // The words of Railway, which answers so for every path while a service has no deployment.
  const body = '{"status":"error","code":404,"message":"Application not found","request_id":"n"}'
  const answers = [body, body, body, body, body, body, '<h1>Not Found</h1>', '', '{}']
  createNetwork(answers.map((body) => ({ status: 404, body })))
  const assistant = createAssistant({ origin, session: createAccount().session, space })
  const lost = { kind: 'lost' }
  expect(await assistant.readAccess('scope')).toEqual(lost)
  expect(await assistant.listChats('scope')).toEqual(lost)
  expect(await assistant.deleteChat('scope', chat)).toEqual(lost)
  expect(await assistant.withdrawConsent('scope', true)).toEqual(lost)
  expect(await assistant.stopReply('scope', chat, reply)).toBe(false)
  assistant.startReply('scope', chat, asked, listener)
  await settled()
  expect(updates).toEqual([lost])
  for (let left = 3; left > 0; left--) expect(await assistant.readChat('scope', chat)).toEqual(lost)
})

test('a chat is read as the service keeps it, and an unknown one is none', async () => {
  const messages = [{ id: 'message', role: 'user', parts: [{ type: 'text', text: 'Привет' }] }]
  const body = JSON.stringify({ id: chat, messages, last_reply: { id: reply, status: 'running' } })
  createNetwork([
    { body },
    { status: 404, body: '{"detail":"Not found"}' },
    { body: '{"messages":"?"}' },
  ])
  const assistant = createAssistant({ origin, session: createAccount().session, space })
  const read = () => assistant.readChat('scope', chat)
  expect(await read()).toEqual({
    kind: 'read',
    chat: { messages, lastReply: { id: reply, status: 'running' } },
  })
  expect(await read()).toEqual({ kind: 'read', chat: null })
  expect(await read()).toEqual({ kind: 'refused', reason: 'failed' })
  expect(await read()).toEqual({ kind: 'lost' })
})

test('a closed session asks to sign in, and a guest or another account gets nothing', async () => {
  const requests = createNetwork([])
  const account = createAccount()
  const assistant = createAssistant({ origin, session: account.session, space })
  account.close()
  expect(await assistant.readChat('scope', chat)).toEqual({ kind: 'refused', reason: 'signIn' })
  account.changeTo('guest')
  await expect(assistant.readChat('guest', chat)).rejects.toThrow()
  await expect(assistant.readChat('scope', chat)).rejects.toThrow()
  expect(() => assistant.startReply('scope', chat, asked, listener)).toThrow()
  expect(requests).toEqual([])
})

test('nothing of an account comes once another one is open', async () => {
  const stream = createStream()
  const requests = createNetwork([{ body: stream }, { status: 204 }])
  const account = createAccount()
  const assistant = createAssistant({ origin, session: account.session, space })
  assistant.startReply('scope', chat, asked, listener)
  await settled()
  updates.length = 0
  account.changeTo('other')
  stream.write('id: 1\ndata: {}\n\n')
  await settled()
  expect(updates).toEqual([])
  // Neither its token.
  await assistant.stopReply('other', chat, reply)
  expect(requests.at(-1)!.token).toBe('Bearer token-2')
})

test('without an address there is no Assistant', async () => {
  const assistant = createAssistant({ origin: null, session: createAccount().session, space })
  expect(assistant.isThere).toBe(false)
  await expect(assistant.readChat('scope', chat)).rejects.toThrow()
})

test('what is open goes with a request only as long as the person lets it', async () => {
  const [first, second] = [createStream(), createStream()]
  const requests = createNetwork([{ body: first }, { body: second }])
  const assistant = createAssistant({ origin, session: createAccount().session, space })
  const seen = { kind: 'task', id: reply, name: 'Макет' } as const
  assistant.startReply('scope', chat, { ...asked, seen }, listener)
  assistant.startReply('scope', chat, asked, listener)
  await settled()
  expect(requests.map(({ body }) => (body as { context: typeof context }).context.seen)).toEqual([
    ...[seen, null],
  ])
})

test('the results of functions go to the service under its names', async () => {
  const stream = createStream()
  const requests = createNetwork([{ body: stream }])
  const assistant = createAssistant({ origin, session: createAccount().session, space })
  const results = [
    { call: 'call-1', output: { status: 'cancelled' } },
    { call: 'call-2', error: 'day: Такого дня нет.' },
  ]
  assistant.startReply('scope', chat, { id: reply, results }, listener)
  await settled()
  expect(requests[0]!.body).toEqual({
    ...{ id: reply, context },
    tool_results: [
      { tool_call_id: 'call-1', output: { status: 'cancelled' } },
      { tool_call_id: 'call-2', error: 'day: Такого дня нет.' },
    ],
  })
})

test('functions work with the tasks of the current account alone', async () => {
  const account = createAccount()
  const opened = vi.fn(space)
  const assistant = createAssistant({ origin, session: account.session, space: opened })
  const call = { message: reply, call: 'call-1', name: 'propose_create', input: {} }
  expect(() => assistant.openCalls('another', [call])).toThrow('Контекст задачи изменился.')
  account.changeTo('guest')
  await expect(assistant.decide('guest', call, { kind: 'undo' })).rejects.toThrow('в аккаунте')
  expect(opened).not.toHaveBeenCalled()
})

const consent = {
  ...{ version: 'v1', purpose: 'Зачем', sent: 'Что', changes: 'Ничего', summary: 'Коротко' },
}
const shown = { ...consent, recipients: ['OpenRouter'], recipients_note: 'Кому' }

test.each([
  [false, false, 'closed'],
  [false, true, 'closed'],
  [true, false, 'off'],
  [true, true, 'on'],
] as const)('in the beta: %s, consented: %s – it is %s', async (isInBeta, isGiven, state) => {
  const body = JSON.stringify({ in_beta: isInBeta, consent_given: isGiven, consent: shown })
  createNetwork([{ body }])
  const assistant = createAssistant({ origin, session: createAccount().session, space })
  expect(await assistant.readAccess('scope')).toEqual({
    kind: 'read',
    value: {
      state,
      consent: {
        ...shown,
        recipients: undefined,
        recipients_note: undefined,
        recipientsNote: 'Кому',
      },
    },
  })
})

test('a consent is to a version, and what the service refuses is told by its reason', async () => {
  const requests = createNetwork([{ status: 409 }, { status: 403 }, { status: 500 }, {}])
  const assistant = createAssistant({ origin, session: createAccount().session, space })
  const answers = []
  for (const version of ['v1', 'v2', 'v3'])
    answers.push(await assistant.giveConsent('scope', version))
  expect(answers).toEqual([
    { kind: 'refused', reason: 'conflict' },
    { kind: 'refused', reason: 'access' },
    { kind: 'lost' },
  ])
  expect(requests[0]).toMatchObject({ method: 'PUT', body: { version: 'v1' } })
})

test('the consent is taken back with the chats or without them', async () => {
  const requests = createNetwork([{ status: 204 }, { status: 204 }])
  const assistant = createAssistant({ origin, session: createAccount().session, space })
  for (const deleteChats of [false, true])
    expect(await assistant.withdrawConsent('scope', deleteChats)).toEqual({
      kind: 'read',
      value: null,
    })
  expect(requests.map(({ method, path }) => method + ' ' + path)).toEqual([
    'DELETE /assistant/consent?delete_chats=false',
    'DELETE /assistant/consent?delete_chats=true',
  ])
})

test('the past chats are listed and deleted, and none of them for a scope that is gone', async () => {
  const past = { id: chat, title: 'Привет', last_message_at: '2026-12-28T10:00:00Z' }
  const requests = createNetwork([
    { body: JSON.stringify({ chats: [past] }) },
    { status: 204 },
    { status: 404, body: '{"detail":"Not found"}' },
    { body: JSON.stringify({ chats: [past] }) },
  ])
  const account = createAccount()
  const assistant = createAssistant({ origin, session: account.session, space })
  expect(await assistant.listChats('scope')).toEqual({
    kind: 'read',
    value: [{ id: chat, title: 'Привет', lastMessageAt: past.last_message_at }],
  })
  expect(await assistant.deleteChat('scope', chat)).toEqual({ kind: 'read', value: null })
  expect(await assistant.deleteChat('scope', chat)).toEqual({ kind: 'refused', reason: 'unknown' })
  expect(requests[1]).toMatchObject({ method: 'DELETE', path: '' })
  // The answer comes after another account has signed in.
  const late = assistant.listChats('scope')
  account.changeTo('other')
  await expect(late).rejects.toThrow()
})
