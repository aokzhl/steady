import { act, fireEvent, screen, within } from '@testing-library/react-native'
import { AppState } from 'react-native'
import { accountStore } from '@/modules/account'
import { device, fakeSpace } from './fake-task-space'
import { openLists, press, restartApp, stopApp } from './task-page'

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

/** The current day of the tests. */
const today = '2026-12-22'
const minute = 60_000

/** What the app hears when the phone takes it to the background and back. */
let appState: (state: 'active' | 'background') => void = () => {}

beforeEach(async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 22, 10, 0) })
  const listeners = new Set<(state: 'active' | 'background') => void>()
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, listener) => {
    listeners.add(listener as never)
    return { remove: () => listeners.delete(listener as never) } as never
  })
  appState = (state) => listeners.forEach((listener) => listener(state))
  device.reset()
  await accountStore.restore()
})

afterEach(() => {
  stopApp()
  jest.restoreAllMocks()
  jest.useRealTimers()
})

const pass = (ms: number) => act(() => jest.advanceTimersByTime(ms))
/** The phone sleeps: its clock goes on, and no timer runs. */
const sleep = (ms: number) => jest.setSystemTime(Date.now() + ms)
const choose = (name: string) => act(() => fireEvent.press(screen.getByRole('menuitem', { name })))
const tools = (title: string) => press('Инструменты времени: ' + title)
async function start(title: string) {
  await tools(title)
  await choose('Секундомер')
}
const indicator = () => screen.queryByTestId('session-indicator')
/** What the top bar tells of the session. */
const told = () => indicator()?.props.accessibilityLabel as string | undefined
const openPanel = () => act(() => fireEvent.press(indicator()!))
const mark = (title: string) =>
  act(() => fireEvent.press(screen.getByRole('checkbox', { name: title })))
const results = () => (device.results.get('guest') ?? []).map(({ activeSeconds }) => activeSeconds)
const history = () =>
  screen.queryAllByTestId('focus-result').map((row) => row.props.accessibilityLabel as string)

const twoTasks = () =>
  openLists([
    { title: 'Собрать макет', scheduledOn: today },
    { title: 'Ответить на письмо', scheduledOn: today },
  ])

test('the stopwatch of a task counts in the top bar until «Стоп», which saves the time', async () => {
  await twoTasks()
  expect(indicator()).toBeNull()
  await start('Собрать макет')
  expect(screen.queryByRole('menuitem', { name: 'Секундомер' })).toBeNull()
  expect(told()).toBe('Секундомер, 00:00, идёт')
  await pass(3 * minute + 12_000)
  expect(told()).toBe('Секундомер, 03:12, идёт')

  await openPanel()
  const panel = within(screen.getByTestId('session-panel'))
  expect(panel.getByText('Собрать макет')).toBeOnTheScreen()
  await press('Стоп')
  expect(indicator()).toBeNull()
  expect(results()).toEqual([192])
  // The task stays open, and its details tell the time.
  await press(/^Собрать макет, /)
  expect(history()).toEqual(['Секундомер, 3 мин'])
  expect(screen.getByText('Выполнить')).toBeVisible()
})

test('a pause does not count, and the session goes on from it', async () => {
  await twoTasks()
  await start('Собрать макет')
  await pass(minute)
  await openPanel()
  await press('Пауза')
  expect(told()).toBe('Секундомер, 01:00, на паузе')
  await pass(10 * minute)
  expect(told()).toBe('Секундомер, 01:00, на паузе')
  await press('Продолжить')
  await pass(30_000)
  expect(told()).toBe('Секундомер, 01:30, идёт')
  await press('Стоп')
  expect(results()).toEqual([90])
})

test('a second quick tap neither goes on after «Пауза» nor stops after «Продолжить»', async () => {
  await twoTasks()
  await start('Собрать макет')
  await pass(minute)
  await openPanel()
  await press('Пауза')
  await press('Продолжить')
  expect(told()).toBe('Секундомер, 01:00, на паузе')
  await pass(600)
  await press('Продолжить')
  await press('Стоп')
  expect(told()).toBe('Секундомер, 01:00, идёт')
  expect(results()).toEqual([])
})

test('«Стоп» at once after the start saves nothing', async () => {
  await twoTasks()
  await start('Собрать макет')
  await openPanel()
  await press('Стоп')
  expect(indicator()).toBeNull()
  expect(results()).toEqual([])
})

test('the time goes on while the phone is locked and catches up when the app is back', async () => {
  await twoTasks()
  await start('Собрать макет')
  await pass(5_000)
  await act(() => appState('background'))
  sleep(25 * minute)
  await act(() => appState('active'))
  expect(told()).toBe('Секундомер, 25:05, идёт')
  await pass(1_000)
  expect(told()).toBe('Секундомер, 25:06, идёт')
  await openPanel()
  await press('Стоп')
  expect(results()).toEqual([25 * 60 + 6])
})

test('a restart keeps a session that goes on, with the time without the app, and a paused one', async () => {
  await twoTasks()
  await start('Собрать макет')
  await pass(minute)
  sleep(5 * minute)
  await restartApp()
  expect(told()).toBe('Секундомер, 06:00, идёт')
  await openPanel()
  await press('Пауза')
  sleep(5 * minute)
  await restartApp()
  expect(told()).toBe('Секундомер, 06:00, на паузе')
})

test('the tools of another task tell of the session and lead to its task', async () => {
  await twoTasks()
  await start('Собрать макет')
  await tools('Ответить на письмо')
  expect(screen.getByText('Уже идёт сессия: Собрать макет')).toBeOnTheScreen()
  expect(screen.getByRole('menuitem', { name: 'Секундомер' })).toBeDisabled()
  await choose('К текущей задаче')
  expect(screen.queryByText(/^Уже идёт сессия/)).toBeNull()
  expect(screen.getByLabelText('Название задачи')).toHaveDisplayValue('Собрать макет')
  // Its own details lead nowhere.
  await act(() => fireEvent.press(screen.getByTestId('details-focus')))
  expect(screen.getByText('Уже идёт сессия: Собрать макет')).toBeOnTheScreen()
  expect(screen.queryByRole('menuitem', { name: 'К текущей задаче' })).toBeNull()
})

test('«К текущей задаче» leaves the calendar and the details of another task for the list of the owner', async () => {
  await openLists([{ title: 'Собрать макет' }, { title: 'Ответить на письмо', scheduledOn: today }])
  await press('Списки и проекты')
  await act(() => fireEvent.press(screen.getByTestId('list-inbox')))
  await start('Собрать макет')
  await press('Списки и проекты')
  await act(() => fireEvent.press(screen.getByTestId('list-today')))
  await press('Календарь')
  expect(told()).toBe('Секундомер, 00:00, идёт')
  await press(/^Ответить на письмо/)
  await act(() => fireEvent.press(screen.getByTestId('details-focus')))
  await choose('К текущей задаче')
  expect(screen.getByLabelText('Название задачи')).toHaveDisplayValue('Собрать макет')
  await press('Назад')
  expect(screen.getByRole('header', { name: 'Все задачи' })).toBeVisible()
})

test('«К текущей задаче» tells of a task that is gone', async () => {
  await twoTasks()
  await start('Собрать макет')
  await tools('Ответить на письмо')
  const tasks = device.files.get('guest')!
  device.files.set(
    'guest',
    tasks.filter(({ title }) => title !== 'Собрать макет'),
  )
  await choose('К текущей задаче')
  expect(screen.getByTestId('notice')).toHaveTextContent('Не удалось открыть задачу сессии.')
  expect(screen.queryByTestId('notice-undo')).toBeNull()
})

test('what is typed in the details is kept before «К текущей задаче» leaves them', async () => {
  await twoTasks()
  await start('Собрать макет')
  await press(/^Ответить на письмо/)
  await act(() => fireEvent.changeText(screen.getByLabelText('Название задачи'), 'Позвонить'))
  await act(() => fireEvent.press(screen.getByTestId('details-focus')))
  await choose('К текущей задаче')
  expect(screen.getByLabelText('Название задачи')).toHaveDisplayValue('Собрать макет')
  expect(device.files.get('guest')!.map(({ title }) => title)).toContain('Позвонить')
})

test('the mark of the task ends its session once, and the one of another task does not', async () => {
  await twoTasks()
  await start('Собрать макет')
  await pass(2 * minute)
  await mark('Ответить на письмо')
  expect(told()).toBe('Секундомер, 02:00, идёт')
  await pass(minute)
  await mark('Собрать макет')
  expect(indicator()).toBeNull()
  expect(results()).toEqual([180])
  // Taking the mark back leaves the time.
  await pass(minute)
  await mark('Собрать макет, выполнено')
  expect(results()).toEqual([180])
})

test('«Фокус» of the details counts for a subtask, and «Выполнить» saves its time there', async () => {
  await openLists([
    { title: 'Собрать макет', scheduledOn: today },
    { title: 'Проверить отступы', parentId: 'task-0' },
  ])
  await press(/^Собрать макет, /)
  await act(() => fireEvent.press(screen.getByTestId('subtask-title')))
  const child = within(screen.getByTestId('child-details'))
  await act(() => fireEvent.press(child.getByTestId('details-focus')))
  await choose('Секундомер')
  await pass(40_000)
  await act(() => fireEvent.press(child.getByTestId('complete-task')))
  expect(indicator()).toBeNull()
  expect(history()).toEqual(['Секундомер, Меньше минуты'])
  // The history of the task is without the one of its subtask.
  await act(() => fireEvent.press(child.getByRole('button', { name: 'Назад' })))
  expect(history()).toEqual([])
})

test('the history has the last four results, the latest first, and tells of a refused one', async () => {
  await twoTasks()
  device.results.set(
    'guest',
    [1, 2, 3, 4, 5].map((minutes) => ({
      ...{ id: String(minutes), session: String(minutes), tool: 'stopwatch' as const },
      owner: { task: 'task-0', occurrence: 'occurrence-0' },
      ...{ title: 'Собрать макет', timeZone: 'UTC', fullPomodoros: 0, plan: null, segments: [] },
      ...{ startedAt: '2026-12-22T04:00:00.000Z', endedAt: '2026-12-22T04:09:00.000Z' },
      endReason: 'stopped',
      activeSeconds: minutes * 60,
      refused: minutes === 5 ? 'refused' : null,
    })),
  )
  await press(/^Собрать макет, /)
  expect(history()).toEqual([
    'Секундомер, Не отправлено: сервер отклонил изменение, 5 мин',
    'Секундомер, 4 мин',
    'Секундомер, 3 мин',
    'Секундомер, 2 мин',
  ])
})

test('a stopwatch that could not be started or stopped tells so and loses nothing', async () => {
  await twoTasks()
  device.failWrites = true
  await start('Собрать макет')
  expect(
    await screen.findByText('Не удалось запустить секундомер. Повторите попытку.'),
  ).toBeOnTheScreen()
  expect(indicator()).toBeNull()
  device.failWrites = false
  await choose('Секундомер')
  await pass(minute)

  device.failWrites = true
  await openPanel()
  await press('Стоп')
  expect(
    await screen.findByText('Не удалось изменить сессию. Повторите попытку.'),
  ).toBeOnTheScreen()
  await pass(minute)
  expect(told()).toBe('Секундомер, 02:00, идёт')
  device.failWrites = false
  await press('Стоп')
  expect(results()).toEqual([120])
})

test('a task with a session cannot be undone', async () => {
  await openLists()
  await press('Новая задача')
  await act(() => fireEvent.changeText(screen.getByLabelText('Название'), 'Собрать макет'))
  await press('Готово')
  await start('Собрать макет')
  await press('Отменить')
  expect(await screen.findByText('По задаче идёт сессия. Сначала остановите её.')).toBeOnTheScreen()
  expect(told()).toMatch(/идёт$/)
})
