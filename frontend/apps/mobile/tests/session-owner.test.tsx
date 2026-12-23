import { act, fireEvent, screen, within } from '@testing-library/react-native'
import { Alert } from 'react-native'
import { accountStore } from '@/modules/account'
import { phone } from './fake-phone'
import { device, fakeSpace } from './fake-task-space'
import { aProject, openLists, press, showList, stopApp } from './task-page'

// Expo's Jest preset loads CommonJS. Exercise the same MobX store through its Node entry.
jest.mock('mobx', () => jest.requireActual('mobx/dist/index.js'))
jest.mock('mobx-react-lite', () => jest.requireActual('mobx-react-lite/dist/index.js'))
jest.mock('expo-router', () => ({ router: { push: jest.fn() }, usePathname: () => '/' }))
jest.mock('@react-native-async-storage/async-storage', () => ({
  getAllKeys: async () => [],
  multiRemove: async () => {},
}))
// Nobody is signed in: the session of the guest follows the same rules as an account's.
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

const today = '2026-12-22'
const minute = 60_000
const studio = aProject('Студия')
let alert: jest.SpiedFunction<typeof Alert.alert>

beforeEach(async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 22, 10, 0) })
  alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
  phone.reset()
  device.reset()
  await accountStore.restore()
})

afterEach(() => {
  stopApp()
  jest.restoreAllMocks()
  jest.useRealTimers()
})

const pass = (ms: number) => act(() => jest.advanceTimersByTime(ms))
const tap = (id: string) => act(() => fireEvent.press(screen.getByTestId(id)))
const choose = (name: string) => act(() => fireEvent.press(screen.getByRole('menuitem', { name })))
const told = () =>
  screen.queryByTestId('session-indicator')?.props.accessibilityLabel as string | undefined
const answer = (name: string) =>
  act(async () => alert.mock.lastCall![2]!.find(({ text }) => text === name)!.onPress?.())
const deleted = (title: string) =>
  device.files.get('guest')!.find((task) => task.title === title)!.deletedAt != null
const results = () =>
  (device.results.get('guest') ?? []).map(({ title, activeSeconds }) => [title, activeSeconds])

/** The stopwatch of a subtask, for five minutes. */
async function startOfSubtask() {
  await openLists(
    [
      { title: 'Макет', scheduledOn: today, project: studio },
      { title: 'Черновик', parentId: 'task-0' },
      { title: 'Письмо', scheduledOn: today },
    ],
    [studio],
  )
  await press(/^Макет, /)
  await press('Черновик')
  await act(() =>
    fireEvent.press(within(screen.getByTestId('child-details')).getByTestId('details-focus')),
  )
  await choose('Секундомер')
  await pass(5 * minute)
}

test('a session of a subtask is told with its task', async () => {
  await startOfSubtask()
  await tap('session-indicator')
  expect(screen.getByTestId('session-title')).toHaveTextContent('Макет › Черновик')
  await press('Закрыть панель')
  await tap('nav-focus')
  expect(screen.getByTestId('focus-owner')).toHaveTextContent('Макет › Черновик')
})

test('a subtask with the session is deleted only once the user agrees to stop it', async () => {
  await startOfSubtask()
  await press('Удалить подзадачу')
  expect(alert.mock.lastCall!.slice(0, 2)).toEqual([
    'Остановить сессию и удалить подзадачу?',
    'Идёт сессия: Макет › Черновик. Учтённое время сохранится в истории фокуса.',
  ])
  expect(deleted('Черновик')).toBe(false)
  expect(told()).toBe('Секундомер, 05:00, идёт')
  await answer('Остановить и удалить')
  expect(deleted('Черновик')).toBe(true)
  expect(told()).toBeUndefined()
  expect(results()).toEqual([['Черновик', 300]])
})

test('so is its task, also on a pause, and the way back brings no session', async () => {
  await startOfSubtask()
  await tap('session-indicator')
  await press('Пауза')
  await press('Закрыть панель')
  await act(() => fireEvent.press(screen.getAllByRole('button', { name: 'Назад' }).at(-1)!))
  await pass(600)
  await press('Удалить задачу')
  expect(alert.mock.lastCall![0]).toBe('Остановить сессию и удалить задачу?')
  await answer('Остановить и удалить')
  expect([deleted('Макет'), results()]).toEqual([true, [['Черновик', 300]]])
  await press('Отменить')
  expect(deleted('Макет')).toBe(false)
  expect(told()).toBeUndefined()
})

test('another task is deleted without a question', async () => {
  await startOfSubtask()
  await act(() => fireEvent.press(screen.getAllByRole('button', { name: 'Назад' }).at(-1)!))
  await act(() => fireEvent.press(screen.getAllByRole('button', { name: 'Назад' }).at(-1)!))
  await press(/^Письмо, /)
  await press('Удалить задачу')
  expect(alert).not.toHaveBeenCalled()
  expect(deleted('Письмо')).toBe(true)
  expect(told()).toMatch(/идёт$/)
})

test('a session that began after the details were read is not stopped without a question', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {})
  await startOfSubtask()
  // The phone has not told of it yet.
  const session = device.sessions.get('guest')!
  await tap('session-indicator')
  await press('Стоп')
  device.sessions.set('guest', session)
  await press('Удалить подзадачу')
  expect(await screen.findByText('По задаче идёт сессия. Сначала остановите её.')).toBeOnTheScreen()
  expect(deleted('Черновик')).toBe(false)
})

test('the project of the session stays out of the archive and leads to its task', async () => {
  await startOfSubtask()
  await act(() => fireEvent.press(screen.getAllByRole('button', { name: 'Назад' }).at(-1)!))
  await act(() => fireEvent.press(screen.getAllByRole('button', { name: 'Назад' }).at(-1)!))
  await showList(/^Студия/)
  await press('Меню проекта Студия')
  expect(
    screen.getByRole('menuitem', {
      name: 'В архив, в проекте идёт сессия. сначала закончите её.',
    }),
  ).toBeDisabled()
  await choose('К текущей задаче')
  expect(screen.getByTestId('child-details')).toBeOnTheScreen()
  // After «Стоп» it goes there.
  await tap('session-indicator')
  await press('Стоп')
  await act(() => fireEvent.press(screen.getAllByRole('button', { name: 'Назад' }).at(-1)!))
  await press('Меню проекта Студия')
  await choose('В архив')
  expect(device.projects.get('guest')![0]!.archived).toBe(true)
})

test('a week with the session is skipped only after «Стоп», which keeps its time', async () => {
  await openLists([
    {
      title: 'Итоги',
      taskId: 'c0a80101-0000-4000-8000-000000000001',
      rule: [{ from: '2026-12-01', repeat: { kind: 'weekly' }, time: null }],
    },
  ])
  await press(/^Итоги, /)
  await tap('details-focus')
  await choose('Секундомер')
  await pass(minute)
  expect(screen.getByRole('button', { name: 'Пропустить' })).toBeDisabled()
  expect(screen.getByTestId('skip-blocked')).toHaveTextContent(
    'Пропустить неделю нельзя: идёт её сессия. Сначала нажмите «Стоп».',
  )
  await tap('session-indicator')
  await press('Стоп')
  expect(screen.queryByTestId('skip-blocked')).toBeNull()
  await press('Пропустить')
  expect(screen.getByTestId('skipped')).toBeOnTheScreen()
  expect(results()).toEqual([['Итоги', 60]])
})
