import { AssistantChat, SeenContext, type AssistantApi } from '@steady/stores/assistant'
import { fetch } from 'expo/fetch'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { accountStore, issueAssistantToken } from '@/modules/account'
import { openAssistant } from '@/modules/assistant/service/phone-assistant'
import { phone } from './fake-phone'

// The shared code of the Assistant with what the phone gives it: its network, its token and its tasks.

// Expo's Jest preset loads CommonJS. Exercise the same MobX store through its Node entry.
jest.mock('mobx', () => jest.requireActual('mobx/dist/index.js'))
jest.mock('expo/fetch', () => ({ fetch: jest.fn() }))
jest.mock('@/modules/account', () => ({
  accountStore: { workspaceOwner: null },
  issueAssistantToken: jest.fn(async () => ({ token: 'assistant-jwt', expires_in: 600 })),
}))
jest.mock('@/modules/task-space', () => ({
  tasksFor: () => ({ readAssignable: async () => ({ projects: [], labels: [] }) }),
}))

const account = 'ead06aae-43ad-4178-96e7-9e83d159c4a0'
const open = (owner: string | null) => void Object.assign(accountStore, { workspaceOwner: owner })
const asked = jest.mocked(fetch)
/** What a test of the service has recorded. */
const recording = JSON.parse(
  readFileSync(
    join(__dirname, '../../../../contracts/assistant-streams/answer.json'),
    'utf8',
  ).replaceAll('{reply}', 'answer'),
) as { asked: string; events: unknown[]; chat: { messages: { parts: unknown[] }[] } }

beforeEach(() => {
  asked.mockReset()
  jest.mocked(issueAssistantToken).mockClear()
  open(account)
})

test('a recorded answer comes in parts and is put together as the service keeps it', async () => {
  let body!: ReadableStreamDefaultController<Uint8Array>
  asked.mockResolvedValue(
    new Response(new ReadableStream<Uint8Array>({ start: (own) => void (body = own) })) as never,
  )
  const assistant = openAssistant(account)
  const chat = new AssistantChat({
    api: {
      startReply: (...args) => assistant.startReply(account, ...args),
      watchOnline: (listener) => (listener(true), () => {}),
    } as Pick<AssistantApi, 'startReply' | 'watchOnline'> as AssistantApi,
    ...{ chat: null, newId: () => 'b1e0a8a4-0f0c-4d39-9f3e-7d2d2f6f5a10', remember: () => {} },
    ...{ isAllowed: () => true, onDenied: () => {}, openScreen: () => {} },
    context: new SeenContext(() => null),
  })
  const stop = chat.start()
  await chat.open()
  chat.send(recording.asked)
  await waitUntil(() => asked.mock.calls.length === 1)
  const [request, init] = asked.mock.calls[0]! as unknown as [Request, RequestInit]
  expect(request.headers.get('Authorization')).toBe('Bearer assistant-jwt')
  // The `Request` of React Native does not keep it, and the token would go wherever it is sent.
  expect(init).toEqual({ credentials: 'omit', redirect: 'error' })

  const text = recording.events
    .map((event, at) => {
      const data = event === '[DONE]' ? event : JSON.stringify(event)
      return `id: ${at + 1}\ndata: ${data}\n\n`
    })
    .join('')
  const bytes = new TextEncoder().encode(text)
  // Pieces that end wherever it happens, also in the middle of a letter.
  const middle = Math.floor(bytes.length / 2)
  for (let at = 0; at < middle; at += 7) body.enqueue(bytes.slice(at, Math.min(at + 7, middle)))
  await waitUntil(() => chat.activity === 'writing')
  expect(chat.turns[0]!.ending).toBeNull()
  body.enqueue(bytes.slice(middle))
  body.close()
  await waitUntil(() => !chat.isReplying)
  const told = (parts: unknown[]) =>
    (parts as { type: string; text?: string }[]).flatMap(({ type, text }) =>
      type === 'text' ? [text] : [],
    )
  expect(told(chat.turns[0]!.answer!.parts)).toEqual(told(recording.chat.messages.at(-1)!.parts))
  stop()
})

test('nothing is asked for a guest, another account or nobody', async () => {
  const assistant = openAssistant(account)
  for (const owner of ['guest', 'another', null]) {
    open(owner)
    await expect(assistant.listChats(account)).rejects.toThrow()
  }
  open('guest')
  await expect(openAssistant('guest').listChats('guest')).rejects.toThrow('в аккаунте')
  expect(issueAssistantToken).not.toHaveBeenCalled()
  expect(asked).not.toHaveBeenCalled()
})

test('a token lasts for its sign-in, not for the next one into the same account', async () => {
  asked.mockImplementation(async () => Response.json({ chats: [] }) as never)
  const first = openAssistant(account)
  await first.listChats(account)
  await first.listChats(account)
  expect(issueAssistantToken).toHaveBeenCalledTimes(1)
  await openAssistant(account).listChats(account)
  expect(issueAssistantToken).toHaveBeenCalledTimes(2)
})

test('the token is nowhere the phone keeps or logs anything', async () => {
  const logged = (['log', 'info', 'warn', 'error', 'debug'] as const).map((name) =>
    jest.spyOn(console, name).mockImplementation(() => {}),
  )
  asked.mockResolvedValueOnce(Response.json({ chats: [] }) as never)
  const assistant = openAssistant(account)
  await assistant.listChats(account)
  // A request that fails is what gets logged.
  asked.mockRejectedValue(new Error('The network is gone'))
  await assistant.readAccess(account)
  await new Promise<void>((resolve) => {
    const stop = assistant.followReply(account, 'chat', 'reply', 0, ({ kind }) => {
      if (kind !== 'lost') return
      stop()
      resolve()
    })
  })
  expect(asked).toHaveBeenCalledTimes(3)
  expect(JSON.stringify(logged.map(({ mock }) => mock.calls))).not.toContain('assistant-jwt')
  expect(JSON.stringify([...phone.kept])).not.toContain('assistant-jwt')
})

/** Lets the streams and the package `ai` go on until it is so. */
async function waitUntil(check: () => boolean) {
  for (let turn = 0; !check(); turn += 1) {
    if (turn > 2000) throw new Error('It has not come to that.')
    await new Promise((resolve) => setImmediate(resolve))
  }
}
