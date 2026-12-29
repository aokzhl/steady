import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import {
  Assistant,
  NotDone,
  SeenContext,
  type PastChat,
  type RememberedAssistant,
} from './assistant.ts'
import { createService, recording } from './tooling/fake-assistant.ts'

const question = recording('answer').asked
const day = '2026-12-28T10:00:00Z'
const past = (id: string): PastChat => ({ id, title: 'Чат ' + id, lastMessageAt: day })
const read = recording('answer').chat
const stored = {
  kind: 'read',
  chat: { messages: read.messages, lastReply: read.last_reply },
} as const

function createAssistant(
  service: ReturnType<typeof createService>,
  remembered: Partial<RememberedAssistant> = {},
) {
  let ids = 0
  const kept: RememberedAssistant = { chat: null, assistant: null, ...remembered }
  const store = new Assistant({
    ...{ api: service.api, remembered: { ...kept }, newId: () => `id-${++ids}` },
    remember: (change) => void Object.assign(kept, change),
    ...{ context: new SeenContext(() => null), openScreen: () => {} },
  })
  return { store, kept, stop: store.start() }
}
const because = (reason: NotDone['reason']) => expect.objectContaining({ reason })
const settled = () => vi.advanceTimersByTimeAsync(0)

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

test('nothing shows before the service has told of the beta, and nothing at all outside it', async () => {
  const service = createService()
  service.account.access = { ...service.account.access, state: 'closed' }
  const { store, kept } = createAssistant(service)
  expect(store.isThere).toBe(false)
  await settled()
  expect([store.access, store.isThere, kept.assistant]).toEqual(['closed', false, null])
})

test('without a network an account of the beta finds the Assistant as it was', async () => {
  const service = createService()
  service.account.trouble = { kind: 'lost' }
  const { store } = createAssistant(service, { assistant: 'on' })
  await settled()
  expect([store.isThere, store.asksConsent, store.problem]).toEqual([true, false, 'lost'])
  // It was put out of the beta meanwhile.
  service.account.trouble = null
  service.account.access = { ...service.account.access, state: 'closed' }
  service.goOnline(true)
  await settled()
  expect([store.isThere, store.problem]).toEqual([false, null])
})

test('nothing is sent before the consent, and after it the message that waited is', async () => {
  const service = createService()
  service.account.access = { ...service.account.access, state: 'off' }
  const { store, kept } = createAssistant(service)
  await settled()
  expect([store.isThere, store.asksConsent, kept.assistant]).toEqual([true, true, 'off'])
  await store.chat.open()
  store.chat.type(question)
  expect(store.chat.canSend).toBe(false)
  store.chat.send()
  expect(service.connections).toEqual([])
  await store.allow()
  expect([store.asksConsent, kept.assistant]).toEqual([false, 'on'])
  store.chat.send()
  expect(service.last().asked!.message!.text).toBe(question)
})

test('a text that has changed while it was read is shown anew and not consented to', async () => {
  const service = createService()
  const { consent } = service.account.access
  service.account.access = { state: 'off', consent }
  const { store } = createAssistant(service)
  await settled()
  service.account.access = { state: 'off', consent: { ...consent, version: 'v2' } }
  await expect(store.allow()).rejects.toEqual(because('conflict'))
  expect([store.asksConsent, store.consent!.version]).toEqual([true, 'v2'])
  await store.allow()
  expect(store.access).toBe('on')
})

test('a refused message comes back into the field, and the consent is asked for again', async () => {
  const service = createService()
  const { store } = createAssistant(service, { assistant: 'on' })
  await settled()
  await store.chat.open()
  store.chat.send(question)
  // Another device has turned the Assistant off.
  service.account.access = { ...service.account.access, state: 'off' }
  service.last().send({ kind: 'refused', reason: 'access' })
  await settled()
  expect([store.asksConsent, store.chat.draft, store.chat.turns]).toEqual([true, question, []])
  expect(service.connections).toHaveLength(1)
})

test('a refused result of a function is not sent over and over, and goes after the consent', async () => {
  const service = createService()
  const { store } = createAssistant(service, { assistant: 'on', chat: 'chat' })
  await settled()
  const proposal = recording('proposal').chat
  service.stores({
    kind: 'read',
    chat: { messages: proposal.messages, lastReply: proposal.last_reply },
  })
  await store.chat.open()
  await settled()
  const message = proposal.messages.at(-1)!
  const call = message.parts.flatMap((part) => ('toolCallId' in part ? [part.toolCallId] : []))[0]!
  store.chat.proposal(message.id, call)!.decline()
  await settled()
  expect(service.last().asked!.results).toHaveLength(1)
  service.account.access = { ...service.account.access, state: 'off' }
  service.last().send({ kind: 'refused', reason: 'access' })
  await settled()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(service.connections).toHaveLength(1)
  await store.allow()
  await settled()
  expect(service.connections).toHaveLength(2)
  expect(service.last().asked!.results).toHaveLength(1)
})

test('turning it off leaves an empty chat and the past ones, unless they are to be deleted', async () => {
  const service = createService()
  service.account.chats = [past('a'), past('b')]
  const { store, kept } = createAssistant(service, { assistant: 'on', chat: 'a' })
  await store.readList()
  await store.turnOff(false)
  expect(service.api.withdrawConsent).toHaveBeenLastCalledWith(false)
  expect([store.asksConsent, store.chat.id, store.pastChats!.length]).toEqual([true, null, 2])
  expect(kept).toEqual({ chat: null, assistant: 'off' })
  await store.allow()
  await store.turnOff(true)
  expect(store.pastChats).toEqual([])
})

test('what could not be turned off says so and stays on', async () => {
  const service = createService()
  const { store } = createAssistant(service, { assistant: 'on' })
  await settled()
  service.account.trouble = { kind: 'lost' }
  await expect(store.turnOff(true)).rejects.toEqual(because('lost'))
  expect(store.access).toBe('on')
})

test('without the consent a past chat is only read, and after it the same chat is open', async () => {
  const service = createService()
  service.account.access = { ...service.account.access, state: 'off' }
  service.account.chats = [past('a')]
  service.stores(stored)
  const { store } = createAssistant(service)
  await settled()
  store.showList(true)
  store.openChat('a')
  await settled()
  expect([store.asksConsent, store.isListShown, store.chat.turns.length]).toEqual([false, false, 1])
  expect(store.chat.isReady).toBe(false)
  store.askConsent()
  expect(store.asksConsent).toBe(true)
  await store.allow()
  expect([store.asksConsent, store.chat.id, store.chat.isReady]).toEqual([false, 'a', true])
})

test('a new chat and a past one take the draft along, and the next start opens the last', async () => {
  const service = createService()
  service.account.chats = [past('a')]
  service.stores(stored)
  const { store, kept } = createAssistant(service, { assistant: 'on' })
  await settled()
  await store.chat.open()
  store.chat.type('Черновик')
  store.openChat('a')
  await settled()
  expect([store.chat.turns.length, store.chat.draft, kept.chat]).toEqual([1, 'Черновик', 'a'])
  store.newChat()
  expect([store.chat.turns.length, store.chat.draft, kept.chat]).toEqual([0, 'Черновик', null])
})

test('a reply goes on without the chat it is written in, unless its message never left', async () => {
  const service = createService()
  const { store } = createAssistant(service, { assistant: 'on' })
  await settled()
  await store.chat.open()
  store.chat.send(question)
  service.play('answer', 1, 4)
  await settled()
  store.newChat()
  expect([service.stopped, store.chat.draft]).toEqual([[], ''])
  store.chat.send('Не дошло')
  store.newChat()
  expect([service.last().isOpen, store.chat.draft, store.chat.turns]).toEqual([
    false,
    'Не дошло',
    [],
  ])
})

test('a deleted chat leaves the list, and the open one its place', async () => {
  const service = createService()
  service.account.chats = [past('a'), past('b')]
  service.stores(stored)
  const { store, kept } = createAssistant(service, { assistant: 'on', chat: 'a' })
  await store.readList()
  service.account.trouble = { kind: 'lost' }
  await expect(store.deleteChat('b')).rejects.toEqual(because('lost'))
  expect(store.pastChats).toHaveLength(2)
  service.account.trouble = null
  // Another device was first with this one.
  service.account.chats = [past('a')]
  await store.deleteChat('b')
  await store.deleteChat('a')
  expect([store.pastChats, store.chat.id, kept.chat]).toEqual([[], null, null])
})

test('a message to a chat that another device has deleted waits for a new one', async () => {
  const service = createService()
  service.stores(stored)
  const { store, kept } = createAssistant(service, { assistant: 'on', chat: 'a' })
  await settled()
  await store.chat.open()
  store.chat.send('Ты здесь?')
  service.stores({ kind: 'read', chat: null })
  service.last().send({ kind: 'refused', reason: 'conflict' })
  await settled()
  expect([store.chat.turns, store.chat.draft, kept.chat]).toEqual([[], 'Ты здесь?', null])
  store.chat.send()
  expect(service.last().chat).not.toBe('a')
})

test('a past chat opened without the consent sends no result of a function, however long it is read', async () => {
  const service = createService()
  service.account.access = { ...service.account.access, state: 'off' }
  service.account.chats = [past('a')]
  const { messages, last_reply: lastReply } = recording('proposal').chat
  // Its last call is of a function that needs nobody, and nothing has carried it out yet.
  const called = JSON.parse(
    JSON.stringify(messages).replaceAll('propose_create', 'find_tasks'),
  ) as typeof messages
  service.stores({ kind: 'read', chat: { messages: called, lastReply } })
  const { store } = createAssistant(service)
  await settled()
  store.openChat('a')
  await settled()
  service.goOnline(true)
  await vi.advanceTimersByTimeAsync(60_000)
  expect(service.connections).toEqual([])
  await store.allow()
  await settled()
  expect(service.connections).toHaveLength(1)
})

test.each(['here', 'on another device'])(
  'a chat deleted %s while it is read leaves the question for the consent',
  async (where) => {
    const service = createService()
    service.account.access = { ...service.account.access, state: 'off' }
    service.account.chats = [past('a')]
    service.stores(where === 'here' ? stored : { kind: 'read', chat: null })
    const { store } = createAssistant(service)
    await settled()
    store.openChat('a')
    await settled()
    if (where === 'here') await store.deleteChat('a')
    expect([store.asksConsent, store.chat.id]).toEqual([true, null])
  },
)

test('a message that waits for a card to close is not lost with the chat', async () => {
  const service = createService()
  const { store } = createAssistant(service, { assistant: 'on', chat: 'a' })
  await settled()
  const { messages, last_reply: lastReply } = recording('proposal').chat
  service.stores({ kind: 'read', chat: { messages, lastReply } })
  await store.chat.open()
  await settled()
  const release = service.functions.holds()
  const message = messages.at(-1)!
  const call = message.parts.flatMap((part) => ('toolCallId' in part ? [part.toolCallId] : []))[0]!
  store.chat.proposal(message.id, call)!.decline()
  store.chat.type('Не потеряйся')
  store.chat.send()
  store.newChat()
  release()
  await settled()
  expect([service.connections, store.chat.draft]).toEqual([[], 'Не потеряйся'])
})

test('a message the service has taken stays in its chat alone', async () => {
  const service = createService()
  const { store } = createAssistant(service, { assistant: 'on' })
  await settled()
  await store.chat.open()
  store.chat.send(question)
  service.last().send({ kind: 'open' })
  store.newChat()
  expect(store.chat.draft).toBe('')
})
