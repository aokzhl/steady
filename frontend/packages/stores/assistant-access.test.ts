import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { Assistant, type PastChat, type RememberedAssistant } from './assistant.ts'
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
  })
  return { store, kept, stop: store.start() }
}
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
  expect(await store.allow()).toBeNull()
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
  expect(await store.allow()).toBe('conflict')
  expect([store.asksConsent, store.consent!.version]).toEqual([true, 'v2'])
  expect(await store.allow()).toBeNull()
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
  expect(await store.turnOff(false)).toBeNull()
  expect(service.api.withdrawConsent).toHaveBeenLastCalledWith(false)
  expect([store.asksConsent, store.chat.id, store.pastChats!.length]).toEqual([true, null, 2])
  expect(kept).toEqual({ chat: null, assistant: 'off' })
  await store.allow()
  expect(await store.turnOff(true)).toBeNull()
  expect(store.pastChats).toEqual([])
})

test('what could not be turned off says so and stays on', async () => {
  const service = createService()
  const { store } = createAssistant(service, { assistant: 'on' })
  await settled()
  service.account.trouble = { kind: 'lost' }
  expect(await store.turnOff(true)).toBe('lost')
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
  expect(await store.deleteChat('b')).toBe('lost')
  expect(store.pastChats).toHaveLength(2)
  service.account.trouble = null
  // Another device was first with this one.
  service.account.chats = [past('a')]
  expect(await store.deleteChat('b')).toBeNull()
  expect(await store.deleteChat('a')).toBeNull()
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
