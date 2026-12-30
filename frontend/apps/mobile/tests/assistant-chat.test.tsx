import { act, fireEvent, screen, within } from '@testing-library/react-native'
import { router } from 'expo-router'
import { runInAction } from 'mobx'
import { Linking } from 'react-native'
import { accountStore } from '@/modules/account'
import { assistants, recording, serviceOf } from './fake-assistant'
import { fakeAppState, goBack, goOnline, phone } from './fake-phone'
import { device, fakeSpace } from './fake-task-space'
import { press, restartApp, startApp, stopApp, underSheets } from './task-page'

// The chat over the modules, by the stores and the phone's own connection: the network of the service and the
// functions of the model are played by the test.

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

const a = { id: 'ead06aae-43ad-4178-96e7-9e83d159c4a0', email: 'a@example.test' }
const b = { id: '01e5e0dc-b55f-4281-a7cd-7974a4b8fa78', email: 'b@example.test' }
const question = recording('answer').asked
let goTo: ReturnType<typeof fakeAppState>

beforeEach(async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 22, 10, 0) })
  goTo = fakeAppState()
  phone.reset()
  device.reset()
  assistants.reset()
  jest.mocked(router.push).mockClear()
  await accountStore.restore()
})
afterEach(async () => {
  stopApp()
  await signIn(null)
  jest.useRealTimers()
})

const signIn = (account: typeof a | null) =>
  act(async () =>
    runInAction(() => {
      accountStore.account = account
      accountStore.lapsed = null
    }),
  )
/** Lets the space open, and the streams and the package `ai` take in what has come. */
const settled = () =>
  act(async () => {
    for (let turn = 0; turn < 10; turn += 1) await jest.advanceTimersByTimeAsync(0)
  })
const tap = (id: string) => act(async () => void fireEvent.press(screen.getByTestId(id)))
const type = (text: string) =>
  act(async () => void fireEvent.changeText(screen.getByTestId('assistant-message'), text))
const field = () => screen.getByTestId('assistant-message')
const message = () => field().props.value as string
const play = async (...told: Parameters<ReturnType<typeof serviceOf>['play']>) => {
  await act(async () => serviceOf(a.id).play(...told))
  await settled()
}
const send = (update: Parameters<ReturnType<ReturnType<typeof serviceOf>['last']>['send']>[0]) =>
  act(async () => serviceOf(a.id).last().send(update))
const chatIsOpen = () => screen.queryByTestId('assistant') !== null

/** The app of the account A with the chat open. */
async function openChat() {
  await signIn(a)
  await startApp()
  await settled()
  await tap('nav-assistant')
  await settled()
}
async function ask(text: string) {
  await type(text)
  await tap('send-message')
  await settled()
}

test('only an account of the beta has the button, the fourth of the bar', async () => {
  await startApp()
  const buttons = () =>
    within(screen.getByTestId('bottom-nav'))
      .getAllByRole('button')
      .map((button) => button.props.accessibilityLabel as string)
  expect(buttons()).toEqual(['Задачи', 'Календарь', 'Фокус', 'Ещё'])
  serviceOf(b.id).account.access.state = 'closed'
  await signIn(b)
  await settled()
  expect(buttons()).toEqual(['Задачи', 'Календарь', 'Фокус', 'Ещё'])
  await signIn(a)
  await settled()
  expect(buttons()).toEqual(['Задачи', 'Календарь', 'Фокус', 'Ассистент', 'Ещё'])
  await tap('nav-focus')
  await tap('nav-assistant')
  expect(screen.getByRole('header', { name: 'Ассистент' })).toBeOnTheScreen()
  // The system back and «←» lead to where it was opened.
  await act(async () => void goBack())
  expect(chatIsOpen()).toBe(false)
  expect(screen.getByTestId('focus-dial')).toBeOnTheScreen()
  await tap('nav-assistant')
  await tap('close-assistant')
  expect(screen.getByTestId('focus-dial')).toBeOnTheScreen()
})

test('the consent is asked in the words of the service, and «Не сейчас» leads back', async () => {
  const { account, api } = serviceOf(a.id)
  account.access = {
    state: 'off',
    consent: {
      ...{ version: 'v1', purpose: 'Зачем это.', sent: 'Ваши сообщения', summary: '' },
      ...{ recipientsNote: 'OpenRouter', changes: 'Ничего без нажатия' },
    },
  }
  await openChat()
  for (const text of ['Зачем это.', 'Ваши сообщения', 'OpenRouter', 'Ничего без нажатия'])
    expect(screen.getByText(text)).toBeOnTheScreen()
  expect(screen.queryByTestId('assistant-message')).toBeNull()
  await tap('not-now')
  expect(chatIsOpen()).toBe(false)
  expect(api.giveConsent).not.toHaveBeenCalled()
  await tap('nav-assistant')
  await tap('allow-assistant')
  await settled()
  expect(screen.getByRole('header', { name: 'Чем помочь?' })).toBeOnTheScreen()
  expect(api.giveConsent).toHaveBeenCalledWith('v1')
})

test('a consent given on another device holds as the app comes back', async () => {
  const { account } = serviceOf(a.id)
  account.access = { ...account.access, state: 'off' }
  await openChat()
  expect(screen.getByTestId('assistant-consent')).toBeOnTheScreen()
  await act(async () => goTo('background'))
  account.access = { ...account.access, state: 'on' }
  await act(async () => goTo('active'))
  await settled()
  expect(field()).toBeOnTheScreen()
})

test('an answer comes as it is written, tells what is done meanwhile and can be stopped', async () => {
  await openChat()
  await press(question)
  await settled()
  expect(screen.getByText(question)).toBeOnTheScreen()
  expect(screen.getByText('Думаю…')).toBeOnTheScreen()
  await play('answer', 1, 5)
  expect(screen.getByText('На этой неделе остались ')).toBeOnTheScreen()
  expect(screen.queryByTestId('assistant-working')).toBeNull()
  // A second message waits until the reply is over: «Остановить» stands in the place of «Отправить».
  expect(screen.queryByTestId('send-message')).toBeNull()
  await tap('stop-reply')
  expect(screen.getByText('Останавливаю…')).toBeOnTheScreen()
  expect(serviceOf(a.id).stopped).toEqual([serviceOf(a.id).last().reply])
  await play('stopped', 6)
  expect(screen.getByText('Остановлено')).toBeOnTheScreen()
  expect(screen.getByTestId('send-message')).toBeOnTheScreen()

  const first = serviceOf(a.id).last().asked!
  await tap('retry-reply')
  await settled()
  const second = serviceOf(a.id).last().asked!
  expect([second.message, second.id === first.id]).toEqual([first.message, false])
  await play('interrupted', 1)
  expect(screen.getByText('Ответ оборвался. Задачи не изменились.')).toBeOnTheScreen()
  expect(screen.getByTestId('retry-reply')).toBeEnabled()
})

test('an answer shows bold words, lists and links, and a link its whole address first', async () => {
  const opened = jest.spyOn(Linking, 'openURL').mockResolvedValue()
  await openChat()
  await ask(question)
  await play('answer', 1)
  expect(screen.getByText('две задачи')).toHaveStyle({ fontWeight: '700' })
  for (const text of ['•', '1.', '2.', 'Разобрать ответы анкеты', 'Потом вторая'])
    expect(screen.getAllByText(text)[0]).toBeOnTheScreen()
  // The picture of the answer is only a link: nothing is loaded.
  expect(screen.getByRole('link', { name: 'снимок' })).toBeOnTheScreen()
  expect(JSON.stringify(screen.toJSON())).not.toContain('"type":"Image"')
  await act(async () => void fireEvent.press(screen.getByRole('link', { name: 'справке' })))
  expect(screen.getByText('https://example.com/help?week=1')).toBeOnTheScreen()
  expect(opened).not.toHaveBeenCalled()
  await tap('open-link')
  expect(opened).toHaveBeenCalledWith('https://example.com/help?week=1')
})

test('back from the background the reply goes on at once, after the last number', async () => {
  await openChat()
  await ask(question)
  await play('answer', 1, 5)
  const service = serviceOf(a.id)
  const { reply } = service.last()
  await act(async () => goTo('background'))
  // The system says nothing of the connection it has cut, or tells of many that fail one after another.
  for (let count = 0; count < 6; count += 1) {
    await send({ kind: 'lost' })
    await act(async () => void (await jest.advanceTimersByTimeAsync(30_000)))
  }
  const { length } = service.connections
  await act(async () => goTo('active'))
  await settled()
  expect(service.connections).toHaveLength(length + 1)
  expect(service.connections.at(-2)!.isOpen).toBe(false)
  expect(service.last()).toMatchObject({ asked: null, reply, after: 5 })
  // What came is told again.
  await play('answer', 3)
  expect(screen.getAllByText('две задачи')).toHaveLength(1)
  expect(screen.getAllByText('Разобрать ответы анкеты')).toHaveLength(1)
  expect(screen.getByTestId('send-message')).toBeOnTheScreen()
})

test('a glance at another app through the notifications keeps the connection', async () => {
  await openChat()
  await ask(question)
  const { length } = serviceOf(a.id).connections
  await act(async () => goTo('inactive'))
  await act(async () => goTo('active'))
  await settled()
  expect(serviceOf(a.id).connections).toHaveLength(length)
})

test('a question the app has left unanswered is asked anew as it comes back', async () => {
  const service = serviceOf(a.id)
  device.chats.set('accounts/' + a.id, 'chat')
  device.assistants.set('accounts/' + a.id, 'on')
  const read = jest.mocked(service.api.readChat)
  read.mockImplementationOnce(() => new Promise(() => {}))
  await openChat()
  expect(screen.getByText('Открываю разговор…')).toBeOnTheScreen()
  await act(async () => goTo('background'))
  await act(async () => goTo('active'))
  await settled()
  expect(read).toHaveBeenCalledTimes(2)
  expect(screen.getByRole('header', { name: 'Чем помочь?' })).toBeOnTheScreen()
})

test('an app the system has ended opens its module, and the chat with the whole answer', async () => {
  await openChat()
  await ask(question)
  await play('answer', 1, 5)
  const service = serviceOf(a.id)
  const { messages, last_reply: lastReply } = recording('answer').chat
  await restartApp()
  await settled()
  expect(chatIsOpen()).toBe(false)
  expect(screen.getByTestId('bottom-nav')).toBeOnTheScreen()
  service.stores({ kind: 'read', chat: { messages, lastReply } })
  await tap('nav-assistant')
  await settled()
  expect(screen.getAllByText('Разобрать ответы анкеты')).toHaveLength(1)
  expect(screen.getByText('Потом вторая')).toBeOnTheScreen()
})

test('the draft outlives the closed chat and the ended app, also the message nobody has taken', async () => {
  await openChat()
  // The return key begins a new line, as on any field of many lines.
  expect(field().props).toMatchObject({ multiline: true })
  expect(field().props.onSubmitEditing).toBeUndefined()
  await type('Врач в 10\nСобрать документы')
  await tap('close-assistant')
  await tap('nav-assistant')
  expect(message()).toBe('Врач в 10\nСобрать документы')
  await act(async () => goTo('background'))
  await restartApp()
  await settled()
  await tap('nav-assistant')
  await settled()
  expect(message()).toBe('Врач в 10\nСобрать документы')
  await tap('send-message')
  await type('И ещё')
  await act(async () => goTo('background'))
  await restartApp()
  await settled()
  await tap('nav-assistant')
  await settled()
  expect(message()).toBe('Врач в 10\nСобрать документы\nИ ещё')
})

test('a message the service takes while the app leaves is no draft of the next start', async () => {
  await openChat()
  await ask(question)
  await act(async () => goTo('background'))
  await send({ kind: 'open' })
  // The system ends the app without a word to it.
  const kept = phone.kept.get(a.id)
  expect(JSON.parse(kept!)).toEqual({ draft: '', unsent: null })
})

test('without a network the chat tells why, keeps the draft, and the tasks work', async () => {
  await openChat()
  await act(async () => goOnline(false))
  expect(screen.getByText(/^Нет сети\. Ассистент ответит/)).toBeOnTheScreen()
  await type('Когда появится сеть')
  expect(screen.getByTestId('send-message')).toBeDisabled()
  await tap('close-assistant')
  await tap('new-task')
  await act(async () => void fireEvent.changeText(screen.getByTestId('new-task-title'), 'Без сети'))
  await tap('create-task')
  expect(device.files.get('accounts/' + a.id)!.map(({ title }) => title)).toEqual(['Без сети'])
  await act(async () => goOnline(true))
  await tap('nav-assistant')
  expect(screen.queryByText(/^Нет сети/)).toBeNull()
  expect(screen.getByTestId('send-message')).toBeEnabled()
})

test('over the limit the message comes back and the chat tells when it answers again', async () => {
  await openChat()
  await ask('Успею сегодня?')
  const until = new Date(2026, 11, 23).toISOString()
  await send({ kind: 'limited', limit: { of: 'day', until } })
  await settled()
  expect(
    screen.getByText('Дневной лимит исчерпан. Ассистент снова ответит завтра.'),
  ).toBeOnTheScreen()
  expect(message()).toBe('Успею сегодня?')
  expect(screen.getByTestId('send-message')).toBeDisabled()
})

test('a session that is over asks to sign in, and the same account goes on with its message', async () => {
  await openChat()
  await ask('Не потеряйся')
  await send({ kind: 'refused', reason: 'signIn' })
  await settled()
  expect(screen.getByText(/^Сессия завершилась/)).toBeOnTheScreen()
  // The app finds out by itself that the session is over, and keeps the tasks of the account.
  jest.spyOn(accountStore, 'restore').mockImplementationOnce(async () => {
    runInAction(() => Object.assign(accountStore, { account: null, lapsed: a }))
  })
  await tap('assistant-sign-in')
  await settled()
  expect(router.push).toHaveBeenCalledWith('/account')
  expect(message()).toBe('Не потеряйся')
  await signIn(a)
  await settled()
  expect(message()).toBe('Не потеряйся')
  expect(screen.getByTestId('send-message')).toBeEnabled()
})

test('nothing of the chat of A is there for B or a guest', async () => {
  await openChat()
  await ask('Секрет А')
  await play('answer', 1, 5)
  await type('Черновик А')
  await signIn(b)
  await settled()
  expect(chatIsOpen()).toBe(false)
  expect(serviceOf(a.id).last().isOpen).toBe(false)
  await tap('nav-assistant')
  await settled()
  expect(screen.queryByText('Секрет А', underSheets)).toBeNull()
  expect(message()).toBe('')
  await signIn(null)
  await settled()
  expect(chatIsOpen()).toBe(false)
  expect(screen.queryByTestId('nav-assistant')).toBeNull()
})

test('an account that leaves the beta loses the chat it has open', async () => {
  await openChat()
  serviceOf(a.id).account.access.state = 'closed'
  await act(async () => goTo('background'))
  await act(async () => goTo('active'))
  await settled()
  expect(chatIsOpen()).toBe(false)
  expect(screen.queryByTestId('nav-assistant')).toBeNull()
})
