import { act, screen, within } from '@testing-library/react-native'
import { router } from 'expo-router'
import {
  a,
  ask,
  b,
  chatIsOpen,
  field,
  goTo,
  leavePhone,
  message,
  newPhone,
  openChat,
  play,
  settled,
  signIn,
  tap,
  type,
} from './assistant-app'
import { recording, serviceOf } from './fake-assistant'
import { goBack } from './fake-phone'
import type { fakeSpace } from './fake-task-space'
import { press, startApp, underSheets } from './task-page'

// The past chats and «Ассистент» of the settings, by the stores and the phone's own connection: the network of the
// service and the functions of the model are played by the test.

// Expo's Jest preset loads CommonJS. Exercise the same MobX store through its Node entry.
jest.mock('mobx', () => jest.requireActual('mobx/dist/index.js'))
jest.mock('mobx-react-lite', () => jest.requireActual('mobx-react-lite/dist/index.js'))
jest.mock('expo-router', () => ({ router: { push: jest.fn() }, usePathname: () => '/' }))
jest.mock('expo-secure-store', () => ({
  getItemAsync: async () => null,
  setItemAsync: async () => {},
  deleteItemAsync: async () => {},
}))
jest.mock('@powersync/react-native', () => ({
  PowerSyncDatabase: jest.fn((options: unknown) => ({ options })),
}))
jest.mock('@steady/task-sync', () => {
  const open =
    (state: 'local' | 'confirmed') =>
    ({ database }: { database: unknown }) =>
      jest
        .requireActual<{ fakeSpace: typeof fakeSpace }>('./fake-task-space')
        .fakeSpace(database, { state })
  return { openAccountTasks: open('confirmed'), openGuestTasks: open('local') }
})
jest.mock('@steady/assistant-client', () => ({
  ...jest.requireActual<object>('./fake-assistant'),
  references: { parse: (given: unknown) => given },
}))

const question = recording('answer').asked
const ofMac = { id: 'mac', title: question, lastMessageAt: '2026-12-21T09:00:00' }
const older = {
  id: 'older',
  title: 'Что купить к празднику?',
  lastMessageAt: '2026-11-17T09:00:00',
}

beforeEach(async () => {
  await newPhone()
  jest.mocked(router.push).mockClear()
})
afterEach(leavePhone)

/** The account has these chats, and `name` is what each of them holds. */
function hasChats(name = 'answer', chats = [ofMac, older]) {
  const service = serviceOf(a.id)
  const { messages, last_reply: lastReply } = recording(name).chat
  service.account.chats = chats
  service.stores({ kind: 'read', chat: { messages, lastReply } })
  return service
}
function consentIs(state: 'on' | 'off' | 'closed') {
  const { account } = serviceOf(a.id)
  account.access = { ...account.access, state }
}
const rows = (of: object = {}) =>
  screen.queryAllByTestId('past-chat', of).map((row) => row.props.accessibilityLabel as string)
const back = () => act(async () => void goBack())
const list = () => screen.queryByTestId('past-chats')
async function openList() {
  await tap('past-chats-button')
  await settled()
}
async function openPast(title: string) {
  await press(new RegExp('^' + title.replace('?', '\\?') + ','))
  await settled()
}
async function openSettings() {
  await tap('nav-more')
  await tap('nav-settings')
  await settled()
}
const section = () => within(screen.getByTestId('settings-assistant'))
const dialog = () => within(screen.getByTestId('ask-dialog'))

test('a chat of the Mac opens and goes on', async () => {
  const service = hasChats()
  await openChat()
  await type('Черновик')
  await openList()
  expect(rows()).toEqual([`${question}, Вчера`, 'Что купить к празднику?, 17 нояб.'])
  await openPast(question)
  expect(list()).toBeNull()
  expect(screen.getByText('Разобрать ответы анкеты')).toBeOnTheScreen()
  // What was typed goes with the user.
  expect(message()).toBe('Черновик')
  await ask('А завтра?')
  expect(service.last()).toMatchObject({ chat: 'mac', asked: { message: { text: 'А завтра?' } } })
  await openList()
  expect(rows()[0]).toBe(`${question}, Открыт сейчас`)
})

test('what the Mac adds to the open chat comes as the app comes back', async () => {
  const service = hasChats()
  await openChat()
  await openList()
  await openPast(question)
  const { chat } = recording('answer', 'reply-of-mac', 'message-of-mac', 'answer-of-mac')
  const before = recording('answer').chat
  const added = chat.messages.map((message) =>
    message.role === 'user'
      ? { ...message, parts: [{ type: 'text' as const, text: 'С Mac' }] }
      : message,
  )
  await act(async () => goTo('background'))
  service.stores({
    kind: 'read',
    chat: { messages: [...before.messages, ...added], lastReply: chat.last_reply },
  })
  await act(async () => goTo('active'))
  await settled()
  expect(screen.getByText('С Mac')).toBeOnTheScreen()
  // Deleted there, it is gone here too.
  await act(async () => goTo('background'))
  service.stores({ kind: 'read', chat: null })
  await act(async () => goTo('active'))
  await settled()
  expect(screen.getByRole('header', { name: 'Чем помочь?' })).toBeOnTheScreen()
})

test('the system back leads from the list to the chat, and only then out of it', async () => {
  hasChats()
  await openChat()
  await openList()
  await back()
  expect([list(), chatIsOpen()]).toEqual([null, true])
  expect(field()).toBeOnTheScreen()
  // The clock and «‹» do the same.
  await openList()
  expect(screen.getByTestId('past-chats-button')).toBeSelected()
  await tap('past-chats-button')
  expect(list()).toBeNull()
  await openList()
  await tap('back-to-chat')
  expect(list()).toBeNull()
  await openList()
  await tap('close-assistant')
  expect(chatIsOpen()).toBe(false)
  // It opens at the chat again.
  await tap('nav-assistant')
  expect([list(), chatIsOpen()]).toEqual([null, true])
  await back()
  expect(chatIsOpen()).toBe(false)
})

test('a chat is deleted once the user agrees, and stays when the service did not do it', async () => {
  const service = hasChats()
  await openChat()
  await openList()
  await openPast(question)
  await openList()
  await press(`Удалить чат «${question}»`)
  expect(dialog().getByText(new RegExp('^«Что я не успел.*исчезнет на всех'))).toBeOnTheScreen()
  await tap('ask-cancel')
  expect(service.api.deleteChat).not.toHaveBeenCalled()
  await press(`Удалить чат «${question}»`)
  await back()
  expect([screen.queryByTestId('ask-dialog'), list() !== null]).toEqual([null, true])

  await press(`Удалить чат «${question}»`)
  service.account.trouble = { kind: 'lost' }
  await tap('ask-confirm')
  await settled()
  expect(dialog().getByText(/^Не удалось удалить чат\. Нет связи/)).toBeOnTheScreen()
  expect(rows(underSheets)).toHaveLength(2)
  service.account.trouble = null
  await tap('ask-confirm')
  await settled()
  expect(screen.queryByTestId('ask-dialog')).toBeNull()
  expect(service.account.chats).toEqual([older])
  expect(rows()).toEqual(['Что купить к празднику?, 17 нояб.'])
  // It was the open one: an empty chat is there in its place.
  service.stores({ kind: 'read', chat: null })
  await back()
  expect(screen.getByRole('header', { name: 'Чем помочь?' })).toBeOnTheScreen()
})

test('the list tells that it is empty or was not read, and is read anew as the app comes back', async () => {
  const service = hasChats('answer', [])
  await openChat()
  await openList()
  expect(screen.getByText('Прошлых чатов нет')).toBeOnTheScreen()
  // A chat of the Mac has come meanwhile.
  service.account.chats = [ofMac]
  await act(async () => goTo('background'))
  await act(async () => goTo('active'))
  await settled()
  expect(rows()).toHaveLength(1)
  service.account.trouble = { kind: 'lost' }
  await back()
  await openList()
  expect(screen.getByText(/^Не удалось обновить список\. Нет связи/)).toBeOnTheScreen()
  expect(rows()).toHaveLength(1)
})

test('without the consent a chat is read, and nothing of it is sent or applied', async () => {
  const service = hasChats('proposal')
  consentIs('off')
  await openChat()
  expect(screen.getByTestId('assistant-consent')).toBeOnTheScreen()
  await openList()
  await openPast(question)
  expect(screen.getByTestId('proposal')).toBeOnTheScreen()
  expect(screen.getByText('Ничего не изменилось')).toBeOnTheScreen()
  expect(
    screen.getByText('Ассистент отключён. Чтобы писать, нужно ваше согласие.'),
  ).toBeOnTheScreen()
  for (const id of ['assistant-message', 'send-message', 'apply-proposal', 'decline-proposal'])
    expect(screen.queryByTestId(id)).toBeNull()
  expect([service.connections, service.functions.decided]).toEqual([[], []])
  // «Включить…» asks first, and the chat that was read goes on.
  await tap('turn-on-to-write')
  expect(screen.getByTestId('assistant-consent')).toBeOnTheScreen()
  expect(service.api.giveConsent).not.toHaveBeenCalled()
  await tap('allow-assistant')
  await settled()
  expect(screen.getByTestId('apply-proposal')).toBeOnTheScreen()
  expect(field()).toBeOnTheScreen()
})

test('a chat that cannot be read without the consent tells why', async () => {
  const service = hasChats()
  consentIs('off')
  await openChat()
  await openList()
  service.stores({ kind: 'lost' })
  await openPast(question)
  expect(screen.getByText('Чат откроется, когда появится связь с Ассистентом.')).toBeOnTheScreen()
})

test('the settings turn the Assistant off, and keep the chats unless the box is ticked', async () => {
  const service = hasChats()
  service.account.access.consent.summary = 'Кому отправляются данные'
  await openChat()
  await ask(question)
  await play('answer', 1, 5)
  await tap('close-assistant')
  await openSettings()
  expect(section().getByText('Включён')).toBeOnTheScreen()
  expect(section().getByText('Кому отправляются данные')).toBeOnTheScreen()
  await tap('turn-assistant-off')
  expect(dialog().getByText('2 чата останутся в аккаунте')).toBeOnTheScreen()
  expect(screen.getByRole('checkbox', { name: /^Удалить историю чатов/ })).not.toBeChecked()
  service.account.trouble = { kind: 'lost' }
  await press('Отключить')
  await settled()
  expect(dialog().getByText(/^Не удалось отключить\. Нет связи/)).toBeOnTheScreen()
  service.account.trouble = null
  await press('Отключить')
  await settled()
  expect(service.api.withdrawConsent).toHaveBeenLastCalledWith(false)
  expect(screen.queryByTestId('ask-dialog')).toBeNull()
  expect(section().getByText('Отключён')).toBeOnTheScreen()
  expect(section().getByText('Ваши данные никуда не отправляются')).toBeOnTheScreen()
  // The reply that was written is not followed any more.
  expect(service.last().isOpen).toBe(false)
  expect(service.account.chats).toHaveLength(2)

  await tap('turn-assistant-on')
  await settled()
  expect(screen.getByTestId('assistant-consent')).toBeOnTheScreen()
  await tap('allow-assistant')
  await settled()
  // The way back leads to the settings.
  await back()
  expect(section().getByText('Включён')).toBeOnTheScreen()
  await tap('turn-assistant-off')
  await tap('delete-chats')
  expect(dialog().getByText('2 чата исчезнут, вернуть их нельзя')).toBeOnTheScreen()
  await press('Отключить и удалить')
  await settled()
  expect(service.api.withdrawConsent).toHaveBeenLastCalledWith(true)
  expect(service.account.chats).toEqual([])
})

test('the settings count the chats begun over them', async () => {
  const service = hasChats('answer', [])
  await openChat()
  await tap('close-assistant')
  await openSettings()
  await tap('turn-assistant-off')
  // There is nothing to delete.
  expect(screen.queryByTestId('delete-chats')).toBeNull()
  await tap('ask-cancel')
  await tap('nav-assistant')
  service.account.chats = [ofMac]
  await back()
  await settled()
  await tap('turn-assistant-off')
  expect(dialog().getByText('1 чат останется в аккаунте')).toBeOnTheScreen()
  // The Mac begins another while the app is away.
  service.account.chats = [ofMac, older]
  await act(async () => goTo('background'))
  await act(async () => goTo('active'))
  await settled()
  expect(dialog().getByText('2 чата останутся в аккаунте')).toBeOnTheScreen()
})

test('turned off on another device it is off here too, without a restart', async () => {
  const service = hasChats()
  await openChat()
  await type('Не отправляй')
  consentIs('off')
  // In an open chat, as the app comes back.
  await act(async () => goTo('background'))
  await act(async () => goTo('active'))
  await settled()
  expect(screen.getByTestId('assistant-consent')).toBeOnTheScreen()
  expect(screen.queryByTestId('send-message')).toBeNull()
  // And in the settings, as they open.
  await tap('close-assistant')
  consentIs('on')
  await openSettings()
  expect(section().getByText('Включён')).toBeOnTheScreen()
  expect(service.connections).toEqual([])
})

test('a guest and an account outside the beta see why there is no Assistant', async () => {
  await startApp()
  await openSettings()
  expect(section().getByText('Доступно после входа в аккаунт')).toBeOnTheScreen()
  expect(section().queryByRole('button')).toBeNull()
  serviceOf(b.id).account.access.state = 'closed'
  await signIn(b)
  await settled()
  if (!screen.queryByTestId('settings-assistant')) await openSettings()
  expect(section().getByText('Пока доступен только участникам беты')).toBeOnTheScreen()
  expect(section().queryByRole('button')).toBeNull()
  expect(screen.queryByTestId('nav-assistant')).toBeNull()
  // The team lets the account in: the settings find it as they open.
  serviceOf(b.id).account.access.state = 'off'
  await tap('nav-tasks')
  await openSettings()
  expect(section().getByText('Отключён')).toBeOnTheScreen()
  expect(screen.getByTestId('nav-assistant')).toBeOnTheScreen()
})
