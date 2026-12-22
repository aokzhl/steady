import { act, fireEvent, screen, within } from '@testing-library/react-native'
import { AccessibilityInfo } from 'react-native'
import { accountStore } from '@/modules/account'
import { device, fakeSpace } from './fake-task-space'
import { openLists, press, restartApp, showList, stopApp } from './task-page'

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

beforeEach(async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 22, 10, 0) })
  device.reset()
  await accountStore.restore()
})

afterEach(() => {
  stopApp()
  jest.restoreAllMocks()
  jest.useRealTimers()
})

const stored = () => device.files.get('guest')!
const pass = (ms: number) => act(() => jest.advanceTimersByTime(ms))
/** The sheet of the details. */
const details = () => screen.getByTestId('task-details')
const detailsAreOpen = () => screen.queryByRole('header', { name: 'Детали задачи' }) !== null

/** «＋» adds a task to the open list. */
async function addTask(title: string) {
  await press('Новая задача')
  await act(() => fireEvent.changeText(screen.getByLabelText('Название'), title))
  await press('Готово')
}

/** «＋» and «Подробнее» add a task to the open list; its details open. */
async function addFromForm(title: string) {
  await press('Новая задача')
  await act(() => fireEvent.changeText(screen.getByLabelText('Название'), title))
  await press('Подробнее')
  await press('Создать задачу')
}

test('«Отменить» leaves nothing of the task just added, also after a restart', async () => {
  await openLists([{ title: 'Купить хлеб', scheduledOn: today }])
  await addTask('Позвонить в банк')
  expect(screen.getByText('Задача создана')).toBeVisible()
  await press('Отменить')
  expect(screen.queryByText('Задача создана')).toBeNull()
  expect(screen.queryByText('Позвонить в банк')).toBeNull()
  expect(stored()).toEqual([expect.objectContaining({ title: 'Купить хлеб' })])

  await restartApp()
  for (const list of [/^Все задачи/, /^Входящие/, /^Выполненные/]) {
    await showList(list)
    expect(screen.queryByText('Позвонить в банк')).toBeNull()
  }
})

test('the notice goes away in 5.5 s, and another task takes its place for as long', async () => {
  await openLists()
  await addTask('Первая')
  await pass(5_000)
  expect(screen.getByText('Задача создана')).toBeVisible()
  await addTask('Вторая')
  await pass(5_000)
  expect(screen.getAllByText('Задача создана')).toHaveLength(1)
  await press('Отменить')
  expect(stored()).toEqual([expect.objectContaining({ title: 'Первая' })])

  await addTask('Третья')
  await pass(5_500)
  expect(screen.queryByText('Задача создана')).toBeNull()
  expect(screen.getByText('Третья')).toBeVisible()
})

test('a task whose adding could not be undone stays, and «Повторить» undoes it', async () => {
  await openLists()
  await addTask('Позвонить в банк')
  await pass(5_000)
  device.failWrites = true
  await press('Отменить')
  expect(await screen.findByText('Не удалось отменить добавление.')).toBeVisible()
  expect(screen.getByText('Позвонить в банк')).toBeVisible()
  // The user has the whole time again to read it and to repeat.
  await pass(5_000)
  device.failWrites = false
  await press('Повторить')
  expect(screen.queryByText('Не удалось отменить добавление.')).toBeNull()
  expect(stored()).toEqual([])
})

test('a task that could not be created tells so in the sheet and offers nothing to undo', async () => {
  await openLists()
  device.failWrites = true
  await addTask('Позвонить в банк')
  expect(await screen.findByText('Не удалось создать задачу. Повторите попытку.')).toBeVisible()
  expect(screen.getByLabelText('Название')).toHaveDisplayValue('Позвонить в банк')
  expect(screen.queryByText('Задача создана')).toBeNull()
})

test('after the full form the details show the notice, and the list for the rest of its time', async () => {
  await openLists()
  await addFromForm('Позвонить в банк')
  expect(detailsAreOpen()).toBe(true)
  expect(within(details()).getByText('Задача создана')).toBeVisible()
  expect(screen.getAllByText('Задача создана')).toHaveLength(1)
  await pass(3_000)
  await press('Назад')
  expect(screen.getByText('Задача создана')).toBeVisible()
  await pass(2_500)
  expect(screen.queryByText('Задача создана')).toBeNull()

  await addFromForm('Купить хлеб')
  await press('Отменить')
  expect(detailsAreOpen()).toBe(false)
  expect(stored()).toEqual([expect.objectContaining({ title: 'Позвонить в банк' })])
  // The form does not get the undone input back.
  await press('Новая задача')
  expect(screen.getByRole('button', { name: 'Подробнее' })).toBeVisible()
})

test('a screen reader hears the notice and has a minute to reach «Отменить»', async () => {
  jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(true)
  const say = jest.mocked(AccessibilityInfo.announceForAccessibilityWithOptions)
  say.mockClear()
  await openLists()
  await addTask('Позвонить в банк')
  expect(say.mock.calls).toEqual([['Задача создана', { queue: true }]])
  device.failWrites = true
  await press('Отменить')
  expect(await screen.findByText('Не удалось отменить добавление.')).toBeVisible()
  expect(say.mock.calls.slice(1)).toEqual([['Не удалось отменить добавление.', { queue: true }]])
  await pass(59_000)
  expect(screen.getByRole('button', { name: 'Повторить' })).toBeVisible()
  await pass(1_000)
  expect(screen.queryByRole('button', { name: 'Повторить' })).toBeNull()
})
