import { act, fireEvent, screen, within } from '@testing-library/react-native'
import { Alert } from 'react-native'
import type { OpenedCall } from '@steady/stores/assistant'
import type { ProposedChange, TaskEdit, TaskOccurrence, TaskValues } from '@steady/task-sync'
import { tasksFor } from '@/modules/task-space'
import { a, ask, leavePhone, newPhone, openChat, play, settled, tap } from './assistant-app'
import { recording, serviceOf } from './fake-assistant'
import { device, fakeSpace } from './fake-task-space'
import { aLabel, aProject, press } from './task-page'

// The cards of the Proposals that change, split and delete tasks which are there already: what they show, what the
// user leaves out and corrects, and what they ask first. The functions of the device are played by the test; that all
// of a card is applied or nothing, and over what it shows alone, is the business of @steady/task-sync.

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
/** Today is Tuesday, 22 December. */
const values: TaskValues = {
  ...{ title: '', day: '2026-12-18', time: null, mark: 'open', project: null, priority: null },
  ...{ labels: [], note: null, repeat: null, week: null, subtasks: [] },
}
type Given = Partial<TaskValues> & { parent?: string; problem?: string }
/** A task of a card by its title, which is its id too. */
const cardTask = (title: string, { parent, problem, ...more }: Given = {}) => ({
  ...{ task: title, title, parent: parent ?? null, before: { ...values, title, ...more } },
  ...{ markedAt: null, problem: problem ?? null },
})
const edited = (title: string, edit: TaskEdit, more?: Given) => ({
  ...{ ...cardTask(title, more), edit, asked: edit },
})
const moved = (title: string, more?: Given) => edited(title, { day: '2026-12-28' }, more)

beforeEach(async () => {
  await newPhone()
  device.projects.set(file, [aProject('Студия'), aProject('Дом')])
  device.labels.set(file, [aLabel('важное'), aLabel('курс')])
})
afterEach(async () => {
  jest.restoreAllMocks()
  await leavePhone()
})

const waiting = { result: null, version: 0, isTold: true }
/** What the function `name` proposes from now on. */
const proposes = (name: string, change: () => ProposedChange) => {
  const { readings, decisions } = serviceOf(a.id).functions
  readings.set(name, ({ call }) => ({
    ...{ kind: 'proposed', change: change(), state: decisions.get(call) ?? waiting },
  }))
}
const gives = (
  name: string,
  more: Omit<Extract<OpenedCall, { kind: 'answered' }>, 'kind' | 'result'>,
) =>
  serviceOf(a.id).functions.readings.set(name, ({ call }) => ({
    ...{ kind: 'answered', result: { call, output: {} }, ...more },
  }))
/** The chat with the card of the changes `tasks`, as they are at that moment. */
async function openEdits(tasks: () => ReturnType<typeof edited>[]) {
  proposes('propose_changes', () => ({ kind: 'edit', tasks: tasks() }))
  gives('find_tasks', {})
  await openChat()
  await ask(recording('overdue').asked)
  const answer = serviceOf(a.id).last().reply
  await play('overdue', 1)
  await play('move', 1, Infinity, answer)
}
/** The chat with the card that deletes `tasks`. */
async function openDeletion(tasks: ReturnType<typeof cardTask>[]) {
  proposes('propose_delete', () => ({ kind: 'delete', tasks }))
  await openChat()
  await ask(recording('delete').asked)
  await play('delete', 1)
}
const card = () => within(screen.getByTestId('proposal'))
const rowOf = (index: number) => within(screen.getAllByTestId('proposal-row')[index]!)
const apply = () => screen.getByTestId('apply-proposal')
const pressIn = (index: number, id: string) =>
  act(async () => void fireEvent.press(rowOf(index).getByTestId(id)))
const lastDecision = () => serviceOf(a.id).functions.decided.at(-1)
const decide = async (id: string) => {
  await tap(id)
  await settled()
}

test('a move is corrected in «Расписание», which changes the day alone, and is applied without what is left out', async () => {
  const tasks = [moved('Анкета', { project: 'Студия' }), moved('Лекция'), moved('Письмо')]
  await openEdits(() => tasks)
  expect(card().getByRole('header', { name: 'Перенос' })).toBeOnTheScreen()
  expect(rowOf(0).getByText('18 дек.')).toHaveStyle({ textDecorationLine: 'line-through' })
  expect(rowOf(0).getByRole('button', { name: 'День: 28 дек.' })).toBeOnTheScreen()
  expect(rowOf(0).getByText('Студия')).toBeOnTheScreen()
  expect(rowOf(1).getByText('Входящие')).toBeOnTheScreen()
  expect(apply()).toHaveAccessibleName('Перенести 3')

  await pressIn(1, 'choose-row')
  await pressIn(2, 'schedule-pick')
  expect(screen.queryByTestId('schedule-time')).toBeNull()
  expect(screen.queryByTestId('schedule-repeat')).toBeNull()
  await tap('clear-day')
  await tap('save-schedule')
  expect(rowOf(2).getByRole('button', { name: 'День: Без даты' })).toBeOnTheScreen()
  await decide('apply-proposal')
  expect(lastDecision()).toEqual({
    kind: 'apply',
    change: { kind: 'edit', tasks: [{ task: 'Анкета' }, { task: 'Письмо', day: null }] },
  })
  expect(card().getByText('Перенесено: 2')).toBeOnTheScreen()
  expect(screen.getAllByTestId('proposal-row')).toHaveLength(2)
  expect(screen.queryByTestId('schedule-pick')).toBeNull()

  await decide('undo-proposal')
  expect(apply()).toHaveAccessibleName('Перенести 2')
  expect(rowOf(1).getByRole('checkbox', { name: 'Включить «Лекция»' })).not.toBeChecked()
})

test('a day of a series takes only another day, and one of a week only a day of it that is left', async () => {
  const daily = { repeat: { kind: 'daily' as const }, day: '2026-12-22' }
  const weekly = { repeat: { kind: 'weekly' as const }, day: null, week: '2026-12-21' }
  await openEdits(() => [
    edited('Прогулка', { day: '2026-12-24' }, daily),
    edited('Полив', { day: '2026-12-24' }, weekly),
  ])
  const passed = 'Этот день уже прошёл. Выберите другой.'
  await pressIn(0, 'schedule-pick')
  expect(screen.queryByTestId('clear-day')).toBeNull()
  expect(screen.getByTestId('series-note')).toBeOnTheScreen()
  expect(screen.queryByTestId('series-rule-note')).toBeNull()
  await tap('day-2026-12-21')
  await tap('save-schedule')
  expect(screen.getByText(passed)).toBeOnTheScreen()
  await tap('day-2026-12-26')
  await tap('save-schedule')
  expect(rowOf(0).getByRole('button', { name: 'День: 26 дек.' })).toBeOnTheScreen()

  await pressIn(1, 'schedule-pick')
  await tap('day-2026-12-28')
  expect(screen.getByTestId('series-note')).toHaveTextContent(/на день его недели/)
  await tap('day-2026-12-21')
  await tap('save-schedule')
  expect(screen.getByText(passed)).toBeOnTheScreen()
  await tap('clear-day')
  await tap('save-schedule')
  expect(rowOf(1).getByRole('button', { name: 'День: Эта неделя' })).toBeOnTheScreen()
  await decide('apply-proposal')
  expect(lastDecision()).toMatchObject({
    change: { tasks: [{ day: '2026-12-26' }, { task: 'Полив', day: null }] },
  })
})

test('a week keeps to its days after its series has ended', async () => {
  await openEdits(() => [
    edited('Полив', { day: '2027-01-01' }, { day: '2026-12-29', week: '2026-12-28' }),
  ])
  await pressIn(0, 'schedule-pick')
  await tap('day-2027-01-05')
  expect(screen.getByTestId('series-note')).toHaveTextContent(/на день его недели/)
  await tap('day-2026-12-30')
  await tap('save-schedule')
  expect(rowOf(0).getByRole('button', { name: 'День: 30 дек.' })).toBeOnTheScreen()
})

test('every other value is told as it was and as it will be', async () => {
  const note = 'Первая строка\nВторая строка'
  await openEdits(() => [
    edited(
      'Лекция',
      {
        ...{ title: 'Курс', time: '10:00', mark: 'done', project: 'Дом', priority: 'high' },
        ...{ add_labels: ['важное'], remove_labels: ['курс', 'нет такой'], note: 'Наушники' },
      },
      { project: 'Студия', labels: ['курс', 'нет такой'], note, repeat: { kind: 'daily' } },
    ),
    edited('Черновик', { add_to_note: 'Ссылка' }, { parent: 'Макет' }),
    edited('Письмо', { title: 'Ответ' }, { problem: 'Задача уже удалена.' }),
  ])
  expect(card().getByRole('header', { name: 'Изменения' })).toBeOnTheScreen()
  expect(rowOf(0).getByText('Лекция')).toHaveStyle({ textDecorationLine: 'line-through' })
  expect(rowOf(0).getByText('Курс')).toBeOnTheScreen()
  // Only a day that changes is corrected.
  expect(rowOf(0).queryByTestId('schedule-pick')).toBeNull()
  for (const text of [
    ...['18 дек.', '18 дек., 10:00', 'Отметка', 'Не выполнено', 'Выполнено'],
    ...['Проект', 'Студия', 'Дом', 'Приоритет', 'Метки', 'курс, удалённая метка', 'важное'],
    ...['Заметка', note, 'Наушники', 'каждый день', 'Изменится у всех дней повтора'],
  ])
    expect(rowOf(0).getByText(text)).toBeOnTheScreen()
  expect(rowOf(1).getByText('Макет › Черновик')).toBeOnTheScreen()
  expect(rowOf(1).getByText('В заметку')).toBeOnTheScreen()
  expect(rowOf(1).getByText('Ссылка')).toBeOnTheScreen()
  expect(rowOf(2).getByText('Задача уже удалена.')).toBeOnTheScreen()
  expect(rowOf(2).getByTestId('choose-row')).toBeDisabled()
  expect(apply()).toHaveAccessibleName('Изменить 2')
})

test('a card another device has applied tells the new values, and cannot be taken back', async () => {
  const result = {
    status: 'applied' as const,
    changed: [{ id: 'Лекция', title: 'Лекция', day: '2026-12-28' }],
  }
  serviceOf(a.id).functions.decisions.set('call-2', {
    ...{ id: 'call-2', result, version: 1, isTold: true },
  })
  await openEdits(() => [{ ...moved('Лекция'), before: null as never }])
  expect(rowOf(0).getByText('28 дек.')).toBeOnTheScreen()
  expect(card().getByText('Перенесено: 1')).toBeOnTheScreen()
  expect(screen.queryByTestId('undo-proposal')).toBeNull()
})

test('a card out of date applies nothing, and «Обновить» brings the tasks as they are now', async () => {
  let tasks = [moved('Анкета'), moved('Лекция')]
  await openEdits(() => tasks)
  await pressIn(0, 'choose-row')
  serviceOf(a.id).functions.goesStale()
  await decide('apply-proposal')
  expect(card().getByText('Задачи уже изменились')).toBeOnTheScreen()
  expect(screen.queryByTestId('apply-proposal')).toBeNull()
  expect(screen.queryByTestId('schedule-pick')).toBeNull()
  tasks = [moved('Анкета'), { ...moved('Лекция'), title: 'Лекция о сетках' }]
  await decide('refresh-proposal')
  expect(rowOf(1).getByText('Лекция о сетках')).toBeOnTheScreen()
  expect(rowOf(0).getByTestId('choose-row')).not.toBeChecked()
  await decide('apply-proposal')
  expect(card().getByText('Перенесено: 1')).toBeOnTheScreen()
})

test('what could not be applied is not among what was', async () => {
  const problem = 'Задача в архивном проекте.'
  await openEdits(() => [moved('Анкета'), moved('Лекция', { problem })])
  expect(rowOf(1).getByText(problem)).toBeOnTheScreen()
  await decide('apply-proposal')
  expect(card().getByText('Перенесено: 1')).toBeOnTheScreen()
  expect(screen.getAllByTestId('proposal-row')).toHaveLength(1)
  expect(rowOf(0).getByText('Анкета')).toBeOnTheScreen()
})

test('the steps of a task are corrected and added under their new names', async () => {
  const titles = ['Ссылки', 'Видео', 'Чат']
  proposes('propose_subtasks', () => ({ kind: 'subtasks', parent: cardTask('Прототип'), titles }))
  await openChat()
  await ask(recording('subtasks').asked)
  await play('subtasks', 1)
  expect(card().getByText('«Прототип»')).toBeOnTheScreen()
  await act(
    async () =>
      void fireEvent.changeText(rowOf(0).getByTestId('proposal-title'), 'Проверить ссылки'),
  )
  await pressIn(1, 'choose-row')
  expect(apply()).toHaveAccessibleName('Добавить 2')
  await decide('apply-proposal')
  expect(lastDecision()).toMatchObject({
    change: {
      subtasks: [
        { index: 0, title: 'Проверить ссылки' },
        { index: 2, title: 'Чат' },
      ],
    },
  })
  expect(card().getByText('Добавлено: 2')).toBeOnTheScreen()
  expect(rowOf(0).getByText('Проверить ссылки')).toBeOnTheScreen()
  expect(rowOf(1).getByText('Чат')).toBeOnTheScreen()
})

test('a deletion tells what goes with a task and where it can be brought back from', async () => {
  const subtasks = [{ title: 'Шаг', mark: 'open' as const, note: null }]
  await openDeletion([cardTask('Прогулка', { repeat: { kind: 'daily' }, subtasks })])
  expect(rowOf(0).getByText('Удалятся и все дни повтора, подзадачи: 1')).toBeOnTheScreen()
  expect(rowOf(0).queryByText('18 дек.')).toBeNull()
  expect(card().getByText('Можно вернуть из «Удалённых»')).toBeOnTheScreen()
  await decide('apply-proposal')
  expect(lastDecision()).toEqual({
    kind: 'apply',
    change: { kind: 'delete', tasks: ['Прогулка'], stopSession: false },
  })
  expect(card().getByText('Удалено: 1')).toBeOnTheScreen()
  await decide('undo-proposal')
  expect(apply()).toHaveAccessibleName('Удалить')
})

test('the deletion of the task of the session asks as the details do', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
  const answer = (name: string) =>
    act(async () => alert.mock.lastCall![2]!.find(({ text }) => text === name)!.onPress?.())
  const occurrence: TaskOccurrence = {
    ...{ id: 'occurrence-0', taskId: 'Лекция', title: 'Лекция', completed: false },
    ...{ delivery: { state: 'confirmed' }, scheduledOn: null, plannedTime: null },
    completedAt: null,
  }
  device.files.set(file, [occurrence])
  await openDeletion([cardTask('Лекция'), cardTask('Письмо')])
  await act(async () =>
    tasksFor(a.id).startSession({ tool: 'stopwatch', occurrence: 'occurrence-0' }),
  )
  await settled()
  await tap('apply-proposal')
  await tap('apply-proposal')
  expect(alert).toHaveBeenCalledTimes(1)
  expect(alert.mock.lastCall!.slice(0, 2)).toEqual([
    'Остановить сессию и удалить задачу?',
    'Идёт сессия: Лекция. Учтённое время сохранится в истории фокуса.',
  ])
  await answer('Отмена')
  await settled()
  expect(lastDecision()).toBeUndefined()

  await tap('apply-proposal')
  await answer('Остановить и удалить')
  await settled()
  expect(lastDecision()).toMatchObject({ change: { stopSession: true } })
  await decide('undo-proposal')
  // Without its task the deletion is no business of the session.
  await pressIn(0, 'choose-row')
  await decide('apply-proposal')
  expect(alert).toHaveBeenCalledTimes(2)
  expect(lastDecision()).toMatchObject({ change: { tasks: ['Письмо'], stopSession: false } })
})

test('a deletion proposed after a note was read names it, and nothing is chosen in it', async () => {
  const tasks = [cardTask('Курс'), cardTask('Письмо')]
  proposes('propose_delete', () => ({ kind: 'delete', tasks }))
  gives('get_task', { notes: [{ task: 'Курс', title: 'Курс' }] })
  await openChat()
  await ask(recording('note').asked)
  const answer = serviceOf(a.id).last().reply
  await play('note', 1)
  await play('delete-after-note', 1, Infinity, answer)
  expect(card().getByText(/прочитав заметку «Курс»/)).toBeOnTheScreen()
  for (const index of [0, 1]) expect(rowOf(index).getByTestId('choose-row')).not.toBeChecked()
  expect(apply()).toBeDisabled()
  expect(serviceOf(a.id).functions.decided).toHaveLength(0)
  await pressIn(1, 'choose-row')
  await decide('apply-proposal')
  expect(lastDecision()).toMatchObject({ change: { tasks: ['Письмо'] } })
})

/** «Что я не успел»: the search for the tasks, and what the answer to it shows. */
async function askForTasks() {
  await ask(recording('search').asked)
  const answer = serviceOf(a.id).last().reply
  await play('search', 1)
  await play('found', 1, Infinity, answer)
}

test('under the last card with an overdue task a button asks to move all of them', async () => {
  const has = (scheduledOn: string) =>
    device.files.set(file, [
      {
        ...{ id: 'occurrence-0', taskId: 'task-0', title: 'Анкета', completed: false, scheduledOn },
        ...{ delivery: { state: 'confirmed' }, plannedTime: null, completedAt: null },
      },
    ])
  has('2026-12-22')
  gives('find_tasks', {})
  gives('show_tasks', {
    shows: { kind: 'tasks', title: 'Не закрыто', tasks: ['task-0'] },
    isLast: true,
  })
  await openChat()
  await askForTasks()
  expect(screen.getByTestId('shown-tasks')).toBeOnTheScreen()
  expect(screen.queryByTestId('move-overdue')).toBeNull()
  await act(async () => {
    has('2026-12-18')
    for (const space of device.spaces) if (!space.closed) space.publish()
  })
  await press('Перенеси всё просроченное на понедельник')
  await settled()
  expect(serviceOf(a.id).last().asked).toMatchObject({
    message: { text: 'Перенеси всё просроченное на понедельник' },
  })
  expect(screen.queryByTestId('move-overdue')).toBeNull()
})

test('the button gives way to a card that follows in the same answer', async () => {
  device.files.set(file, [
    {
      ...{ id: 'occurrence-0', taskId: 'task-0', title: 'Анкета', completed: false },
      ...{ delivery: { state: 'confirmed' }, scheduledOn: '2026-12-18', plannedTime: null },
      completedAt: null,
    },
  ])
  // The first call shows the tasks already, and the second proposes a change of them.
  gives('find_tasks', { shows: { kind: 'tasks', title: 'Не закрыто', tasks: ['task-0'] } })
  proposes('show_tasks', () => ({ kind: 'edit', tasks: [moved('Анкета')] }))
  await openChat()
  await askForTasks()
  expect(screen.getByTestId('shown-tasks')).toBeOnTheScreen()
  expect(apply()).toHaveAccessibleName('Перенести')
  expect(screen.queryByTestId('move-overdue')).toBeNull()
})
