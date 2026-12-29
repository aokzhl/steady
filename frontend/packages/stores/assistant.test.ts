import { readFileSync } from 'node:fs'
import { when } from 'mobx'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import {
  AssistantChat,
  type AskedReply,
  type AssistantApi,
  type ChatReading,
  type ReplyUpdate,
  type StoredChat,
} from './assistant.ts'

type Recording = {
  asked: string
  waits_after: number
  events: unknown[]
  chat: { messages: StoredChat['messages']; last_reply: StoredChat['lastReply'] }
}

/** What the service itself has sent: its tests write these files. */
function recording(name: string, reply = '{reply}', message = 'message'): Recording {
  const file = new URL(`../../../contracts/assistant-streams/${name}.json`, import.meta.url)
  const text = readFileSync(file, 'utf8').replaceAll('{reply}', reply)
  return JSON.parse(text.replaceAll('"id": "message"', `"id": ${JSON.stringify(message)}`))
}

/** A service whose connections the test opens, cuts and feeds with recorded events. */
function createService() {
  type Connection = {
    chat: string
    /** The request that opened it; null for one that goes on with `reply` after a number. */
    asked: AskedReply | null
    reply: string
    after: number
    send: (update: ReplyUpdate) => void
    isOpen: boolean
  }
  const connections: Connection[] = []
  const stopped: string[] = []
  let stored: ChatReading = { kind: 'read', chat: null }
  let canStop = true
  let tellOnline: (isOnline: boolean) => void = () => {}
  const connect = (more: Pick<Connection, 'chat' | 'asked' | 'reply' | 'after' | 'send'>) => {
    const connection = { ...more, isOpen: true }
    connections.push(connection)
    return () => void (connection.isOpen = false)
  }
  const api: AssistantApi = {
    readChat: vi.fn(async () => stored),
    startReply: (chat, asked, send) => connect({ chat, asked, reply: asked.id, after: 0, send }),
    followReply: (chat, reply, after, send) => connect({ chat, asked: null, reply, after, send }),
    async stopReply(_chat, reply) {
      stopped.push(reply)
      return canStop
    },
    watchOnline(listener) {
      tellOnline = listener
      listener(true)
      return () => {}
    },
  }
  const last = () => connections.at(-1)!
  return {
    ...{ api, connections, stopped, last },
    stores: (chat: ChatReading) => void (stored = chat),
    refusesStop: (refuses: boolean) => void (canStop = !refuses),
    goOnline: (isOnline: boolean) => tellOnline(isOnline),
    /** Sends the events of a recorded reply with the numbers `from` to `to`, both included. */
    play(name: string, from: number, to = Infinity) {
      const connection = last()
      recording(name, connection.reply).events.forEach((event, index) => {
        if (index + 1 < from || index + 1 > to) return
        const data = typeof event === 'string' ? event : JSON.stringify(event)
        connection.send({ kind: 'event', number: index + 1, data })
      })
    },
  }
}

function createChat(service: ReturnType<typeof createService>, chat: string | null = null) {
  let ids = 0
  const remembered: string[] = []
  const store = new AssistantChat({
    ...{ api: service.api, chat, newId: () => `id-${++ids}` },
    remember: (id) => void remembered.push(id),
  })
  const stop = store.start()
  return { store, stop, remembered }
}

const said = ({ store }: { store: AssistantChat }) =>
  store.turns.map(({ asked, answer, ending }) => [
    textOf(asked.parts),
    answer && textOf(answer.parts),
    ending,
  ])
const textOf = (parts: StoredChat['messages'][number]['parts']) =>
  parts.map((part) => (part.type === 'text' ? part.text : '')).join('')
/** Lets the package take in what was sent. */
const settled = () => vi.advanceTimersByTimeAsync(0)
const whole = textOf(recording('answer').chat.messages.at(-1)!.parts)
const question = recording('answer').asked

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

test('an answer comes as it is written and ends as the service keeps it', async () => {
  const service = createService()
  const opened = createChat(service)
  const { store } = opened
  await store.open()
  expect(store.turns).toEqual([])
  store.draft = `  ${question} `
  expect(store.canSend).toBe(true)
  store.send()
  // The chat gets its id with the first message, and the next start finds it.
  const { chat, asked } = service.last()
  expect(opened.remembered).toEqual([chat])
  expect(asked!.message.text).toBe(question)
  expect([store.draft, store.activity, store.canSend]).toEqual(['', 'thinking', false])
  expect(said(opened)).toEqual([[question, null, null]])

  service.play('answer', 1, 4)
  await settled()
  expect(said(opened)).toEqual([[question, 'На этой неделе ', null]])
  expect(store.activity).toBe('writing')
  service.play('answer', 5)
  await settled()
  expect(said(opened)).toEqual([[question, whole, null]])
  expect([store.activity, store.isReplying, service.last().isOpen]).toEqual([null, false, false])
  const kept = recording('answer', asked!.id, asked!.message.id).chat.messages
  expect(store.turns.map(({ answer }) => answer?.id)).toEqual([kept[1]!.id])

  store.draft = 'Дальше'
  store.send()
  expect(service.last().chat).toBe(chat)
  expect(opened.remembered).toEqual([chat])
})

test('after a lost connection the reply goes on without a loss or a repeat', async () => {
  const service = createService()
  const opened = createChat(service)
  const { store } = opened
  await store.open()
  store.send(question)
  const { reply } = service.last()
  service.play('answer', 1, 5)
  service.last().send({ kind: 'lost' })
  await settled()
  expect(store.activity).toBe('reconnecting')
  expect(service.connections).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(60_000)
  expect(service.connections).toHaveLength(2)
  expect(service.last()).toMatchObject({ asked: null, reply, after: 5 })
  // The connection stands, though the model says nothing yet.
  service.last().send({ kind: 'open' })
  expect(store.activity).toBe('writing')
  // Events that came before are told again.
  service.play('answer', 3, 7)
  service.play('answer', 6)
  await settled()
  expect(said(opened)).toEqual([[question, whole, null]])
})

test('each try to connect waits longer, and the network that is back ends the wait', async () => {
  const service = createService()
  const { store } = createChat(service)
  await store.open()
  store.send(question)
  const first = service.last().asked
  const waits: number[] = []
  for (let count = 0; count < 9; count += 1) {
    service.last().send({ kind: 'lost' })
    const before = service.connections.length
    const from = Date.now()
    while (service.connections.length === before) await vi.advanceTimersByTimeAsync(100)
    waits.push(Date.now() - from)
  }
  expect(waits).toEqual(waits.toSorted((a, b) => a - b))
  expect(waits.at(-1)).toBeGreaterThan(waits[0]! * 10)
  expect(waits.at(-1)).toBeLessThanOrEqual(30_000)
  // Nothing has come of the reply: the very same request, which the service takes once, is repeated.
  expect(service.last().asked).toEqual(first)
  service.last().send({ kind: 'lost' })
  const before = service.connections.length
  service.goOnline(false)
  expect(store.blocked).toBe('offline')
  service.goOnline(true)
  expect(service.connections).toHaveLength(before + 1)
  expect(store.blocked).toBeNull()
})

test('«Стоп» ends the reply in the service and keeps what is written', async () => {
  const service = createService()
  const opened = createChat(service)
  const { store } = opened
  await store.open()
  store.send('Расскажи подробно')
  // Too early: the service may not know the reply yet.
  store.stop()
  expect([service.stopped, store.activity]).toEqual([[], 'stopping'])
  service.play('stopped', 1, 5)
  expect(service.stopped).toEqual([service.last().reply])
  service.play('stopped', 6)
  await settled()
  expect(said(opened)).toEqual([['Расскажи подробно', 'Начну с начала. ', 'stopped']])
  expect([store.isReplying, store.activity]).toEqual([false, null])
})

test('«Стоп» that did not get through is repeated', async () => {
  const service = createService()
  const { store } = createChat(service)
  await store.open()
  store.send('Расскажи подробно')
  service.play('stopped', 1, 4)
  service.refusesStop(true)
  store.stop()
  await settled()
  service.refusesStop(false)
  await vi.advanceTimersByTimeAsync(5_000)
  expect(service.stopped).toHaveLength(2)
  await vi.advanceTimersByTimeAsync(60_000)
  expect(service.stopped).toHaveLength(2)
})

test('«Стоп» of a message that has not reached the service ends it here', async () => {
  const service = createService()
  const opened = createChat(service)
  await opened.store.open()
  opened.store.send(question)
  service.last().send({ kind: 'lost' })
  opened.store.stop()
  await settled()
  expect(said(opened)).toEqual([[question, null, 'stopped']])
  await vi.advanceTimersByTimeAsync(60_000)
  expect(service.connections).toHaveLength(1)
  // It may have got there all the same: the service is told too. The words can be sent again.
  expect(service.stopped).toEqual([service.last().reply])
  opened.store.retry()
  expect(service.last().asked!.message.text).toBe(question)
})

test('«Стоп» without a connection ends the reply at once here, and in the service once it is back', async () => {
  const service = createService()
  service.stores({
    kind: 'read',
    chat: {
      messages: storedChat('answer').messages.slice(0, 1),
      lastReply: { id: 'reply', status: 'running' },
    },
  })
  const opened = createChat(service, 'chat')
  const { store } = opened
  await store.open()
  await settled()
  // The reply was asked for before the restart, and nothing of it has come yet.
  service.last().send({ kind: 'lost' })
  service.refusesStop(true)
  store.stop()
  await settled()
  expect(said(opened)).toEqual([[question, null, 'stopped']])
  expect(store.isReplying).toBe(false)
  service.refusesStop(false)
  service.goOnline(true)
  await settled()
  expect(service.stopped).toEqual(['reply', 'reply'])
  await vi.advanceTimersByTimeAsync(60_000)
  expect(service.stopped).toHaveLength(2)
})

test('a reply that broke off is tried again as the same message', async () => {
  const service = createService()
  const opened = createChat(service)
  const { store } = opened
  await store.open()
  const { asked } = recording('interrupted')
  store.send(asked)
  const first = service.last().asked!
  service.play('interrupted', 1)
  await settled()
  expect(said(opened)).toEqual([[asked, 'Нашёл просроченные задачи. ', 'interrupted']])
  expect(store.isReplying).toBe(false)

  store.retry()
  const second = service.last().asked!
  expect(second.message).toEqual(first.message)
  expect(second.id).not.toBe(first.id)
  expect(said(opened)).toEqual([[asked, null, null]])
  service.play('answer', 1)
  await settled()
  expect(said(opened)).toEqual([[asked, whole, null]])
})

test('a new message leaves the mark at the reply that broke off', async () => {
  const service = createService()
  const opened = createChat(service)
  await opened.store.open()
  opened.store.send('Раз')
  service.play('interrupted', 1)
  await settled()
  opened.store.send('Два')
  service.play('answer', 1)
  await settled()
  expect(said(opened)).toEqual([
    ['Раз', 'Нашёл просроченные задачи. ', 'interrupted'],
    ['Два', whole, null],
  ])
})

const storedChat = (name: string): StoredChat => {
  const { messages, last_reply } = recording(name, 'reply').chat
  return { messages, lastReply: last_reply }
}

test('the next start shows the whole reply that was written meanwhile', async () => {
  const service = createService()
  service.stores({ kind: 'read', chat: storedChat('answer') })
  const opened = createChat(service, 'chat')
  await opened.store.open()
  expect(service.api.readChat).toHaveBeenCalledWith('chat')
  expect(said(opened)).toEqual([[question, whole, null]])
  expect([service.connections.length, opened.store.canSend]).toEqual([0, false])
  opened.store.draft = 'Ещё'
  expect(opened.store.canSend).toBe(true)
})

test('the next start goes on with a reply that is still written, from its beginning', async () => {
  const service = createService()
  const { messages } = storedChat('answer')
  const lastReply = { id: 'reply', status: 'running' } as const
  service.stores({ kind: 'read', chat: { messages: messages.slice(0, 1), lastReply } })
  const opened = createChat(service, 'chat')
  await opened.store.open()
  await settled()
  expect(opened.store.isReplying).toBe(true)
  expect(service.last()).toMatchObject({ chat: 'chat', asked: null, reply: 'reply', after: 0 })
  service.play('answer', 1)
  await settled()
  expect(said(opened)).toEqual([[question, whole, null]])
})

test.each(['interrupted', 'stopped'] as const)(
  'the next start tells that the last reply was %s',
  async (name) => {
    const service = createService()
    service.stores({ kind: 'read', chat: storedChat(name) })
    const opened = createChat(service, 'chat')
    await opened.store.open()
    expect(said(opened).at(-1)![2]).toBe(name)
    opened.store.retry()
    expect(service.last().asked!.message).toEqual({ id: 'message', text: recording(name).asked })
  },
)

test('a chat that cannot be read tells so and opens once the service answers', async () => {
  const service = createService()
  service.stores({ kind: 'lost' })
  const opened = createChat(service, 'chat')
  const { store } = opened
  await store.open()
  store.draft = 'Вопрос'
  expect([store.blocked, store.canSend]).toEqual(['unreachable', false])
  store.send()
  expect(service.connections).toHaveLength(0)
  service.stores({ kind: 'read', chat: storedChat('answer') })
  await vi.advanceTimersByTimeAsync(60_000)
  expect([store.blocked, store.canSend]).toEqual([null, true])
  expect(said(opened)).toEqual([[question, whole, null]])
})

test('without a network nothing is sent and the draft stays', async () => {
  const service = createService()
  const { store } = createChat(service)
  await store.open()
  service.goOnline(false)
  store.draft = 'Вопрос'
  store.send()
  expect([store.blocked, store.canSend, store.draft]).toEqual(['offline', false, 'Вопрос'])
  expect(service.connections).toHaveLength(0)
})

test('a message the chat has no place for comes back into the field, beside what the chat holds', async () => {
  const service = createService()
  const opened = createChat(service)
  const { store } = opened
  await store.open()
  store.send('Второй вопрос')
  service.stores({ kind: 'read', chat: storedChat('answer') })
  service.last().send({ kind: 'refused', reason: 'conflict' })
  await settled()
  expect(said(opened)).toEqual([[question, whole, null]])
  expect([store.draft, store.isReplying]).toEqual(['Второй вопрос', false])
})

test('a message that comes back does not take the place of what is typed since', async () => {
  const service = createService()
  const { store } = createChat(service)
  await store.open()
  store.send('Второй вопрос')
  store.type('Третий')
  service.last().send({ kind: 'refused', reason: 'conflict' })
  await settled()
  expect(store.draft).toBe('Второй вопрос\nТретий')
})

test('events the service no longer has give way to the messages it keeps', async () => {
  const service = createService()
  const opened = createChat(service)
  const { store } = opened
  await store.open()
  store.send(question)
  const { message } = service.last().asked!
  service.play('answer', 1, 4)
  service.last().send({ kind: 'lost' })
  await vi.advanceTimersByTimeAsync(5_000)
  const { chat } = recording('answer', 'reply', message.id)
  service.stores({ kind: 'read', chat: { messages: chat.messages, lastReply: chat.last_reply } })
  service.last().send({ kind: 'refused', reason: 'gone' })
  await settled()
  expect(said(opened)).toEqual([[question, whole, null]])
  expect(store.draft).toBe('')
})

test('a closed session asks to sign in, and the message waits in the field', async () => {
  const service = createService()
  const opened = createChat(service)
  await opened.store.open()
  opened.store.send(question)
  service.last().send({ kind: 'refused', reason: 'signIn' })
  await settled()
  expect(opened.store.blocked).toBe('signIn')
  expect([said(opened), opened.store.draft]).toEqual([[], question])
})

test('over a limit the message waits in the field until the Assistant answers again', async () => {
  const service = createService()
  const opened = createChat(service)
  const { store } = opened
  await store.open()
  store.send(question)
  const limit = {
    of: 'month',
    until: new Date(Date.now() + 30 * 86_400_000).toISOString(),
  } as const
  service.last().send({ kind: 'limited', limit })
  await settled()
  expect([store.blocked, store.limit, store.isReplying]).toEqual(['limit', limit, false])
  expect([said(opened), store.draft]).toEqual([[], question])
  store.send()
  expect(service.connections).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(120_000)
  expect(store.blocked).toBe('limit')
  // The Mac slept until then.
  vi.setSystemTime(limit.until)
  await vi.advanceTimersByTimeAsync(60_000)
  expect([store.blocked, store.canSend]).toEqual([null, true])
})

test('another try over a limit leaves the reply that was stopped as it is', async () => {
  const service = createService()
  const opened = createChat(service)
  await opened.store.open()
  opened.store.send('Расскажи подробно')
  service.play('stopped', 1)
  await settled()
  const { asked } = service.last()
  const { messages, last_reply: lastReply } = recording(
    'stopped',
    asked!.id,
    asked!.message.id,
  ).chat
  service.stores({ kind: 'read', chat: { messages, lastReply } })
  const before = said(opened)
  opened.store.retry()
  const until = new Date(Date.now() + 3_600_000).toISOString()
  service.last().send({ kind: 'limited', limit: { of: 'day', until } })
  await settled()
  expect(said(opened)).toEqual(before)
  expect([opened.store.blocked, opened.store.draft]).toEqual(['limit', ''])
})

test('it thinks until the first word, though the reply has begun', async () => {
  const service = createService()
  const { store } = createChat(service)
  await store.open()
  store.send(question)
  service.play('answer', 1, 3)
  await settled()
  expect(store.activity).toBe('thinking')
  service.play('answer', 4, 4)
  await settled()
  expect(store.activity).toBe('writing')
})

test('the chat of a window that is gone listens to nothing, and the reply is not stopped', async () => {
  const service = createService()
  const { store, stop } = createChat(service)
  await store.open()
  store.send(question)
  service.play('answer', 1, 4)
  await settled()
  stop()
  await settled()
  expect([service.last().isOpen, service.stopped]).toEqual([false, []])
  service.last().send({ kind: 'lost' })
  await vi.advanceTimersByTimeAsync(60_000)
  expect(service.connections).toHaveLength(1)
})

test('a chat of a window that is gone does not go on with what it reads', async () => {
  const service = createService()
  service.stores({ kind: 'lost' })
  const { store, stop } = createChat(service, 'chat')
  const opening = store.open()
  stop()
  await opening
  await vi.advanceTimersByTimeAsync(120_000)
  expect(service.api.readChat).toHaveBeenCalledOnce()
})

test('what is observed is told of every word', async () => {
  const service = createService()
  const opened = createChat(service)
  await opened.store.open()
  opened.store.send(question)
  const told = when(() => said(opened)[0]?.[1] === whole)
  service.play('answer', 1)
  await settled()
  await told
})
