import { dayTasksLabel } from '@steady/task-sync/calendar'
import { act, fireEvent, screen, within } from '@testing-library/react-native'
import { AccessibilityInfo, AppState, type AppStateStatus } from 'react-native'
import { accountStore } from '@/modules/account'
import { goBack } from './fake-phone'
import { device, fakeSpace } from './fake-task-space'
import {
  aProject,
  expectPlace,
  openLists,
  press,
  pressBack,
  restartApp,
  showList,
  stopApp,
  underSheets,
} from './task-page'

// Expo's Jest preset loads CommonJS. Exercise the same MobX store through its Node entry.
jest.mock('mobx', () => jest.requireActual('mobx/dist/index.js'))
jest.mock('mobx-react-lite', () => jest.requireActual('mobx-react-lite/dist/index.js'))
jest.mock('expo-router', () => ({ router: { push: jest.fn() }, usePathname: () => '/' }))
// Nobody is signed in: the calendar of the guest follows the same rules as an account's.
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

const mockReveal = jest.fn()
jest.mock('@/shared/lib/reveal', () => {
  const actual = jest.requireActual<typeof import('@/shared/lib/reveal')>('@/shared/lib/reveal')
  return {
    ...actual,
    useContentReveal: (...of: Parameters<typeof actual.useContentReveal>) => ({
      ...actual.useContentReveal(...of),
      reveal: mockReveal,
    }),
  }
})

// How often a day is drawn shows in how often it is named.
jest.mock('@steady/task-sync/calendar', () => {
  const calendar = jest.requireActual<typeof import('@steady/task-sync/calendar')>(
    '@steady/task-sync/calendar',
  )
  return { ...calendar, dayTasksLabel: jest.fn(calendar.dayTasksLabel) }
})

const appStateListeners = new Set<(state: AppStateStatus) => void>()
let announced: jest.SpyInstance

beforeEach(async () => {
  // Wednesday, 23 December 2026, in the time zone of the device.
  jest.useFakeTimers({ now: new Date(2026, 11, 23, 10, 0) })
  device.reset()
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_, listener) => {
    appStateListeners.add(listener as (state: AppStateStatus) => void)
    return {
      remove: () => appStateListeners.delete(listener as (state: AppStateStatus) => void),
    } as ReturnType<typeof AppState.addEventListener>
  })
  announced = jest.spyOn(AccessibilityInfo, 'announceForAccessibilityWithOptions')
  await accountStore.restore()
})

afterEach(() => {
  stopApp()
  jest.restoreAllMocks()
  jest.useRealTimers()
})

const daily = {
  taskId: '6f0f4f0e-2d6c-4c0e-9b57-0d6a2f6b3a11',
  rule: [{ from: '2026-12-01', repeat: { kind: 'daily' as const }, time: null }],
}
const weekly = {
  taskId: '6f0f4f0e-2d6c-4c0e-9b57-0d6a2f6b3a12',
  rule: [{ from: '2026-12-14', repeat: { kind: 'weekly' as const }, time: null }],
}

async function openCalendar(...input: Parameters<typeof openLists>) {
  await openLists(...input)
  await press('Календарь')
}
/** The user takes longer than the rows need to come to rest after one of them left. */
const wait = () => jest.setSystemTime(Date.now() + 1000)
const month = () => screen.getByRole('header', { name: /^[А-Я][а-я]+ \d{4}$/ })
const day = (id: string) => screen.getByTestId('calendar-day-' + id)
const chooseDay = (id: string) => act(() => fireEvent.press(day(id)))
const dayTitle = () => screen.getByTestId('calendar-day-title')
const dayRows = () => within(screen.getByTestId('calendar-agenda'))
const mark = (name: string) =>
  act(() => fireEvent.press(dayRows().getByRole('checkbox', { name: new RegExp('^' + name) })))
async function addTask(title: string) {
  await act(() => fireEvent.press(screen.getByTestId('new-task')))
  await act(() => fireEvent.changeText(screen.getByTestId('new-task-title'), title))
  await act(() => fireEvent.press(screen.getByTestId('create-task')))
}
async function moveTo(preset: string) {
  await act(() => fireEvent.press(screen.getByTestId('schedule-chip')))
  await act(() => fireEvent.press(screen.getAllByText(preset).at(-1)!))
  await act(() => fireEvent.press(screen.getByTestId('save-schedule')))
}

test('the month tells the tasks of each day and shows those of the chosen one', async () => {
  await openCalendar(
    [
      { title: 'Лендинг', scheduledOn: '2026-12-23', project: aProject('Студия') },
      { title: 'Врач', scheduledOn: '2026-12-24', plannedTime: 540 },
      { title: 'Банк', scheduledOn: '2026-12-24' },
      { title: 'Удалённое', scheduledOn: '2026-12-24', deletedAt: '2026-12-20T10:00:00Z' },
    ],
    [aProject('Студия', { color: 'studio' })],
  )
  expect(month()).toHaveTextContent('Декабрь 2026')
  expect(dayTitle()).toHaveAccessibleName('Сегодня, 23 декабря, среда')
  expect(day('2026-12-23')).toBeSelected()
  expect(day('2026-12-23')).toHaveAccessibleName('Задачи на 23 декабря: 1 задача, среда, сегодня')
  // No heading tells the project of a dot, so the row names it.
  expect(dayRows().getByRole('button', { name: 'Лендинг, Сегодня, Студия' })).toBeVisible()
  expect(day('2026-12-25')).toHaveAccessibleName('Задачи на 25 декабря: нет, пятница')
  await chooseDay('2026-12-24')
  expect(day('2026-12-24')).toBeSelected()
  expect(day('2026-12-24')).toHaveAccessibleName('Задачи на 24 декабря: 2 задачи, четверг')
  expect(dayTitle()).toHaveTextContent('24 дек.Четверг')
  expect(dayRows().getAllByTestId('task-title')).toHaveLength(2)
  expect(dayRows().queryByText('Удалённое')).toBeNull()
  await chooseDay('2026-12-25')
  expect(dayRows().getByText('На этот день задач нет')).toBeVisible()
  // A tap on a day only chooses it.
  expect(screen.queryByTestId('new-task-title')).toBeNull()
})

test('a mark in the calendar shows in the list, and the other way round', async () => {
  await openCalendar([{ title: 'Врач', scheduledOn: '2026-12-23' }])
  await mark('Врач')
  expect(dayRows().getByText('На этот день задач нет')).toBeVisible()
  await press('Вид календаря')
  await act(() => fireEvent.press(screen.getByRole('checkbox', { name: 'Показывать выполненные' })))
  expect(dayRows().getByRole('checkbox', { name: 'Врач, выполнено' })).toBeChecked()
  await press('Задачи')
  const inList = screen.getByRole('checkbox', { name: 'Врач, выполнено' })
  await act(() => fireEvent.press(inList))
  await press('Календарь')
  expect(dayRows().getByRole('checkbox', { name: 'Врач' })).not.toBeChecked()
})

test('the system back closes the details over the calendar and only then leaves it', async () => {
  await openCalendar([{ title: 'Врач', scheduledOn: '2026-12-23' }])
  await act(() => fireEvent.press(dayRows().getByRole('button', { name: /^Врач/ })))
  await pressBack()
  expect(screen.queryByRole('header', { name: 'Детали задачи' })).toBeNull()
  expect(dayRows().getByText('Врач')).toBeVisible()
  await pressBack()
  expect(screen.queryByTestId('calendar-agenda')).toBeNull()
  expect(screen.getByRole('header', { name: 'Сегодня' })).toBeVisible()
})

test('a module shown again shows no tasks as they were before what changed meanwhile', async () => {
  await openCalendar([{ title: 'Врач', scheduledOn: '2026-12-23' }])
  await mark('Врач')
  device.holdLists = true
  await press('Задачи')
  // The list is followed under the calendar too, so it has nothing to wait for.
  expect(screen.getByRole('checkbox', { name: 'Врач, выполнено' })).toBeVisible()
  device.holdLists = false
  await act(() => fireEvent.press(screen.getByRole('checkbox', { name: 'Врач, выполнено' })))
  device.holdLists = true
  await press('Календарь')
  expect(screen.getByText('На этот день задач нет')).not.toBeVisible()
  // Which days the month has does not depend on the tasks.
  expect(month()).toBeVisible()
  expect(day('2026-12-23')).toBeVisible()
  expect(day('2026-12-23')).toHaveAccessibleName('Задачи на 23 декабря, среда, сегодня')
  await press('Следующий месяц')
  expect(month()).toHaveTextContent('Январь 2027')
  await press('Сегодня')
  device.holdLists = false
  await act(() => jest.advanceTimersByTime(200))
  expect(dayRows().getByRole('checkbox', { name: 'Врач' })).toBeVisible()
})

test('a repeating task has each of its days, and a missed one is marked on its own day', async () => {
  await openCalendar([{ title: 'Прогулка', ...daily }])
  for (const each of ['2026-12-01', '2026-12-20', '2026-12-31', '2027-01-03'])
    expect(day(each)).toHaveAccessibleName(/: 1 задача/)
  expect(day('2026-11-30')).toHaveAccessibleName(/: нет/)
  await chooseDay('2026-12-20')
  expect(dayRows().getByRole('checkbox', { name: 'Прогулка' })).not.toBeChecked()
  await mark('Прогулка')
  expect(day('2026-12-20')).toHaveAccessibleName(/: нет/)
  expect(day('2026-12-21')).toHaveAccessibleName(/: 1 задача/)
  await press('Задачи')
  await showList(/^Выполненные/)
  expect(screen.getAllByText('Прогулка')).toHaveLength(1)
  await showList(/^Сегодня/)
  expect(screen.queryByText('Просроченные')).toBeNull()
  expect(screen.getByRole('checkbox', { name: 'Прогулка' })).not.toBeChecked()
})

test('a second quick tap does not mark the row that came to the place of the first', async () => {
  await openCalendar([
    { title: 'Врач', scheduledOn: '2026-12-23' },
    { title: 'Банк', scheduledOn: '2026-12-23' },
  ])
  await mark('Банк')
  await mark('Врач')
  expect(dayRows().getByRole('checkbox', { name: 'Врач' })).toBeVisible()
  wait()
  await mark('Врач')
  expect(dayRows().queryByRole('checkbox')).toBeNull()
})

test('the arrows turn the months with the chosen day, and «Сегодня» comes back', async () => {
  jest.setSystemTime(new Date(2027, 0, 31, 10, 0))
  await openCalendar([{ title: 'Отчёт', scheduledOn: '2027-02-28' }])
  expect(screen.getAllByTestId(/^calendar-day-2/)).toHaveLength(35)
  await press('Следующий месяц')
  // February 2027 is four whole weeks and has no 31st.
  expect(month()).toHaveTextContent('Февраль 2027')
  expect(announced).toHaveBeenLastCalledWith('Февраль 2027', { queue: true })
  expect(screen.getAllByTestId(/^calendar-day-2/)).toHaveLength(28)
  expect(day('2027-02-28')).toBeSelected()
  expect(dayRows().getByText('Отчёт')).toBeVisible()
  await press('Следующий месяц')
  // The arrows remember the 31st they began from, and a day chosen meanwhile takes its place.
  expect(day('2027-03-31')).toBeSelected()
  await press('Предыдущий месяц')
  await chooseDay('2027-02-28')
  await press('Следующий месяц')
  expect(day('2027-03-28')).toBeSelected()
  await press('Сегодня')
  expect(month()).toHaveTextContent('Январь 2027')
  expect(day('2027-01-31')).toBeSelected()
  await press('Предыдущий месяц')
  expect(month()).toHaveTextContent('Декабрь 2026')
  expect(day('2026-12-31')).toHaveAccessibleName('Задачи на 31 декабря 2026: нет, четверг')
  // A day of the month beside it goes there.
  await chooseDay('2027-01-01')
  expect(month()).toHaveTextContent('Январь 2027')
})

test('«＋» adds a task to the chosen day and offers to undo it', async () => {
  await openCalendar([{ title: 'Врач', scheduledOn: '2026-12-23' }])
  await chooseDay('2026-12-28')
  expect(screen.getByTestId('new-task')).toHaveAccessibleName('Добавить задачу на 28 декабря')
  await act(() => fireEvent.press(screen.getByTestId('new-task')))
  expectPlace('Входящие', '28 дек.')
  await act(() => fireEvent.changeText(screen.getByTestId('new-task-title'), 'Банк'))
  await act(() => fireEvent.press(screen.getByTestId('create-task')))
  expect(dayRows().getByText('Банк')).toBeVisible()
  expect(day('2026-12-28')).toBeSelected()
  expect(screen.getByText('Задача создана')).toBeVisible()
  await press('Отменить')
  expect(dayRows().queryByText('Банк')).toBeNull()
})

test('a task just added is brought into view once, as soon as its row is there', async () => {
  await openCalendar([{ title: 'Врач', scheduledOn: '2026-12-23' }])
  mockReveal.mockClear()
  // The day is read anew later than the task is written.
  device.holdLists = true
  await addTask('Аптека')
  expect(mockReveal).not.toHaveBeenCalled()
  device.holdLists = false
  await act(() => device.spaces.at(-1)!.publish())
  expect(dayRows().getByText('Аптека')).toBeVisible()
  expect(mockReveal).toHaveBeenCalledTimes(1)
  await chooseDay('2026-12-24')
  await chooseDay('2026-12-23')
  expect(mockReveal).toHaveBeenCalledTimes(1)
})

test('the full form starts with the chosen day, and the calendar follows another one', async () => {
  await openCalendar([])
  await chooseDay('2026-12-28')
  await act(() => fireEvent.press(screen.getByTestId('new-task')))
  await act(() => fireEvent.changeText(screen.getByTestId('new-task-title'), 'Банк'))
  await act(() => fireEvent.press(screen.getByTestId('full-form')))
  expect(screen.getByTestId('schedule-chip')).toHaveTextContent(/28 дек\./)
  await moveTo('Завтра')
  await act(() => fireEvent.press(screen.getByTestId('create-from-draft')))
  expect(screen.getByRole('header', { name: 'Детали задачи' })).toBeVisible()
  await press('Назад')
  expect(day('2026-12-24')).toBeSelected()
  expect(dayRows().getByText('Банк')).toBeVisible()
})

test('a restart returns to the module, the month and the day, and to today without a choice', async () => {
  await openCalendar([{ title: 'Врач', scheduledOn: '2027-01-05' }])
  await press('Следующий месяц')
  await chooseDay('2027-01-05')
  await act(() => fireEvent.press(dayRows().getByTestId('task-title')))
  await restartApp()
  expect(screen.queryByRole('header', { name: 'Детали задачи' })).toBeNull()
  expect(month()).toHaveTextContent('Январь 2027')
  expect(day('2027-01-05')).toBeSelected()
  expect(dayRows().getByText('Врач')).toBeVisible()
  await press('Сегодня')
  jest.setSystemTime(new Date(2027, 0, 5, 9, 0))
  await restartApp()
  expect(dayTitle()).toHaveAccessibleName('Сегодня, 5 января, вторник')
})

test('midnight and a return from the background move today', async () => {
  jest.setSystemTime(new Date(2026, 11, 31, 23, 59, 30))
  await openCalendar([
    { title: 'Ёлка', scheduledOn: '2026-12-31' },
    { title: 'Гости', scheduledOn: '2027-01-01' },
  ])
  expect(dayRows().getByText('Ёлка')).toBeVisible()
  await act(() => jest.advanceTimersByTime(61_000))
  expect(month()).toHaveTextContent('Январь 2027')
  expect(dayRows().getByText('Гости')).toBeVisible()
  // A day the user chose stays while today goes on.
  await chooseDay('2027-01-01')
  await chooseDay('2027-01-02')
  await act(() => {
    jest.setSystemTime(new Date(2027, 0, 4, 9, 0))
    for (const listener of appStateListeners) listener('active')
  })
  expect(day('2027-01-02')).toBeSelected()
  expect(day('2027-01-04')).toHaveAccessibleName(/, сегодня$/)
})

test('a file that cannot be read is no empty month', async () => {
  const report = jest.spyOn(console, 'error').mockImplementation(() => {})
  await openCalendar([])
  expect(dayRows().getByText('На этот день задач нет')).toBeVisible()
  await act(() => device.spaces.at(-1)!.fail())
  expect(screen.getByText('Не удалось открыть задачи')).toBeVisible()
  expect(screen.queryByTestId('calendar-agenda')).toBeNull()
  expect(screen.queryByTestId('calendar-day-2026-12-23')).toBeNull()
  await press('Повторить')
  expect(dayRows().getByText('На этот день задач нет')).toBeVisible()
  expect(report).toHaveBeenCalled()
})

test('the modules keep their state, and the system back leaves the calendar for the tasks', async () => {
  await openLists([
    { title: 'Врач', scheduledOn: '2026-12-23' },
    { title: 'Прошлое', scheduledOn: '2026-12-20' },
  ])
  // The system back is the one of the phone, which leaves the app.
  expect(goBack()).toBe(false)
  await press(/^Просроченные/)
  expect(screen.queryByText('Прошлое')).toBeNull()
  await press('Календарь')
  expect(screen.queryByText('Просроченные')).toBeNull()
  await chooseDay('2026-12-20')
  expect(dayRows().getByText('Прошлое')).toBeVisible()
  await pressBack()
  expect(screen.getByRole('button', { name: 'Задачи' })).toBeSelected()
  expect(screen.getByText('Просроченные')).toBeVisible()
  expect(screen.queryByText('Прошлое')).toBeNull()
  // The system back is the one of the phone, which leaves the app.
  expect(goBack()).toBe(false)
  await press('Календарь')
  expect(day('2026-12-20')).toBeSelected()
})

test('the drawer opens a list from the calendar, and the search its result over it', async () => {
  await openCalendar([{ title: 'Позвонить', scheduledOn: '2027-03-05' }])
  await act(() => fireEvent.press(screen.getByTestId('open-search')))
  await act(() => fireEvent.changeText(screen.getByTestId('search-query'), 'позв'))
  expect(screen.queryByTestId('search-everywhere')).toBeNull()
  await act(() => fireEvent.press(screen.getByTestId('search-result')))
  expect(screen.getByRole('header', { name: 'Детали задачи' })).toBeVisible()
  await press('Назад')
  expect(month()).toHaveTextContent('Декабрь 2026')
  expect(screen.queryByRole('header', { name: 'Детали задачи' })).toBeNull()
  await showList(/^Все задачи/)
  expect(screen.getByRole('header', { name: 'Все задачи' })).toBeVisible()
  expect(screen.getByRole('button', { name: 'Задачи' })).toBeSelected()
})

const undated = () => screen.queryByRole('button', { name: /^Без даты, открытых/ })
const thisWeek = () => screen.queryByRole('button', { name: /^На этой неделе · день не выбран/ })

test('the tasks without a day are under every month, folded as the user left them', async () => {
  await openCalendar([
    { title: 'Идеи' },
    { title: 'Сделано', completed: true },
    { title: 'Итоги', ...weekly },
  ])
  expect(undated()).toHaveAccessibleName('Без даты, открытых: 1')
  expect(thisWeek()).toHaveAccessibleName('На этой неделе · день не выбран, открытых: 1')
  // The week is of no day.
  for (const each of screen.getAllByTestId(/^calendar-day-2/))
    expect(each).toHaveAccessibleName(/: нет/)
  await press('Следующий месяц')
  expect(screen.getByRole('button', { name: 'Идеи' })).toBeVisible()
  expect(
    screen.getByRole('button', { name: 'Итоги, Эта неделя · день не выбран, Раз в неделю' }),
  ).toBeVisible()
  await act(() => fireEvent.press(undated()!))
  expect(screen.queryByText('Идеи')).toBeNull()
  await restartApp()
  expect(screen.queryByText('Идеи')).toBeNull()
  expect(screen.getByText('Итоги')).toBeVisible()
  // A new task without a day unfolds its group.
  await act(() => fireEvent.press(screen.getByTestId('new-task')))
  await act(() => fireEvent.press(screen.getByTestId('full-form')))
  await act(() => fireEvent.changeText(screen.getByTestId('new-task-title'), 'Мысли'))
  await act(() => fireEvent.press(screen.getByTestId('schedule-chip')))
  await press('Убрать дату')
  await act(() => fireEvent.press(screen.getByTestId('save-schedule')))
  await act(() => fireEvent.press(screen.getByTestId('create-from-draft')))
  await press('Назад')
  expect(screen.getByText('Мысли')).toBeVisible()
  expect(undated()).toHaveAccessibleName('Без даты, открытых: 2')
})

test('«Без даты» shows its tasks in portions, and a new one wherever it is', async () => {
  const many = Array.from({ length: 120 }, (_, index) => ({ title: 'Идея ' + (index + 1) }))
  await openCalendar(many)
  expect(undated()).toHaveAccessibleName('Без даты, открытых: 120')
  expect(screen.getAllByText(/^Идея/)).toHaveLength(50)
  await press('Ещё 70 задач: Без даты')
  expect(screen.getAllByText(/^Идея/)).toHaveLength(100)
  // A second quick tap marks no row that came to the place of the button.
  await act(() => fireEvent.press(screen.getByRole('checkbox', { name: 'Идея 51' })))
  expect(undated()).toHaveAccessibleName('Без даты, открытых: 120')
  await press('Ещё 20 задач: Без даты')
  expect(screen.getAllByText(/^Идея/)).toHaveLength(120)
  expect(screen.queryByTestId('more-undated')).toBeNull()
})

test('«Расписание» moves a one-off task from the group to a day and back, with an undo', async () => {
  await openCalendar([{ title: 'Идеи' }])
  await press('Идеи')
  await moveTo('Завтра')
  expect(screen.getByText('Перенесено')).toBeVisible()
  await press('Отменить')
  await press('Назад')
  expect(undated()).toHaveAccessibleName('Без даты, открытых: 1')
  await press('Идеи')
  await moveTo('Завтра')
  await press('Назад')
  expect(undated()).toHaveAccessibleName('Без даты, открытых: 0')
  expect(screen.getByText('Все задачи с датой')).toBeVisible()
  // The calendar stays on the day it was on.
  expect(day('2026-12-23')).toBeSelected()
  await chooseDay('2026-12-24')
  await act(() => fireEvent.press(dayRows().getByTestId('task-title')))
  await act(() => fireEvent.press(screen.getByTestId('schedule-chip')))
  await act(() => fireEvent.press(screen.getByTestId('schedule-time')))
  await press('18:00')
  await act(() => fireEvent.press(screen.getByTestId('save-schedule')))
  await act(() => fireEvent.press(screen.getByTestId('schedule-chip')))
  await press('Убрать дату')
  await act(() => fireEvent.press(screen.getByTestId('save-schedule')))
  expect(screen.getByText('День убран')).toBeVisible()
  // The time went away with the date and comes back with it.
  await press('Отменить')
  expect(screen.getByTestId('schedule-chip')).toHaveTextContent(/Завтра · 18:00/)
  await press('Назад')
  expect(dayRows().getByText('Идеи')).toBeVisible()
})

test('a week takes a day of the calendar and gives it back, a day of a series has no «Убрать»', async () => {
  await openCalendar([
    { title: 'Итоги', ...weekly },
    { title: 'Прогулка', ...daily },
  ])
  await press(/^Итоги/)
  await moveTo('Завтра')
  await press('Назад')
  expect(thisWeek()).toHaveAccessibleName(/открытых: 0/)
  expect(screen.getByText('Недельных дел без дня нет')).toBeVisible()
  await chooseDay('2026-12-24')
  await act(() => fireEvent.press(dayRows().getByRole('button', { name: /^Итоги/ })))
  await act(() => fireEvent.press(screen.getByTestId('schedule-chip')))
  await press('Убрать день')
  await act(() => fireEvent.press(screen.getByTestId('save-schedule')))
  await press('Назад')
  expect(thisWeek()).toHaveAccessibleName(/открытых: 1/)
  await act(() => fireEvent.press(dayRows().getByRole('button', { name: /^Прогулка/ })))
  await act(() => fireEvent.press(screen.getByTestId('schedule-chip')))
  expect(screen.getByRole('header', { name: 'Расписание' })).toBeVisible()
  expect(screen.queryByRole('button', { name: /^Убрать д/ })).toBeNull()
})

test('paging on before a month was read waits for the one the user stops at', async () => {
  await openCalendar([{ title: 'Отчёт', scheduledOn: '2027-03-23' }, { title: 'Идеи' }])
  device.holdLists = true
  await press('Следующий месяц')
  await press('Следующий месяц')
  device.holdLists = false
  await press('Следующий месяц')
  expect(month()).toHaveTextContent('Март 2027')
  // Nothing tells yet that the day has no tasks.
  expect(day('2027-03-23')).toHaveAccessibleName('Задачи на 23 марта 2027, вторник')
  expect(dayRows().queryByText('На этот день задач нет')).toBeNull()
  expect(screen.getByText('Идеи')).toBeVisible()
  await act(() => jest.advanceTimersByTime(200))
  expect(dayRows().getByText('Отчёт')).toBeVisible()
})

test('choosing a day and creating a task draw only the days that change', async () => {
  await openCalendar([{ title: 'Прогулка', ...daily }])
  const drawn = jest.mocked(dayTasksLabel)
  drawn.mockClear()
  await chooseDay('2026-12-28')
  expect(drawn.mock.calls.map(([each]) => each)).toEqual(['2026-12-23', '2026-12-28'])
  drawn.mockClear()
  await addTask('Врач')
  expect(new Set(drawn.mock.calls.map(([each]) => each))).toEqual(new Set(['2026-12-28']))
})

/** Another device changes the tasks of the file. */
const otherDevice = (change: (tasks: NonNullable<ReturnType<typeof device.files.get>>) => void) =>
  act(async () => {
    change(device.files.get('guest')!)
    device.spaces.at(-1)!.publish()
  })

test('a mark that cannot be written brings the task back, and a quick tap marks no other one', async () => {
  await openCalendar([
    { title: 'Врач', scheduledOn: '2026-12-23' },
    { title: 'Банк', scheduledOn: '2026-12-23' },
  ])
  let write = () => {}
  device.writing = new Promise((resolve) => (write = resolve))
  await mark('Врач')
  // It is done at once, before the file has it.
  expect(day('2026-12-23')).toHaveAccessibleName(/: 1 задача/)
  expect(dayRows().queryByText('Врач')).toBeNull()
  wait()
  device.failWrites = true
  await act(async () => write())
  expect(screen.getByText('Не удалось изменить отметку. Повторите попытку.')).toBeVisible()
  device.failWrites = false
  await mark('Врач')
  expect(dayRows().getByRole('checkbox', { name: 'Врач' })).not.toBeChecked()
  wait()
  await mark('Врач')
  expect(dayRows().getAllByRole('checkbox')).toHaveLength(1)
  expect(screen.queryByText('Не удалось изменить отметку. Повторите попытку.')).toBeNull()
})

test('the details stay with a task another device has done, and the days under them go on', async () => {
  await openCalendar([
    { title: 'Врач', scheduledOn: '2026-12-23' },
    { title: 'Банк', scheduledOn: '2026-12-24' },
  ])
  await act(() => fireEvent.press(dayRows().getByRole('button', { name: /^Врач/ })))
  await otherDevice(([doctor, bank]) => {
    doctor!.completed = true
    bank!.scheduledOn = '2026-12-23'
  })
  expect(screen.getByRole('header', { name: 'Детали задачи' })).toBeVisible()
  expect(screen.getByRole('button', { name: 'Выполнено' })).toBeVisible()
  const agenda = within(screen.getByTestId('calendar-agenda', underSheets))
  expect(agenda.getByText('Банк', underSheets)).toBeOnTheScreen()
  expect(agenda.queryByText('Врач', underSheets)).toBeNull()
  // One that is gone from the month takes them away.
  await otherDevice(([doctor]) => {
    doctor!.deletedAt = '2026-12-23T07:00:00.000Z'
  })
  expect(screen.queryByRole('header', { name: 'Детали задачи' })).toBeNull()
})

test('a task moved to another day while the calendar was away is only there', async () => {
  await openCalendar([{ title: 'Врач', scheduledOn: '2026-12-23' }])
  await press('Задачи')
  await otherDevice(([doctor]) => {
    doctor!.scheduledOn = '2026-12-24'
  })
  await press('Календарь')
  expect(dayRows().queryByText('Врач')).toBeNull()
  expect(day('2026-12-24')).toHaveAccessibleName(/: 1 задача/)
})
