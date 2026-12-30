import type { ShownResult } from '@steady/stores/assistant'
import type { AskedScreen, OpenedCall } from '@steady/stores/assistant-api'
import type { TaskOccurrence } from '@steady/task-sync'
import { act, fireEvent, screen, within } from '@testing-library/react-native'
import { router } from 'expo-router'
import { Alert } from 'react-native'
import {
  a,
  ask,
  b,
  chatIsOpen,
  keeps,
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
import { device, fakeSpace } from './fake-task-space'
import { aProject, openLists, press, pressBack, showList, startApp, underSheets } from './task-page'

// The answers of the Assistant and what it sees of the screen: the cards open tasks over the chat, and a screen that
// was asked for comes in its place. The functions of the model are played by the test.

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

const file = 'accounts/' + a.id
type Stored = Partial<TaskOccurrence> & { title: string; note?: string; parentId?: string }
/** The tasks of the account A: the `taskId` of the first is `task-0`. Today is Tuesday, 22 December. */
const has = (...tasks: Stored[]) =>
  void device.files.set(
    file,
    tasks.map((task, index) => ({
      ...{ id: 'occurrence-' + index, taskId: 'task-' + index, completed: false },
      ...{ delivery: { state: 'confirmed' }, scheduledOn: null, plannedTime: null },
      ...{ completedAt: null, ...task },
    })),
  )
const change = (index: number, patch: Partial<Stored> | null) =>
  act(async () => {
    const tasks = device.files.get(file)!
    device.files.set(
      file,
      tasks.flatMap((task, at) => (at !== index ? [task] : patch ? [{ ...task, ...patch }] : [])),
    )
    for (const space of device.spaces) if (!space.closed) space.publish()
  })

beforeEach(async () => {
  await newPhone()
  jest.mocked(router.push).mockClear()
  has(
    { title: 'Подготовить экран', scheduledOn: '2026-12-22' },
    { title: 'Отправить прототип', scheduledOn: '2026-12-21' },
    { title: 'Записать идеи', note: 'Стикеры\nПроверить **полис ОСАГО**: до 12 декабря.' },
  )
})
afterEach(leavePhone)

/** What the function `name` of the model gives from now on. */
const gives = (
  name: string,
  more: Omit<Extract<OpenedCall, { kind: 'answered' }>, 'kind' | 'result'>,
) =>
  serviceOf(a.id).functions.readings.set(name, ({ call }) => ({
    ...{ kind: 'answered', result: { call, output: {} }, ...more },
  }))
const shows = (name: string, shown: ShownResult) => gives(name, { shows: shown, isLast: true })
/** The chat with the answer to «Что я не успел»: the card of the tasks `tasks`. */
async function askForTasks(...tasks: string[]) {
  shows('show_tasks', { kind: 'tasks', title: 'Не закрыто', tasks })
  gives('find_tasks', {})
  await ask(recording('search').asked)
  const answer = serviceOf(a.id).last().reply
  await play('search', 1)
  await play('found', 1, Infinity, answer)
}
/** The model opens `opens` for the user. */
async function askToOpen(opens: AskedScreen) {
  gives('open_screen', { opens, isLast: true })
  await ask(recording('screen').asked)
  await play('screen', 1)
}
const row = (name: string | RegExp) => screen.getByRole('button', { name })
const seen = () => screen.queryByTestId('assistant-seen')
const lastSeen = () => serviceOf(a.id).last().asked!.seen
/** The details over everything; a hidden chat is under them. */
const openTitle = () => screen.getByTestId('details-title').props.value as string
const openDetails = (title: string) => press(new RegExp(`^${title}, `))

test('the tasks of a card are as they are now, and open over the chat, which stays where it was', async () => {
  await openChat()
  await askForTasks('task-1', 'task-0', 'task-2', 'task-9')
  const card = () => within(screen.getByTestId('shown-tasks', underSheets))
  expect(card().getByRole('header', { name: 'Не закрыто' })).toBeOnTheScreen()
  expect(card().getByText('4')).toBeOnTheScreen()
  expect(row('Отправить прототип, 21 дек.')).toBeOnTheScreen()
  expect(row('Подготовить экран, Сегодня')).toBeOnTheScreen()
  expect(row('Записать идеи, Без даты')).toBeOnTheScreen()
  // A task the space has not, as after a deletion for good.
  expect(card().getByText('Задачи больше нет')).toBeOnTheScreen()

  const talk = screen.getByTestId('assistant-talk')
  await press('Отправить прототип, 21 дек.')
  await settled()
  expect(openTitle()).toBe('Отправить прототип')
  await tap('complete-task')
  await settled()
  await pressBack()
  expect(screen.queryByTestId('task-details')).toBeNull()
  expect(screen.getByTestId('assistant-talk')).toBe(talk)
  expect(row('Отправить прототип, Выполнено сегодня, 10:00')).toBeOnTheScreen()

  await change(0, { deletedAt: '2026-12-22T05:00:00Z' })
  await change(1, null)
  expect(card().getAllByText('Задачи больше нет')).toHaveLength(2)
  await press('Подготовить экран, Удалена')
  await settled()
  expect(screen.getByTestId('restore-details')).toBeOnTheScreen()
  // Nothing to talk about.
  expect(screen.queryByTestId('task-assistant')).toBeNull()
  await press('Назад')
  expect(chatIsOpen()).toBe(true)
})

test('a note is quoted as it is now, with the words it was found by', async () => {
  shows('show_notes', {
    kind: 'notes',
    notes: [
      { task: 'task-2', words: 'полис ОСАГО' },
      { task: 'task-0', words: null },
      { task: 'task-9', words: null },
    ],
  })
  await openChat()
  await ask(recording('notes').asked)
  await play('notes', 1)
  const card = within(screen.getByTestId('shown-notes'))
  expect(card.getByText('полис ОСАГО')).toHaveStyle({ backgroundColor: expect.any(String) })
  expect(
    row('Проверить полис ОСАГО: до 12 декабря., Заметка задачи «Записать идеи»'),
  ).toBeOnTheScreen()
  expect(row('Подготовить экран, Задача без заметки')).toBeOnTheScreen()
  expect(card.getByText('Задачи больше нет')).toBeOnTheScreen()
  await change(2, { note: 'Полис продлён' })
  await press('Полис продлён, Заметка задачи «Записать идеи»')
  await settled()
  expect(openTitle()).toBe('Записать идеи')
})

test('a report tells the whole time and each row beside the longest one, under what it means', async () => {
  shows('get_report', {
    kind: 'report',
    report: {
      ...{ from: '2026-12-21', through: '2026-12-22', time: '2 ч 5 мин', more: 3 },
      rows: [
        { title: 'Подготовить экран', time: '1 ч 15 мин', seconds: 4500 },
        { title: 'Отправить прототип', time: '50 мин', seconds: 3000 },
      ],
    },
  })
  await openChat()
  await ask(recording('report').asked)
  const answer = serviceOf(a.id).last().reply
  await play('report', 1)
  // It waits for the words that tell what it means.
  expect(screen.queryByTestId('shown-report')).toBeNull()
  await play('reported', 1, Infinity, answer)
  const card = within(screen.getByTestId('shown-report'))
  expect(card.getByRole('header', { name: 'Фокус, 21–22 декабря' })).toBeOnTheScreen()
  expect(card.getByText('2 ч 5 мин')).toBeOnTheScreen()
  expect(card.getByLabelText('Отправить прототип, 50 мин')).toBeOnTheScreen()
  expect(card.getByText('Ещё строк: 3. Все – в «Отчёте»')).toBeOnTheScreen()
})

test('a choice is sent as a message, and the question stays without its choices', async () => {
  const { question, options } = {
    question: 'На какой день записать созвон с Аней?',
    options: ['Сегодня', 'Завтра', 'В понедельник', 'Без даты'],
  }
  serviceOf(a.id).functions.readings.set('ask_choice', () => ({ kind: 'asked', question, options }))
  await openChat()
  await ask(recording('choice').asked)
  await play('choice', 1)
  const names = () =>
    within(screen.getByTestId('choices'))
      .getAllByRole('button')
      .map((button) => button.props.accessibilityLabel as string)
  expect(names()).toEqual(options)
  await press('Завтра')
  await settled()
  expect(serviceOf(a.id).last().asked!.message!.text).toBe('Завтра')
  expect(screen.getByText(question)).toBeOnTheScreen()
  expect(screen.queryByTestId('choices')).toBeNull()
})

test('«Вижу: …» names what the chat was opened from, and what is hidden is not sent', async () => {
  device.projects.set(file, [aProject('Студия')])
  await signIn(a)
  await startApp()
  await settled()
  const opened = async () => {
    await tap('nav-assistant')
    await settled()
    const words = seen() && (seen()!.props.children as string)
    await tap('close-assistant')
    return words
  }
  expect(await opened()).toBe('Вижу: Сегодня')
  await showList(/^Студия/)
  expect(await opened()).toBe('Вижу: Студия')
  await tap('nav-calendar')
  expect(await opened()).toBe('Вижу: Календарь')
  // «Настройки» are nothing the Assistant knows.
  await tap('nav-more')
  await press('Настройки')
  expect(await opened()).toBeNull()

  await tap('nav-calendar')
  await tap('nav-assistant')
  await ask('Первое')
  expect(lastSeen()).toEqual({ kind: 'module', id: 'calendar', name: 'Календарь' })
  await play('answer', 1)
  await tap('hide-seen')
  expect(seen()).toBeNull()
  await ask('Второе')
  expect(lastSeen()).toBeUndefined()
  await tap('close-assistant')
  await tap('nav-tasks')
  expect(await opened()).toBe('Вижу: Студия')
})

test('the icon of the details opens the chat about their task, and «←» leads back to them', async () => {
  await signIn(a)
  await startApp()
  await settled()
  await openDetails('Подготовить экран')
  await settled()
  await act(
    async () =>
      void fireEvent.changeText(screen.getByTestId('details-title'), 'Подготовить лендинг'),
  )
  await tap('task-assistant')
  await settled()
  // What was typed is kept, and named as it is now.
  expect(seen()).toHaveTextContent('Вижу: задача «Подготовить лендинг»')
  await ask('Разбей на шаги')
  expect(lastSeen()).toEqual({ kind: 'task', id: 'task-0', name: 'Подготовить лендинг' })
  await tap('close-assistant')
  expect(chatIsOpen()).toBe(false)
  expect(openTitle()).toBe('Подготовить лендинг')
})

test('from a task over the chat the icon leads back to the chat, which is about it until it closes', async () => {
  await openChat()
  await askForTasks('task-1')
  expect(seen()).toHaveTextContent('Вижу: Сегодня')
  await press('Отправить прототип, 21 дек.')
  await settled()
  await tap('task-assistant')
  await settled()
  expect(screen.queryByTestId('task-details')).toBeNull()
  expect(seen()).toHaveTextContent('Вижу: задача «Отправить прототип»')
  await tap('close-assistant')
  await tap('nav-assistant')
  expect(seen()).toHaveTextContent('Вижу: Сегодня')
})

const rename = (title: string) =>
  act(async () => void fireEvent.changeText(screen.getByTestId('details-title'), title))

test('the task of the chat has the name typed a moment ago, and once deleted it is nothing to see', async () => {
  await openChat()
  await askForTasks('task-1')
  await press('Отправить прототип, 21 дек.')
  await settled()
  await rename('Отправить макет')
  await tap('task-assistant')
  await settled()
  expect(seen()).toHaveTextContent('Вижу: задача «Отправить макет»')
  await press('Отправить макет, 21 дек.')
  await settled()
  await tap('delete-task')
  await settled()
  expect(seen()).toHaveTextContent('Вижу: Сегодня')
  // The chat tells what was done over it, and takes it back.
  expect(screen.getByTestId('notice')).toHaveTextContent(/^Задача перемещена в «Удалённые»/)
  await tap('notice-undo')
  await settled()
  expect(row('Отправить макет, 21 дек.')).toBeOnTheScreen()
})

test('two taps on the icon leave the details under the chat, and what was hidden shows again', async () => {
  await signIn(a)
  await startApp()
  await settled()
  await openDetails('Подготовить экран')
  const icon = screen.getByTestId('task-assistant')
  await act(async () => void fireEvent.press(icon))
  await act(async () => void fireEvent.press(icon))
  await settled()
  await tap('hide-seen')
  expect(seen()).toBeNull()
  await tap('close-assistant')
  expect(openTitle()).toBe('Подготовить экран')
  await tap('task-assistant')
  expect(seen()).toHaveTextContent('Вижу: задача «Подготовить экран»')
})

test('the task of the session opens over the chat from another one that is there', async () => {
  await openChat()
  await askForTasks('task-0', 'task-1')
  await press('Подготовить экран, Сегодня')
  await settled()
  await tap('details-focus')
  await tap('start-stopwatch')
  await settled()
  await pressBack()
  await press('Отправить прототип, 21 дек.')
  await settled()
  await tap('details-focus')
  await tap('open-session-task')
  await settled()
  expect(openTitle()).toBe('Подготовить экран')
  await pressBack()
  expect(chatIsOpen()).toBe(true)
  expect(row('Подготовить экран, Сегодня')).toBeOnTheScreen()
})

test('what cannot be kept is asked about first, and then the screen opens all the same', async () => {
  const asked = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
  await openChat()
  await askForTasks('task-1')
  gives('open_screen', { opens: { kind: 'module', module: 'report' }, isLast: true })
  await ask(recording('screen').asked)
  await press('Отправить прототип, 21 дек.')
  await settled()
  await rename(' ')
  await play('screen', 1)
  await settled()
  expect(screen.getByTestId('assistant', underSheets)).toBeOnTheScreen()
  const buttons = asked.mock.lastCall![2]!
  await act(async () => buttons.find(({ text }) => text === 'Отменить правку')!.onPress!())
  await settled()
  expect(chatIsOpen()).toBe(false)
  expect(screen.getByRole('header', { name: 'Отчёт' })).toBeOnTheScreen()
  expect(device.files.get(file)![1]!.title).toBe('Отправить прототип')
})

test('a guest and an account outside of the beta have no icon in the details', async () => {
  await openLists([{ title: 'Гостевая', scheduledOn: '2026-12-22' }])
  await openDetails('Гостевая')
  expect(screen.getByTestId('task-details')).toBeOnTheScreen()
  expect(screen.queryByTestId('task-assistant')).toBeNull()
  serviceOf(b.id).account.access.state = 'closed'
  device.files.set('accounts/' + b.id, device.files.get(file)!)
  await signIn(b)
  await settled()
  await openDetails('Подготовить экран')
  expect(screen.queryByTestId('task-assistant')).toBeNull()
})

test('a screen that was asked for comes in the place of the chat', async () => {
  device.projects.set(file, [aProject('Студия')])
  await openChat()
  const heading = (name: string) => screen.getByRole('header', { name })
  await askToOpen({ kind: 'module', module: 'report' })
  expect(chatIsOpen()).toBe(false)
  expect(heading('Отчёт')).toBeOnTheScreen()

  const reopen = async () => {
    await tap('nav-assistant')
    await settled()
  }
  await reopen()
  expect(seen()).toHaveTextContent('Вижу: Отчёт')
  await askToOpen({ kind: 'settings' })
  expect(chatIsOpen()).toBe(false)
  expect(heading('Настройки')).toBeOnTheScreen()
  await reopen()
  await askToOpen({ kind: 'project', id: 'Студия' })
  expect(heading('Студия')).toBeOnTheScreen()
  await reopen()
  await askToOpen({ kind: 'list', list: 'all' })
  expect(heading('Все задачи')).toBeOnTheScreen()
  await reopen()
  await askToOpen({ kind: 'task', occurrence: 'occurrence-2' })
  await settled()
  expect(chatIsOpen()).toBe(false)
  expect(openTitle()).toBe('Записать идеи')
  await press('Назад')
  await reopen()
  await askToOpen({ kind: 'task', occurrence: 'occurrence-9' })
  await settled()
  expect(screen.getByTestId('notice')).toHaveTextContent('Не удалось открыть задачу.')
  await reopen()
  await askToOpen({ kind: 'account' })
  expect(chatIsOpen()).toBe(false)
  expect(router.push).toHaveBeenCalledWith('/account')
})

test('the details under and over the chat give way to the screen, with what is typed in them kept', async () => {
  await signIn(a)
  await startApp()
  await settled()
  await openDetails('Подготовить экран')
  await tap('task-assistant')
  await settled()
  await askForTasks('task-1')
  gives('open_screen', { opens: { kind: 'module', module: 'calendar' }, isLast: true })
  await ask(recording('screen').asked)
  await press('Отправить прототип, 21 дек.')
  await settled()
  await act(
    async () => void fireEvent.changeText(screen.getByTestId('details-title'), 'Отправить макет'),
  )
  await play('screen', 1)
  await settled()
  expect(screen.queryByTestId('task-details')).toBeNull()
  expect(chatIsOpen()).toBe(false)
  expect(screen.getByRole('header', { name: 'Декабрь 2026' })).toBeOnTheScreen()
  expect(device.files.get(file)![1]!.title).toBe('Отправить макет')
})

test('nothing opens for whoever has closed the chat meanwhile', async () => {
  await openChat()
  gives('open_screen', { opens: { kind: 'module', module: 'report' }, isLast: true })
  await ask(recording('screen').asked)
  await type('Дальше')
  await tap('close-assistant')
  await play('screen', 1)
  await settled()
  expect(screen.queryByRole('header', { name: 'Отчёт' })).toBeNull()
  keeps('screen')
  await tap('nav-assistant')
  expect(screen.getByText('Открываю «Отчёт».')).toBeOnTheScreen()
  expect(message()).toBe('Дальше')
})
