import { readFileSync } from 'node:fs'
import { observable, when } from 'mobx'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { ProposalResult, ProposalState, ProposedTask } from '@steady/task-sync'
import {
  AssistantChat,
  SeenContext,
  type AskedReply,
  type AskedScreen,
  type AssistantApi,
  type ChatReading,
  type FunctionCall,
  type OpenedCall,
  type ReplyUpdate,
  type Seen,
  type StoredChat,
} from './assistant.ts'

type Recording = {
  asked: string
  waits_after: number
  events: unknown[]
  chat: { messages: StoredChat['messages']; last_reply: StoredChat['lastReply'] }
}

/** What the service itself has sent: its tests write these files. */
function recording(
  name: string,
  reply = '{reply}',
  message = 'message',
  answer = '{answer}',
): Recording {
  const file = new URL(`../../../contracts/assistant-streams/${name}.json`, import.meta.url)
  const text = readFileSync(file, 'utf8')
    .replaceAll('{reply}', reply)
    .replaceAll('{answer}', answer)
  return JSON.parse(text.replaceAll('"id": "message"', `"id": ${JSON.stringify(message)}`))
}

type Decision = ProposalState & { id: string }
/** What the recorded calls always have. */
type Named = Pick<ProposedTask, 'title' | 'day' | 'project'>

/** The functions of a device: it keeps what was decided, as the file of the account does, also over a restart. */
function createFunctions() {
  const decisions = new Map<string, Decision>()
  /** What the functions that read and ask give, by their names. */
  const readings = new Map<string, (call: FunctionCall) => OpenedCall>()
  const heard: string[] = []
  let isBroken = false
  let writing = Promise.resolve()
  const waiting = { result: null, version: 0, isTold: true }
  const api: Pick<AssistantApi, 'openCalls' | 'decide' | 'keepTold'> = {
    openCalls: vi.fn(async (calls: readonly FunctionCall[]) =>
      calls.map((each): OpenedCall => {
        const { call, name, input, output } = each
        const reading = readings.get(name)
        if (reading) return reading(each)
        const { tasks } = input as { tasks?: (Partial<ProposedTask> & Named)[] }
        if (name !== 'propose_create' || !tasks)
          return {
            kind: 'answered',
            result:
              output !== undefined ? null : tasks ? { call, output: 1 } : { call, error: 'no' },
          }
        const kept = decisions.get(call)
        const told = { result: (output ?? null) as ProposalResult | null, version: 0, isTold: true }
        const change = {
          ...{ kind: 'create' as const },
          tasks: tasks.map((task) => ({
            ...{ time: null, labels: [], repeat: null, subtasks: [], ...task },
          })),
        }
        return { kind: 'proposed', change, state: kept && !kept.isTold ? kept : told }
      }),
    ),
    async decide({ call }, decision) {
      await writing
      if (isBroken) throw new Error('disk')
      const { version } = decisions.get(call) ?? waiting
      const result: ProposalResult | null =
        decision.kind === 'undo'
          ? null
          : decision.kind === 'decline'
            ? { status: 'cancelled', closed_by_message: decision.byMessage }
            : {
                status: 'applied',
                tasks: decision.change.tasks.map(({ index, ...task }) => ({
                  ...{ ...task, id: 'task-' + index, subtasks: [] },
                })),
              }
      const state = { id: call, result, version: version + 1, isTold: false }
      decisions.set(call, state)
      return { state }
    },
    async keepTold({ call }, version) {
      heard.push(`${call}/${version}`)
      const kept = decisions.get(call)
      if (kept?.version === version) kept.isTold = true
    },
  }
  return {
    ...{ api, heard, decisions, readings },
    breaks: (broken: boolean) => void (isBroken = broken),
    /** Holds the decisions back until the returned function. */
    holds() {
      let release = () => {}
      writing = new Promise((resolve) => (release = resolve))
      return release
    },
  }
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
  const functions = createFunctions()
  const api: AssistantApi = {
    ...functions.api,
    readChat: vi.fn(async () => stored),
    startReply: (chat, asked, send) => connect({ chat, asked, reply: asked.id, after: 0, send }),
    followReply: (chat, reply, after, send) => connect({ chat, asked: null, reply, after, send }),
    async stopReply(_chat, reply) {
      stopped.push(reply)
      return canStop
    },
    watchTasks: () => () => {},
    watchOnline(listener) {
      tellOnline = listener
      listener(true)
      return () => {}
    },
  }
  const last = () => connections.at(-1)!
  return {
    ...{ api, connections, stopped, last, functions },
    stores: (chat: ChatReading) => void (stored = chat),
    refusesStop: (refuses: boolean) => void (canStop = !refuses),
    goOnline: (isOnline: boolean) => tellOnline(isOnline),
    /** Sends the events of a recorded reply with the numbers `from` to `to`, both included. */
    play(name: string, from: number, to = Infinity, answer?: string) {
      const connection = last()
      recording(name, connection.reply, 'message', answer).events.forEach((event, index) => {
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
  const screens: AskedScreen[] = []
  const place = observable({ seen: null as Seen | null })
  const store = new AssistantChat({
    ...{ api: service.api, chat, newId: () => `id-${++ids}` },
    context: new SeenContext(() => place.seen),
    openScreen: (screen) => void screens.push(screen),
    remember: (id) => void remembered.push(id),
  })
  const stop = store.start()
  return { store, stop, remembered, screens, place }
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
  expect(asked!.message!.text).toBe(question)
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
  const kept = recording('answer', asked!.id, asked!.message!.id).chat.messages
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
  expect(service.last().asked!.message!.text).toBe(question)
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
  const message = service.last().asked!.message!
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
    asked!.message!.id,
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

const phrase = recording('proposal').asked
const intro = 'Получилось три задачи. Проверьте дни перед добавлением.'

/** A chat with the card of the recorded Proposal, which waits for the person. */
async function withCard(service = createService()) {
  const opened = createChat(service)
  const { store } = opened
  await store.open()
  store.send(phrase)
  const answer = service.last().reply
  service.play('proposal', 1)
  await settled()
  const card = store.proposal(answer, 'call-1')!
  return { ...opened, service, answer, card }
}
/** The chat as the service has it once the model has proposed, or after more. */
const chatWithCard = (
  reply: Partial<StoredChat['lastReply']> = {},
  output?: unknown,
): StoredChat => {
  const { messages } = recording('proposal', 'answer').chat
  const [asked, said] = messages as [Message, Message]
  const parts = said.parts.map((part) =>
    output !== undefined && 'toolCallId' in part
      ? { ...part, state: 'output-available', output }
      : part,
  )
  return {
    messages: [asked, { ...said, parts } as Message],
    lastReply: { id: 'answer', status: 'completed', ...reply },
  }
}
type Message = StoredChat['messages'][number]
const partsOf = (store: AssistantChat) => store.turns.at(-1)!.answer!.parts.map(({ type }) => type)

test('a proposal waits as a card, and the reply goes on once the person has decided', async () => {
  const { service, store, answer, card } = await withCard()
  expect(card.items.map(({ title }) => title)).toEqual([
    ...['Сходить к врачу', 'Собрать документы', 'Зал'],
  ])
  expect([card.status, card.canApply, store.isReplying]).toEqual(['pending', true, false])
  expect(service.connections).toHaveLength(1)

  const [doctor, documents] = card.items
  doctor!.change({ title: 'Терапевт', day: null, project: null })
  documents!.change({ isChosen: false })
  expect(card.chosen).toHaveLength(2)
  card.apply()
  // A second press.
  card.apply()
  await settled()
  expect(card.status).toBe('applied')
  const { asked } = service.last()
  expect(asked!.message).toBeUndefined()
  // The model gets what is there now, with the corrections; without a day there is no time.
  expect(asked!.results).toMatchObject([
    {
      call: 'call-1',
      output: {
        status: 'applied',
        tasks: [{ id: 'task-0', title: 'Терапевт', day: null, time: null }, { id: 'task-2' }],
      },
    },
  ])
  expect(service.connections).toHaveLength(2)
  expect(service.functions.heard).toEqual([])
  service.play('decided', 1, 4, answer)
  await settled()
  expect(service.functions.heard).toEqual(['call-1/1'])
  service.play('decided', 5, Infinity, answer)
  await settled()
  // It goes on in the same message, after the card.
  expect(said({ store })).toEqual([[phrase, intro + 'Хорошо, учёл.', null]])
  expect(partsOf(store).filter((type) => type !== 'step-start')).toEqual([
    ...['text', 'tool-propose_create', 'text'],
  ])
  expect([store.turns[0]!.isApplied, store.isReady]).toEqual([true, true])
  expect(service.connections).toHaveLength(2)
})

test('nothing chosen, or chosen without a title, cannot be applied', async () => {
  const { card } = await withCard()
  const [doctor, ...others] = card.items
  for (const other of others) other.change({ isChosen: false })
  expect(card.canApply).toBe(true)
  doctor!.change({ title: ' ' })
  expect(card.canApply).toBe(false)
  card.apply()
  await settled()
  expect(card.status).toBe('pending')
})

test('the next message closes an open card and tells the model so', async () => {
  const { service, store, card } = await withCard()
  store.send('Запиши созвон с Аней')
  expect(store.canSend).toBe(false)
  await settled()
  expect([card.status, card.isClosedByMessage]).toEqual(['cancelled', true])
  expect(service.connections).toHaveLength(2)
  expect(service.last().asked).toMatchObject({
    message: { text: 'Запиши созвон с Аней' },
    results: [{ call: 'call-1', output: { status: 'cancelled', closed_by_message: true } }],
  })
  service.play('answer', 1)
  await settled()
  expect(service.functions.heard).toEqual(['call-1/1'])
  store.send('Ещё')
  expect(service.last().asked!.results).toBeUndefined()
})

test('a decision made without a network is told once it is back', async () => {
  const { service, card } = await withCard()
  service.goOnline(false)
  card.decline()
  await settled()
  await vi.advanceTimersByTimeAsync(60_000)
  expect([card.status, service.connections.length]).toEqual(['cancelled', 1])
  service.goOnline(true)
  await settled()
  expect(service.last().asked!.results).toEqual([
    { call: 'call-1', output: { status: 'cancelled', closed_by_message: false } },
  ])
})

test('a decision the service has not heard of is told after a restart, also with the next message', async () => {
  const { service, card, stop } = await withCard()
  service.goOnline(false)
  card.apply()
  await settled()
  stop()
  service.stores({ kind: 'read', chat: chatWithCard() })
  const next = createChat(service, 'chat')
  await next.store.open()
  await settled()
  expect(next.store.proposal('answer', 'call-1')!.status).toBe('applied')
  expect(service.last().asked!.results).toMatchObject([
    { call: 'call-1', output: { status: 'applied', tasks: [{}, {}, {}] } },
  ])
  // It has got there, and the answer was lost: it is the same request, not another one.
  const first = service.last().asked
  service.last().send({ kind: 'lost' })
  await vi.advanceTimersByTimeAsync(5_000)
  expect(service.last().asked).toEqual(first)
})

test('a card nobody has decided about waits after a restart too', async () => {
  const service = createService()
  service.stores({ kind: 'read', chat: chatWithCard() })
  const { store } = createChat(service, 'chat')
  await store.open()
  await settled()
  const card = store.proposal('answer', 'call-1')!
  expect([card.status, card.items.length, service.connections.length]).toEqual(['pending', 3, 0])
})

test('«Отменить» makes the card wait again, and the model hears of it with the next message', async () => {
  const { service, store, answer, card } = await withCard()
  card.apply()
  await settled()
  service.play('decided', 1, Infinity, answer)
  await settled()
  card.undo()
  await settled()
  expect([card.status, card.canApply, store.turns[0]!.isApplied]).toEqual(['pending', true, false])
  expect(service.connections).toHaveLength(2)
  store.send('Что дальше?')
  await settled()
  expect(service.last().asked!.results).toEqual([
    { call: 'call-1', output: { status: 'cancelled', closed_by_message: true } },
  ])
})

test('the next start goes on with a reply after results and keeps what was before them', async () => {
  const service = createService()
  const cancelled = { status: 'cancelled', closed_by_message: false }
  service.stores({
    kind: 'read',
    chat: chatWithCard({ id: 'second', status: 'running' }, cancelled),
  })
  const opened = createChat(service, 'chat')
  await opened.store.open()
  await settled()
  expect(service.last()).toMatchObject({ asked: null, reply: 'second', after: 0 })
  service.play('decided', 1, Infinity, 'answer')
  await settled()
  expect(said(opened)).toEqual([[phrase, intro + 'Хорошо, учёл.', null]])
  expect(opened.store.proposal('answer', 'call-1')!.status).toBe('cancelled')
  // Main takes a call with these fields alone.
  const [[given]] = vi.mocked(service.api.openCalls).mock.lastCall!
  expect(given).toEqual({
    ...{ message: 'answer', call: 'call-1', name: 'propose_create', output: cancelled },
    input: { tasks: expect.any(Array) },
  })
  expect(service.connections).toHaveLength(1)
})

test('a reply after results that broke off is tried again with the same results', async () => {
  const { service, store, answer, card } = await withCard()
  card.apply()
  await settled()
  const first = service.last().asked!
  breaksOff(service, answer)
  await settled()
  expect(store.turns.at(-1)).toMatchObject({ ending: 'interrupted', isApplied: true })
  store.retry()
  const second = service.last().asked!
  expect(second.results).toEqual(first.results)
  expect(second.id).not.toBe(first.id)
  expect(said({ store })).toEqual([[phrase, intro, null]])
  service.play('decided', 1, Infinity, answer)
  await settled()
  expect(said({ store })).toEqual([[phrase, intro + 'Хорошо, учёл.', null]])
})

/** The reply to a decision ends in its middle. */
function breaksOff(service: ReturnType<typeof createService>, answer: string) {
  service.play('decided', 1, 4, answer)
  const error = '{"type":"error","errorText":"interrupted"}'
  service.last().send({ kind: 'event', number: 5, data: error })
  service.last().send({ kind: 'event', number: 6, data: '[DONE]' })
}

/** The chat with the open card as the service has it, under the ids of this one. */
function chatOf(service: ReturnType<typeof createService>, answer: string): StoredChat {
  const { messages, last_reply: lastReply } = recording(
    ...(['proposal', answer, service.last().asked!.message!.id] as const),
  ).chat
  return { messages, lastReply }
}

/** A reply that ends on the given calls. */
async function answersWithCalls(service: ReturnType<typeof createService>, ...inputs: unknown[]) {
  const chunks = [
    { type: 'start', messageId: service.last().reply },
    { type: 'start-step' },
    ...inputs.map((input, index) => ({
      ...{ type: 'tool-input-available', toolCallId: 'call-' + (index + 1) },
      ...{ toolName: 'find_tasks', input },
    })),
    { type: 'finish-step' },
    { type: 'finish' },
  ]
  for (const [index, chunk] of chunks.entries())
    service.last().send({ kind: 'event', number: index + 1, data: JSON.stringify(chunk) })
  service.last().send({ kind: 'event', number: chunks.length + 1, data: '[DONE]' })
  await settled()
}

test('functions that run at once give their results together, errors too', async () => {
  const service = createService()
  const { store } = createChat(service)
  await store.open()
  store.send('Что завтра?')
  await answersWithCalls(service, { tasks: [] }, {})
  expect(service.last().asked).toMatchObject({
    results: [
      { call: 'call-1', output: 1 },
      { call: 'call-2', error: 'no' },
    ],
  })
  expect(service.api.openCalls).toHaveBeenCalledOnce()
  expect(store.proposal(store.turns[0]!.answer!.id, 'call-1')).toBeNull()
})

test('results that another device has given already make place for the chat as it is', async () => {
  const { service, store, card } = await withCard()
  card.decline()
  await settled()
  const cancelled = { status: 'cancelled', closed_by_message: true }
  service.stores({ kind: 'read', chat: chatWithCard({}, cancelled) })
  service.last().send({ kind: 'refused', reason: 'conflict' })
  await settled()
  expect(said({ store })).toEqual([[phrase, intro, null]])
  expect([store.draft, store.isReplying]).toEqual(['', false])
  expect(service.connections).toHaveLength(2)
})

test('a closed session keeps the messages when only results were to be sent', async () => {
  const { service, store, card } = await withCard()
  card.apply()
  await settled()
  service.last().send({ kind: 'refused', reason: 'signIn' })
  await settled()
  expect([store.blocked, store.draft]).toEqual(['signIn', ''])
  expect(said({ store })).toEqual([[phrase, intro, null]])
  expect(card.status).toBe('applied')
})

test('a decision that cannot be kept changes nothing and says so', async () => {
  const { service, card } = await withCard()
  service.functions.breaks(true)
  card.apply()
  await settled()
  expect([card.status, card.problem]).toEqual([
    ...['pending', 'Не удалось сохранить. Попробуйте ещё раз.'],
  ])
  expect(service.connections).toHaveLength(1)
  service.functions.breaks(false)
  card.apply()
  await settled()
  expect([card.status, card.problem]).toEqual(['applied', null])
})

test('nobody waits for a call of a stopped reply', async () => {
  const service = createService()
  const { store } = createChat(service)
  await store.open()
  store.send(phrase)
  const answer = service.last().reply
  const { events } = recording('proposal', answer)
  service.play('proposal', 1, events.length - 3)
  service.last().send({ kind: 'event', number: events.length, data: '{"type":"abort"}' })
  service.last().send({ kind: 'event', number: events.length + 1, data: '[DONE]' })
  await settled()
  expect(store.turns.at(-1)!.ending).toBe('stopped')
  expect(store.proposal(answer, 'call-1')).toBeNull()
  expect(service.connections).toHaveLength(1)
})

test('«Отменить» before another try is not told as applied, and stays to be told', async () => {
  const { service, store, answer, card, stop } = await withCard()
  card.apply()
  await settled()
  breaksOff(service, answer)
  await settled()
  card.undo()
  await settled()
  store.retry()
  const cancelled = { call: 'call-1', output: { status: 'cancelled', closed_by_message: false } }
  expect(service.last().asked!.results).toEqual([cancelled])
  service.play('decided', 1, Infinity, answer)
  await settled()
  expect(service.functions.heard).toEqual(['call-1/1'])
  expect(card.status).toBe('pending')
  stop()
})

test('a message waits for the decision that is being kept', async () => {
  const { service, store, card } = await withCard()
  const release = service.functions.holds()
  card.apply()
  store.send('И ещё одно')
  await settled()
  expect(service.connections).toHaveLength(1)
  release()
  await settled()
  expect(card.status).toBe('applied')
  expect(service.last().asked).toMatchObject({
    message: { text: 'И ещё одно' },
    results: [{ output: { status: 'applied' } }],
  })
})

/** The service refuses the last request: something is used up until an hour later. */
function refusesByLimit(service: ReturnType<typeof createService>, of: 'day' | 'month' = 'month') {
  const until = new Date(Date.now() + 3_600_000).toISOString()
  service.last().send({ kind: 'limited', limit: { of, until } })
}

test('a decision is no message: it is told also after the messages of the day', async () => {
  const { service, store, answer } = await withCard()
  service.stores({ kind: 'read', chat: chatOf(service, answer) })
  store.send('И ещё одно')
  await settled()
  refusesByLimit(service, 'day')
  await settled()
  store.proposal(answer, 'call-1')!.decline()
  await settled()
  expect(service.last().asked).toMatchObject({ results: [{ output: { status: 'cancelled' } }] })
  service.play('decided', 1, Infinity, answer)
  await settled()
  expect([store.blocked, store.canSend, store.draft]).toEqual(['limit', false, 'И ещё одно'])
})

test('a decision over a limit stays with its card and is told once the Assistant answers again', async () => {
  const { service, store, card, answer } = await withCard()
  service.stores({ kind: 'read', chat: chatOf(service, answer) })
  card.items[2]!.change({ isChosen: false })
  card.apply()
  await settled()
  const refused = service.last().asked!
  refusesByLimit(service)
  await settled()
  const shown = () => store.proposal(answer, 'call-1')!
  expect([shown().status, shown().created.length, store.blocked]).toEqual(['applied', 2, 'limit'])
  expect(said({ store })).toEqual([[phrase, intro, null]])
  // It does not ask again until then.
  await vi.advanceTimersByTimeAsync(3_000_000)
  expect(service.connections).toHaveLength(2)
  expect(service.functions.heard).toEqual([])
  await vi.advanceTimersByTimeAsync(700_000)
  expect(store.blocked).toBeNull()
  expect(service.connections).toHaveLength(3)
  expect(service.last().asked!.results).toEqual(refused.results)
  service.play('decided', 1, Infinity, answer)
  await settled()
  expect(service.functions.heard).toEqual(['call-1/1'])
  expect(said({ store })).toEqual([[phrase, intro + 'Хорошо, учёл.', null]])
})

test('a message over a limit leaves the card open, with what was corrected in it', async () => {
  const { service, store, card, answer } = await withCard()
  service.stores({ kind: 'read', chat: chatOf(service, answer) })
  card.items[0]!.change({ title: 'Терапевт' })
  store.send('И ещё одно')
  await settled()
  expect(card.isClosedByMessage).toBe(true)
  refusesByLimit(service)
  await settled()
  const shown = store.proposal(answer, 'call-1')!
  expect([shown.status, shown.items[0]!.title, shown.canApply]).toEqual([
    ...['pending', 'Терапевт', true],
  ])
  expect([store.draft, service.functions.decisions.size]).toEqual(['И ещё одно', 0])
  // It can be decided about without the Assistant.
  shown.apply()
  await settled()
  expect([shown.status, service.connections.length]).toEqual(['applied', 2])
})

/** The functions that read, as a client carries them out. */
function readsTasks({ functions }: ReturnType<typeof createService>) {
  const { readings } = functions
  const note = { task: 'task', title: 'Конспект' }
  const answered =
    (output: unknown, more = {}) =>
    (call: FunctionCall) => ({
      ...{ kind: 'answered' as const, ...more },
      result: call.output === undefined ? { call: call.call, output } : null,
    })
  readings.set('find_tasks', answered({ tasks: [], total: 0, all_shown: true }, { note }))
  readings.set('get_report', answered({ seconds: 0 }))
  const shows = { kind: 'tasks', title: 'Не закрыто', tasks: ['task'] }
  readings.set('show_tasks', answered({ status: 'shown' }, { shows, isLast: true }))
  const opens = { kind: 'module', module: 'report' }
  readings.set('open_screen', answered({ status: 'opened' }, { opens, isLast: true }))
  readings.set('ask_choice', () => ({
    ...{ kind: 'asked', question: 'На какой день?', options: ['Сегодня', 'Завтра'] },
  }))
}

test('what a question needs is read at once, and the card ends the answer', async () => {
  const service = createService()
  readsTasks(service)
  const { store } = createChat(service)
  await store.open()
  store.send(question)
  service.play('search', 1, 3)
  await settled()
  // It says what it does while it has no words yet.
  expect(store.calling).toEqual({ name: 'find_tasks', input: undefined })
  service.play('search', 4)
  await settled()
  const { answer } = store.turns[0]!
  expect(service.last().asked).toMatchObject({
    results: [{ call: 'call-1', output: { tasks: [] } }],
  })
  expect([store.activity, store.calling]).toEqual([
    ...['thinking', { name: 'find_tasks', input: { where: 'overdue' } }],
  ])
  service.play('found', 1, 5, answer!.id)
  await settled()
  expect([store.activity, store.calling]).toEqual(['writing', null])
  service.play('found', 6, Infinity, answer!.id)
  await settled()
  const [turn] = store.turns
  expect(store.shown(turn!.answer!.id, 'call-2')).toMatchObject({ title: 'Не закрыто' })
  expect(turn!.readNotes).toEqual([{ task: 'task', title: 'Конспект' }])
  // Nothing more is asked of the model: it hears of the card with the next message.
  expect([service.connections.length, store.isReplying, store.isReady]).toEqual([2, false, true])
  store.send('Спасибо')
  expect(service.last().asked).toMatchObject({
    message: { text: 'Спасибо' },
    results: [{ call: 'call-2', output: { status: 'shown' } }],
  })
})

test('a card without a word before it goes on, and so does one that failed', async () => {
  const service = createService()
  readsTasks(service)
  const { store } = createChat(service)
  await store.open()
  const play = async (events: unknown[]) => {
    events.forEach((event, index) =>
      service.last().send({ kind: 'event', number: index + 1, data: JSON.stringify(event) }),
    )
    service.last().send({ kind: 'event', number: events.length + 1, data: '[DONE]' })
    await settled()
  }
  const begun = [{ type: 'start', messageId: 'answer' }, { type: 'start-step' }]
  const words = [
    { type: 'text-start', id: 'text' },
    { type: 'text-delta', id: 'text', delta: 'Вот они:' },
    { type: 'text-end', id: 'text' },
  ]
  const card = (call: string) => [
    { type: 'tool-input-available', toolCallId: call, toolName: 'show_tasks', input: {} },
    { type: 'finish-step' },
    { type: 'finish' },
  ]
  store.send('Покажи')
  await play([...begun, ...card('call-1')])
  expect(service.connections).toHaveLength(2)
  service.functions.readings.set('show_tasks', ({ call }) => ({
    ...{ kind: 'answered', result: { call, error: 'Задачи нет.' } },
  }))
  await play([...begun, ...words, ...card('call-2')])
  expect(service.connections).toHaveLength(3)
  expect(service.last().asked!.results).toEqual([{ call: 'call-2', error: 'Задачи нет.' }])
})

test('a question with choices waits for the next message, whatever it is', async () => {
  const service = createService()
  readsTasks(service)
  const { store } = createChat(service)
  await store.open()
  store.send('Запиши созвон с Аней')
  service.play('choice', 1)
  await settled()
  const { answer } = store.turns[0]!
  expect(store.shown(answer!.id, 'call-1')).toMatchObject({ options: ['Сегодня', 'Завтра'] })
  expect([service.connections.length, store.isReady, store.activity]).toEqual([1, true, null])
  store.send('Завтра')
  // The service knows that the message is the answer.
  expect(service.last().asked).toEqual({
    ...{ id: expect.any(String), message: { id: expect.any(String), text: 'Завтра' } },
  })
})

test('a screen opens once, as it is asked for, and not after a restart', async () => {
  const service = createService()
  readsTasks(service)
  const { store, screens } = createChat(service)
  await store.open()
  store.send('Открой отчёт')
  service.play('screen', 1)
  await settled()
  expect(screens).toEqual([{ kind: 'module', module: 'report' }])
  expect(service.connections).toHaveLength(1)

  const kept = recording('screen', 'reply', 'message', 'reply').chat
  const chat = { messages: kept.messages, lastReply: kept.last_reply }
  service.stores({ kind: 'read', chat })
  const next = createChat(service, 'chat')
  await next.store.open()
  await settled()
  expect(next.screens).toEqual([])
  expect(service.connections).toHaveLength(1)
})

test('what is open goes with a message until the person hides it, and shows again with the next one', async () => {
  const service = createService()
  readsTasks(service)
  const { store, place } = createChat(service)
  await store.open()
  const layout: Seen = { kind: 'task', id: 'layout', name: 'Макет' }
  place.seen = layout
  expect(store.context.shown).toEqual(layout)
  store.send(question)
  expect(service.last().asked!.seen).toEqual(layout)
  // The reply goes on with what the message was sent from.
  place.seen = { kind: 'list', id: 'today', name: 'Сегодня' }
  service.play('search', 1)
  await settled()
  expect(service.last().asked!.seen).toEqual(layout)
  service.play('found', 1, Infinity, store.turns[0]!.answer!.id)
  await settled()

  store.context.hide()
  expect(store.context.shown).toBeNull()
  store.send('А здесь?')
  expect(service.last().asked).not.toHaveProperty('seen')
  place.seen = layout
  expect(store.context.shown).toEqual(layout)
  // The one that was hidden stays so.
  place.seen = { kind: 'list', id: 'today', name: 'Сегодня · важное' }
  expect(store.context.shown).toBeNull()
})
