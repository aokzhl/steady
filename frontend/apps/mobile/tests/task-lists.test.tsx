import type { TaskOccurrence } from '@steady/task-sync'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, within } from '@testing-library/react-native'
import type { ReactNode } from 'react'
import { AppState, type AppStateStatus } from 'react-native'
import { accountStore } from '@/modules/account'
import { followWorkspaceTasks } from '@/modules/tasks'
import { TasksPage } from '@/pages/tasks-page'
import { device, fakeSpace } from './fake-task-space'

// Expo's Jest preset loads CommonJS. Exercise the same MobX store through its Node entry.
jest.mock('mobx', () => jest.requireActual('mobx/dist/index.js'))
jest.mock('mobx-react-lite', () => jest.requireActual('mobx-react-lite/dist/index.js'))
jest.mock('expo-router', () => ({ router: { push: jest.fn() }, usePathname: () => '/' }))
jest.mock('@react-native-async-storage/async-storage', () => ({
  getAllKeys: async () => [],
  multiRemove: async () => {},
}))
// Nobody is signed in: the lists of the guest follow the same rules as an account's.
jest.mock('expo-secure-store', () => ({
  getItemAsync: async () => null,
  setItemAsync: async () => {},
  deleteItemAsync: async () => {},
}))
jest.mock('@powersync/react-native', () => ({
  PowerSyncDatabase: jest.fn((options: unknown) => ({ options })),
}))
jest.mock('@steady/task-sync', () => ({
  openAccountTasks: jest.fn(),
  openGuestTasks: ({ database }: { database: unknown }) =>
    jest.requireActual<{ fakeSpace: typeof fakeSpace }>('./fake-task-space').fakeSpace(database, {
      state: 'local',
    }),
}))

let stopFollowing = () => {}
/** Who follows the app going to the background and back. */
const appStateListeners = new Set<(state: AppStateStatus) => void>()

beforeEach(async () => {
  // Tuesday, 22 December 2026, in the time zone of the device.
  jest.useFakeTimers({ now: new Date(2026, 11, 22, 10, 0) })
  device.reset()
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_, listener) => {
    appStateListeners.add(listener as (state: AppStateStatus) => void)
    return {
      remove: () => appStateListeners.delete(listener as (state: AppStateStatus) => void),
    } as ReturnType<typeof AppState.addEventListener>
  })
  await accountStore.restore()
})

afterEach(() => {
  stopFollowing()
  jest.restoreAllMocks()
  jest.useRealTimers()
})

/** Opens the page of a guest whose file holds `tasks`, in the order they were created. */
async function openLists(tasks: (Partial<TaskOccurrence> & { title: string })[] = []) {
  device.files.set(
    'guest',
    tasks.map((task, index) => ({
      id: 'occurrence-' + index,
      taskId: 'task-' + index,
      completed: false,
      delivery: { state: 'local' },
      scheduledOn: null,
      plannedTime: null,
      completedAt: null,
      ...task,
    })),
  )
  await startApp()
}

/** The app starts with what the files on the device hold. */
async function startApp() {
  stopFollowing = followWorkspaceTasks()
  const client = new QueryClient()
  await render(<TasksPage />, {
    wrapper: ({ children }: { children: ReactNode }) => (
      <QueryClientProvider client={client}>{children}</QueryClientProvider>
    ),
  })
  await act(async () => {})
}

async function restartApp() {
  await screen.unmount()
  stopFollowing()
  await startApp()
}

const press = (name: string | RegExp) =>
  act(() => fireEvent.press(screen.getByRole('button', { name })))

/** ☰ opens the drawer and its item `name` shows that list. */
async function showList(name: string | RegExp) {
  await press('Списки и проекты')
  // The drawer comes before the list it covers, where a group may have the same name.
  await act(() => fireEvent.press(screen.getAllByRole('button', { name })[0]!))
}

const heading = () =>
  screen.getByRole('header', {
    name: /^(Все задачи|Сегодня|Завтра|Следующие 7 дней|Входящие|Выполненные)$/,
  })

test('the drawer shows the lists with their open tasks counted and opens the chosen one', async () => {
  await openLists([
    { title: 'Прошлое', scheduledOn: '2026-12-20' },
    { title: 'Сегодняшнее', scheduledOn: '2026-12-22' },
    { title: 'Сделанное', scheduledOn: '2026-12-22', completed: true },
    { title: 'Завтрашнее', scheduledOn: '2026-12-23' },
    { title: 'Через шесть дней', scheduledOn: '2026-12-28' },
    { title: 'Через неделю', scheduledOn: '2026-12-29' },
  ])
  expect(heading()).toHaveTextContent('Сегодня')
  expect(screen.queryByText('Списки и проекты')).toBeNull()

  await press('Списки и проекты')
  expect(screen.getByRole('header', { name: 'Списки и проекты' })).toBeVisible()
  expect(screen.getByRole('button', { name: 'Сегодня, открытых: 2' })).toBeSelected()
  expect(screen.getByRole('button', { name: 'Завтра, открытых: 1' })).not.toBeSelected()
  expect(screen.getByRole('button', { name: 'Следующие 7 дней, открытых: 3' })).toBeVisible()
  expect(screen.getByRole('button', { name: 'Все задачи, открытых: 5' })).toBeVisible()
  expect(screen.getByRole('button', { name: 'Входящие, открытых: 5' })).toBeVisible()
  // «Выполненные» counts nothing: its tasks are not open.
  expect(screen.getByRole('button', { name: 'Выполненные' })).toBeVisible()

  await press('Завтра, открытых: 1')
  expect(screen.queryByText('Списки и проекты')).toBeNull()
  expect(heading()).toHaveTextContent('Завтра')
  expect(screen.getByText('вторник, 22 декабря')).toBeVisible()
  expect(within(screen.getByLabelText('Задачи на завтра')).getByText('Завтрашнее')).toBeVisible()
  expect(screen.queryByText('Сегодняшнее')).toBeNull()

  await showList(/^Следующие 7 дней/)
  expect(heading()).toHaveTextContent('Следующие 7 дней')
  const rows = within(screen.getByLabelText('Задачи на следующие 7 дней'))
  expect(rows.getAllByRole('checkbox').map((box) => box.props.accessibilityLabel)).toEqual([
    'Сегодняшнее',
    'Сделанное, выполнено',
    'Завтрашнее',
    'Через шесть дней',
  ])
  expect(rows.getByText('28 дек.')).toBeVisible()

  // The drawer closes without a choice too, and the list stays.
  await press('Списки и проекты')
  await press('Закрыть списки')
  expect(heading()).toHaveTextContent('Следующие 7 дней')
})

/** The rows on screen by their checkboxes, from top to bottom. */
const rows = () =>
  screen.getAllByRole('checkbox').map((box) => box.props.accessibilityLabel as string)

const tick = (name: string) => act(() => fireEvent.press(screen.getByRole('checkbox', { name })))

test('Today keeps open tasks of past days in «Просроченные» until they are marked', async () => {
  await openLists([
    { title: 'Без времени', scheduledOn: '2026-12-22' },
    { title: 'Отправить прототип', scheduledOn: '2026-12-21' },
    { title: 'Разобрать ответы', scheduledOn: '2026-12-18', plannedTime: 540 },
    { title: 'Сделано вчера', scheduledOn: '2026-12-21', completed: true },
    { title: 'Созвон', scheduledOn: '2026-12-22', plannedTime: 780 },
    { title: 'Ответить на письмо', scheduledOn: '2026-12-22', completed: true },
    { title: 'Зарядка', scheduledOn: '2026-12-22', plannedTime: 480 },
  ])
  expect(rows()).toEqual([
    'Разобрать ответы',
    'Отправить прототип',
    'Зарядка',
    'Созвон',
    'Без времени',
    'Ответить на письмо, выполнено',
  ])
  expect(screen.getByRole('button', { name: 'Просроченные, открытых: 2' })).toBeExpanded()
  expect(screen.getByRole('button', { name: 'Входящие, открытых: 3' })).toBeExpanded()
  // The day of an overdue task stands out in the destructive colour of the theme.
  expect(screen.getByText('18 дек., 09:00')).toHaveStyle({ color: '#A02944' })
  expect(screen.getByText('Сегодня, 13:00')).toHaveStyle({ color: '#535E78' })
  // A completed task keeps its row, without the time tools.
  expect(screen.getByRole('button', { name: 'Инструменты времени: Созвон' })).toBeVisible()
  expect(
    screen.queryByRole('button', { name: 'Инструменты времени: Ответить на письмо' }),
  ).toBeNull()

  await tick('Отправить прототип')
  expect(screen.queryByText('Отправить прототип')).toBeNull()
  expect(screen.getByRole('button', { name: 'Просроченные, открытых: 1' })).toBeVisible()
  await tick('Разобрать ответы')
  expect(screen.queryByText('Просроченные')).toBeNull()
  expect(rows()).toHaveLength(4)
})

test('the heading of a group folds its tasks', async () => {
  await openLists([
    { title: 'Прошлое', scheduledOn: '2026-12-20' },
    { title: 'Сегодняшнее', scheduledOn: '2026-12-22' },
  ])
  await press('Просроченные, открытых: 1')
  expect(screen.getByRole('button', { name: 'Просроченные, открытых: 1' })).toBeCollapsed()
  expect(rows()).toEqual(['Сегодняшнее'])
  await press('Просроченные, открытых: 1')
  expect(rows()).toEqual(['Прошлое', 'Сегодняшнее'])

  // A task added to a folded group shows at once.
  await press('Входящие, открытых: 1')
  expect(rows()).toEqual(['Прошлое'])
  await addTask('Новое', 'Входящие · Сегодня')
  expect(rows()).toEqual(['Прошлое', 'Сегодняшнее', 'Новое'])
})

/** «＋» opens the create sheet, which tells where the task goes; «Готово» adds it. */
async function addTask(title: string, where: string) {
  await press('Новая задача')
  expect(screen.getByText(where)).toBeVisible()
  await act(() => fireEvent.changeText(screen.getByLabelText('Название'), title))
  await press('Готово')
  expect(screen.queryByLabelText('Название')).toBeNull()
}

test('＋ in Tomorrow plans the task for tomorrow and the list shows it', async () => {
  await openLists([{ title: 'Без даты' }])
  await showList('Завтра')
  expect(screen.getByText('На завтра задач нет')).toBeVisible()
  expect(screen.getByText('Добавьте задачу кнопкой ＋')).toBeVisible()
  await addTask('Провести ревью', 'Входящие · Завтра')
  expect(heading()).toHaveTextContent('Завтра')
  expect(rows()).toEqual(['Провести ревью'])
  expect(screen.getByRole('button', { name: 'Провести ревью, Завтра' })).toBeVisible()
  expect(device.files.get('guest')).toContainEqual(
    expect.objectContaining({ title: 'Провести ревью', scheduledOn: '2026-12-23' }),
  )
})

test('＋ in the next 7 days adds a task without a day and opens «Входящие», which shows it', async () => {
  await openLists([{ title: 'Сегодняшнее', scheduledOn: '2026-12-22' }])
  await showList(/^Следующие 7 дней/)
  await addTask('Когда-нибудь', 'Входящие · Без даты')
  expect(heading()).toHaveTextContent('Входящие')
  expect(rows()).toEqual(['Сегодняшнее', 'Когда-нибудь'])
  expect(device.files.get('guest')).toContainEqual(
    expect.objectContaining({ title: 'Когда-нибудь', scheduledOn: null }),
  )
  await press('Списки и проекты')
  expect(screen.getByRole('button', { name: 'Входящие, открытых: 2' })).toBeSelected()
  await press('Сегодня, открытых: 1')
  expect(rows()).toEqual(['Сегодняшнее'])
})

test('＋ in «Все задачи» and «Входящие» adds a task without a day, which both show', async () => {
  await openLists([
    { title: 'Когда-нибудь' },
    { title: 'Завтрашнее', scheduledOn: '2026-12-23' },
    { title: 'Прошлое', scheduledOn: '2026-12-20', plannedTime: 540 },
    { title: 'Сделанное', scheduledOn: '2026-12-22', completed: true },
  ])
  await showList('Все задачи, открытых: 3')
  expect(heading()).toHaveTextContent('Все задачи')
  await addTask('Из всех задач', 'Входящие · Без даты')
  expect(heading()).toHaveTextContent('Все задачи')
  const all = within(screen.getByLabelText('Все задачи'))
  expect(all.getByRole('button', { name: 'Входящие, открытых: 4' })).toBeExpanded()
  // Only the open tasks, the ones without a day last and without a day in their row.
  expect(rows()).toEqual(['Прошлое', 'Завтрашнее', 'Когда-нибудь', 'Из всех задач'])
  expect(screen.getByRole('button', { name: 'Из всех задач' })).toBeVisible()

  await showList('Входящие, открытых: 4')
  await addTask('Из входящих', 'Входящие · Без даты')
  expect(within(screen.getByLabelText('Входящие задачи')).getByText('Из входящих')).toBeVisible()
  expect(rows()).toEqual(['Прошлое', 'Завтрашнее', 'Когда-нибудь', 'Из всех задач', 'Из входящих'])
  expect(device.files.get('guest')!.slice(-2)).toEqual([
    expect.objectContaining({ title: 'Из всех задач', scheduledOn: null }),
    expect.objectContaining({ title: 'Из входящих', scheduledOn: null }),
  ])

  // The lists by days do not get them, today or later, and they are never overdue.
  await showList('Сегодня, открытых: 1')
  expect(rows()).toEqual(['Прошлое', 'Сделанное, выполнено'])
  await showList('Следующие 7 дней, открытых: 1')
  expect(rows()).toEqual(['Сделанное, выполнено', 'Завтрашнее'])
  await comeBack(new Date(2026, 11, 24, 8, 0))
  await showList('Сегодня, открытых: 2')
  expect(rows()).toEqual(['Прошлое', 'Завтрашнее'])
})

test('«Выполненные» lists the last marked first, and unmarking returns a task to its lists', async () => {
  await openLists([
    { title: 'Без даты' },
    { title: 'Сегодняшнее', scheduledOn: '2026-12-22' },
    {
      title: 'Давно сделанное',
      scheduledOn: '2026-12-01',
      completed: true,
      completedAt: new Date(2026, 11, 1, 15, 0).toISOString(),
    },
  ])
  await showList('Все задачи, открытых: 2')
  await tick('Без даты')
  expect(rows()).toEqual(['Сегодняшнее'])
  await act(() => jest.advanceTimersByTime(60_000))
  await tick('Сегодняшнее')
  expect(screen.getByText('Здесь пока пусто')).toBeVisible()

  await showList('Выполненные')
  expect(heading()).toHaveTextContent('Выполненные')
  expect(within(screen.getByLabelText('Выполненные задачи')).getAllByRole('checkbox')).toHaveLength(
    3,
  )
  expect(rows()).toEqual([
    'Сегодняшнее, выполнено',
    'Без даты, выполнено',
    'Давно сделанное, выполнено',
  ])
  // The rows tell when each was marked instead of its planned day, which the details keep.
  expect(screen.getByText('Выполнено сегодня, 10:01')).toBeVisible()
  expect(screen.getByText('Выполнено сегодня, 10:00')).toBeVisible()
  expect(screen.getByText('Выполнено 1 дек., 15:00')).toBeVisible()
  await press('Давно сделанное, Выполнено 1 дек., 15:00')
  expect(screen.getByRole('button', { name: '1 дек.' })).toBeVisible()
  await press('Назад')
  // Tasks are not added there.
  expect(screen.queryByRole('button', { name: 'Новая задача' })).toBeNull()

  await tick('Без даты, выполнено')
  await tick('Сегодняшнее, выполнено')
  expect(rows()).toEqual(['Давно сделанное, выполнено'])
  await tick('Давно сделанное, выполнено')
  expect(screen.getByText('Нет выполненных задач')).toBeVisible()
  await showList('Входящие, открытых: 3')
  expect(rows()).toEqual(['Давно сделанное', 'Сегодняшнее', 'Без даты'])
  expect(screen.getByRole('button', { name: 'Новая задача' })).toBeVisible()
  await showList('Сегодня, открытых: 2')
  expect(rows()).toEqual(['Давно сделанное', 'Сегодняшнее'])
})

test('closing the create sheet while the task is written does not lose it', async () => {
  await openLists()
  await showList('Следующие 7 дней')
  await press('Новая задача')
  await act(() => fireEvent.changeText(screen.getByLabelText('Название'), 'Когда-нибудь'))
  let written = () => {}
  device.writing = new Promise((resolve) => (written = resolve))
  await press('Готово')
  await press('Назад')
  expect(heading()).toHaveTextContent('Следующие 7 дней')
  await act(async () => written())
  expect(heading()).toHaveTextContent('Входящие')
  expect(rows()).toEqual(['Когда-нибудь'])
})

test('a task written after another list was opened stays in that list if it shows it', async () => {
  await openLists()
  await showList('Следующие 7 дней')
  await press('Новая задача')
  await act(() => fireEvent.changeText(screen.getByLabelText('Название'), 'Когда-нибудь'))
  let written = () => {}
  device.writing = new Promise((resolve) => (written = resolve))
  await press('Готово')
  await press('Назад')
  await showList('Все задачи')
  await act(async () => written())
  expect(heading()).toHaveTextContent('Все задачи')
  expect(rows()).toEqual(['Когда-нибудь'])
})

/** The app comes back from the background, where its timers did not run. */
async function comeBack(now: Date) {
  jest.setSystemTime(now)
  await act(() => {
    for (const listener of appStateListeners) listener('background')
    for (const listener of appStateListeners) listener('active')
  })
}

test('the lists move on to the new day when the app comes back after midnight', async () => {
  await openLists([
    { title: 'Не сделано', scheduledOn: '2026-12-22' },
    { title: 'Сделано', scheduledOn: '2026-12-22', completed: true },
    { title: 'На среду', scheduledOn: '2026-12-23' },
    { title: 'На четверг', scheduledOn: '2026-12-24' },
    { title: 'На вторник', scheduledOn: '2026-12-29' },
  ])
  expect(rows()).toEqual(['Не сделано', 'Сделано, выполнено'])

  await comeBack(new Date(2026, 11, 23, 8, 0))
  expect(screen.getByText('среда, 23 декабря')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Просроченные, открытых: 1' })).toBeVisible()
  expect(screen.getByText('22 дек.')).toBeVisible()
  expect(rows()).toEqual(['Не сделано', 'На среду'])
  // ＋ follows the day too.
  await addTask('Новое', 'Входящие · Сегодня')
  expect(device.files.get('guest')).toContainEqual(
    expect.objectContaining({ title: 'Новое', scheduledOn: '2026-12-23' }),
  )

  await showList('Завтра, открытых: 1')
  expect(rows()).toEqual(['На четверг'])
  await showList('Следующие 7 дней, открытых: 4')
  expect(rows()).toEqual(['На среду', 'Новое', 'На четверг', 'На вторник'])

  // The open list moves on as well.
  await comeBack(new Date(2026, 11, 24, 8, 0))
  expect(rows()).toEqual(['На четверг', 'На вторник'])
})

test('the lists move on at midnight while the app is open', async () => {
  await openLists([
    { title: 'Не сделано', scheduledOn: '2026-12-22' },
    { title: 'На среду', scheduledOn: '2026-12-23' },
  ])
  await act(() => jest.advanceTimersByTime(13 * 60 * 60_000))
  expect(rows()).toEqual(['Не сделано'])
  await act(() => jest.advanceTimersByTime(60 * 60_000 + 1000))
  expect(screen.getByText('среда, 23 декабря')).toBeVisible()
  expect(rows()).toEqual(['Не сделано', 'На среду'])
})

test('the lists follow a change of the time zone, which Hermes hides from Date', async () => {
  await openLists([
    { title: 'Не сделано', scheduledOn: '2026-12-22' },
    { title: 'На среду', scheduledOn: '2026-12-23' },
  ])
  // Late in the evening the phone is far to the east, where it is already Wednesday; only the
  // locale functions tell so.
  jest.setSystemTime(new Date(2026, 11, 22, 20, 0))
  const format = Date.prototype.toLocaleDateString
  jest.spyOn(Date.prototype, 'toLocaleDateString').mockImplementation(function (
    this: Date,
    locales,
    options,
  ) {
    return format.call(this, locales, { timeZone: 'Pacific/Kiritimati', ...options })
  })
  await act(() => jest.advanceTimersByTime(60_000))
  expect(screen.getByText('среда, 23 декабря')).toBeVisible()
  expect(rows()).toEqual(['Не сделано', 'На среду'])
})

test('a task without a day has no time until it gets one', async () => {
  await openLists([{ title: 'Сегодняшнее', scheduledOn: '2026-12-22' }])
  await showList(/^Следующие 7 дней/)
  await addTask('Когда-нибудь', 'Входящие · Без даты')
  await press('Когда-нибудь')
  await press('Без даты')
  expect(screen.getByText('Время можно задать только задаче с датой.')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Время, Не задано' })).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Готово' })).toBeDisabled()
})

test('the system back closes the drawer and the details', async () => {
  await openLists([{ title: 'Прошлое', scheduledOn: '2026-12-20' }])
  await press('Списки и проекты')
  await act(() =>
    fireEvent(screen.getByRole('header', { name: 'Списки и проекты' }), 'requestClose'),
  )
  expect(screen.queryByRole('header', { name: 'Списки и проекты' })).toBeNull()

  await press('Прошлое, 20 дек.')
  expect(screen.getByRole('button', { name: '20 дек.' })).toBeVisible()
  await act(() => fireEvent(screen.getByRole('header', { name: 'Детали задачи' }), 'requestClose'))
  expect(screen.queryByText('Детали задачи')).toBeNull()

  // Marking an overdue task in its details closes them: it leaves Today, and coming back it
  // must not open them again.
  await press('Прошлое, 20 дек.')
  await press('Выполнить')
  expect(screen.queryByText('Детали задачи')).toBeNull()
  expect(screen.getByText('На сегодня задач нет')).toBeVisible()
  const guest = device.files.get('guest')!
  device.files.set(
    'guest',
    guest.map((task) => ({ ...task, completed: false })),
  )
  await act(() => device.spaces.at(-1)!.publish())
  expect(rows()).toEqual(['Прошлое'])
  expect(screen.queryByText('Детали задачи')).toBeNull()
})

test('a restart returns to the last list with the drawer and the details closed', async () => {
  await openLists([
    { title: 'Без даты' },
    { title: 'Сегодняшнее', scheduledOn: '2026-12-22' },
    { title: 'На среду', scheduledOn: '2026-12-23' },
  ])
  // The first run opens Today.
  expect(heading()).toHaveTextContent('Сегодня')
  await showList('Входящие, открытых: 3')
  await press('Без даты')
  expect(screen.getByText('Детали задачи')).toBeVisible()
  await restartApp()
  expect(heading()).toHaveTextContent('Входящие')
  expect(rows()).toEqual(['Сегодняшнее', 'На среду', 'Без даты'])
  expect(screen.queryByText('Детали задачи')).toBeNull()

  // «Входящие» that ＋ opened is the last list as well.
  await showList('Следующие 7 дней, открытых: 2')
  await addTask('Когда-нибудь', 'Входящие · Без даты')
  await press('Списки и проекты')
  await restartApp()
  expect(heading()).toHaveTextContent('Входящие')
  expect(screen.queryByText('Списки и проекты')).toBeNull()

  // Today comes back as the current day, not the one it was left on.
  await showList('Сегодня, открытых: 1')
  jest.setSystemTime(new Date(2026, 11, 23, 8, 0))
  await restartApp()
  expect(heading()).toHaveTextContent('Сегодня')
  expect(screen.getByText('среда, 23 декабря')).toBeVisible()
  expect(rows()).toEqual(['Сегодняшнее', 'На среду'])
})

test('an empty storage reads differently from an empty list', async () => {
  await openLists()
  for (const list of ['Все задачи', 'Сегодня', 'Завтра', 'Следующие 7 дней', 'Входящие']) {
    await showList(list)
    expect(screen.getByText('Задач пока нет')).toBeVisible()
    expect(screen.getByText('Добавьте первую задачу кнопкой ＋')).toBeVisible()
  }
  await showList('Выполненные')
  expect(screen.getByText('Нет выполненных задач')).toBeVisible()
  expect(screen.queryByText('Добавьте первую задачу кнопкой ＋')).toBeNull()

  // A completed task is a task: the lists are empty, the storage is not.
  await showList('Завтра')
  await addTask('Провести ревью', 'Входящие · Завтра')
  await tick('Провести ревью')
  await showList('Сегодня')
  expect(screen.getByText('На сегодня задач нет')).toBeVisible()
  expect(screen.getByText('Добавьте задачу кнопкой ＋')).toBeVisible()
  for (const list of ['Все задачи', 'Входящие']) {
    await showList(list)
    expect(screen.getByText('Здесь пока пусто')).toBeVisible()
    expect(screen.queryByText(/кнопкой ＋/)).toBeNull()
  }
})

/** Keeps the failures a test causes out of its output. */
const silenceErrors = () => jest.spyOn(console, 'error').mockImplementation(() => {})

test('«Повторить» opens the last list once the file can be opened again', async () => {
  await openLists([{ title: 'Без даты' }, { title: 'На среду', scheduledOn: '2026-12-23' }])
  await showList('Входящие, открытых: 2')
  silenceErrors()
  device.failOpening = true
  await restartApp()
  expect(screen.getByRole('alert')).toHaveTextContent('Не удалось открыть задачи')
  expect(screen.queryByText('Задач пока нет')).toBeNull()
  expect(screen.queryByRole('checkbox')).toBeNull()
  // A task could not be written either, and its title would be lost.
  expect(screen.queryByRole('button', { name: 'Новая задача' })).toBeNull()

  await press('Повторить')
  expect(screen.getByRole('alert')).toHaveTextContent('Не удалось открыть задачи')
  device.failOpening = false
  await press('Повторить')
  expect(screen.queryByRole('alert')).toBeNull()
  expect(heading()).toHaveTextContent('Входящие')
  expect(rows()).toEqual(['На среду', 'Без даты'])
  expect(device.spaces.filter(({ closed }) => !closed)).toHaveLength(1)

  // Everything works again, the kept place too.
  await addTask('Новое', 'Входящие · Без даты')
  expect(rows()).toEqual(['На среду', 'Без даты', 'Новое'])
  await showList('Завтра, открытых: 1')
  await restartApp()
  expect(heading()).toHaveTextContent('Завтра')
})

test('a list chosen while the file could not be opened stays after «Повторить»', async () => {
  await openLists([{ title: 'На среду', scheduledOn: '2026-12-23' }])
  await showList('Входящие, открытых: 1')
  silenceErrors()
  device.failOpening = true
  await restartApp()
  await showList('Завтра')
  expect(screen.getByRole('alert')).toHaveTextContent('Не удалось открыть задачи')
  device.failOpening = false
  await press('Повторить')
  expect(heading()).toHaveTextContent('Завтра')
  expect(rows()).toEqual(['На среду'])
  await restartApp()
  expect(heading()).toHaveTextContent('Завтра')
})

test('a place that cannot be kept is no error of the tasks', async () => {
  await openLists([{ title: 'На среду', scheduledOn: '2026-12-23' }])
  silenceErrors()
  device.failPlaces = true
  await showList('Завтра, открытых: 1')
  expect(screen.queryByRole('alert')).toBeNull()
  expect(rows()).toEqual(['На среду'])
  device.failPlaces = false
  await showList('Входящие, открытых: 1')
  await restartApp()
  expect(heading()).toHaveTextContent('Входящие')
})
