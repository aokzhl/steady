import { act, fireEvent, screen, within } from '@testing-library/react-native'
import { Alert } from 'react-native'
import { accountStore } from '@/modules/account'
import { device, fakeSpace } from './fake-task-space'
import { openLists, press, restartApp, showList, stopApp, systemBack } from './task-page'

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
const detailsAreOpen = () => screen.queryByRole('header', { name: 'Детали задачи' }) !== null
const deletedList = () => within(screen.getByLabelText('Удалённые задачи'))
const deletedNotice = 'Задача перемещена в «Удалённые»'

/** Deletes a task of the open list from its details. */
async function deleteTask(row: string) {
  await press(row)
  await press('Удалить задачу')
}

test('a deleted task leaves every list and count, and is restored as it was after a restart', async () => {
  await openLists([
    { title: 'Отчёт', scheduledOn: '2026-12-20', plannedTime: 540, priority: 'high' },
    { title: 'Купить хлеб', scheduledOn: today },
  ])
  const before = stored()[0]!
  await deleteTask('Отчёт, 20 дек., 09:00')
  expect(detailsAreOpen()).toBe(false)
  expect(screen.getByText(deletedNotice)).toBeVisible()
  expect(screen.queryByText('Отчёт')).toBeNull()

  await restartApp()
  await showList('Все задачи, открытых: 1')
  expect(screen.queryByText('Отчёт')).toBeNull()
  await showList('Входящие, открытых: 1')
  expect(screen.queryByText('Отчёт')).toBeNull()
  // «Удалённые» has no count, no ＋, no checkbox and no ▶.
  await showList('Удалённые')
  expect(screen.getByRole('header', { name: 'Удалённые' })).toBeVisible()
  expect(deletedList().getByRole('button', { name: 'Отчёт, 20 дек., 09:00' })).toBeVisible()
  expect(deletedList().getByRole('image', { name: 'Приоритет: Высокий' })).toBeVisible()
  expect(deletedList().getAllByRole('button')).toHaveLength(2)
  expect(screen.queryByRole('checkbox')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Новая задача' })).toBeNull()

  await press('Восстановить: Отчёт')
  expect(screen.getByText('Удалённых задач нет')).toBeVisible()
  await restartApp()
  await showList('Сегодня, открытых: 2')
  expect(screen.getByRole('button', { name: 'Просроченные, открытых: 1' })).toBeVisible()
  expect(screen.getByRole('button', { name: 'Отчёт, 20 дек., 09:00' })).toBeVisible()
  expect(stored()[0]).toEqual({ ...before, deletedAt: null })
})

test('«Удалённые» lists the last deleted first', async () => {
  await openLists([
    { title: 'Первая', scheduledOn: today },
    { title: 'Вторая', scheduledOn: today },
  ])
  await deleteTask('Вторая, Сегодня')
  await act(() => jest.advanceTimersByTime(60_000))
  await deleteTask('Первая, Сегодня')
  await showList('Удалённые')
  const restores = deletedList().getAllByRole('button', { name: /^Восстановить/ })
  expect(restores.map((button) => button.props.accessibilityLabel)).toEqual([
    'Восстановить: Первая',
    'Восстановить: Вторая',
  ])
})

test('«Отменить» brings the deleted task back, and a failure offers to repeat', async () => {
  await openLists([{ title: 'Отчёт', scheduledOn: today }])
  await deleteTask('Отчёт, Сегодня')
  device.failWrites = true
  await press('Отменить')
  expect(await screen.findByText('Не удалось восстановить задачу.')).toBeVisible()
  expect(screen.queryByText('Отчёт')).toBeNull()
  device.failWrites = false
  await press('Повторить')
  expect(screen.getByRole('button', { name: 'Отчёт, Сегодня' })).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Повторить' })).toBeNull()
})

test('a task that could not be deleted stays with its details open', async () => {
  await openLists([{ title: 'Отчёт', scheduledOn: today }])
  device.failWrites = true
  await deleteTask('Отчёт, Сегодня')
  expect(await screen.findByText('Не удалось удалить задачу. Повторите попытку.')).toBeVisible()
  expect(detailsAreOpen()).toBe(true)
  expect(screen.queryByText(deletedNotice)).toBeNull()
  device.failWrites = false
  await press('Удалить задачу')
  expect(detailsAreOpen()).toBe(false)
  expect(screen.getByText(deletedNotice)).toBeVisible()
})

test('deleting keeps the typed title first, and waits for one that cannot be kept', async () => {
  await openLists([{ title: 'Отчёт', scheduledOn: today }])
  await press('Отчёт, Сегодня')
  const title = screen.getByLabelText('Название задачи')
  await act(() => fireEvent.changeText(title, ' '))
  await press('Удалить задачу')
  expect(screen.getByRole('alert', { name: 'Введите название задачи.' })).toBeVisible()
  expect(stored()[0]).toMatchObject({ title: 'Отчёт', completed: false })
  expect(stored()[0]!.deletedAt ?? null).toBeNull()
  await act(() => fireEvent.changeText(title, 'Отчёт за год'))
  await press('Удалить задачу')
  expect(detailsAreOpen()).toBe(false)
  await showList('Удалённые')
  expect(deletedList().getByText('Отчёт за год')).toBeVisible()
})

test('the details of a deleted task are read only, and «Восстановить» opens them for changes', async () => {
  await openLists([
    { title: 'Отчёт', scheduledOn: today, completed: true, deletedAt: '2026-12-21' },
  ])
  await showList('Удалённые')
  await press('Отчёт, Сегодня')
  const details = within(screen.getByTestId('task-details'))
  expect(details.getByText('Отчёт')).toBeVisible()
  expect(details.queryByLabelText('Название задачи')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Сегодня' })).toBeNull()
  expect(screen.queryByRole('button', { name: /^Приоритет/ })).toBeNull()
  for (const name of ['Выполнено', 'Выполнить', 'Удалить задачу'])
    expect(screen.queryByRole('button', { name })).toBeNull()
  await systemBack('Детали задачи')
  expect(detailsAreOpen()).toBe(false)

  await press('Отчёт, Сегодня')
  device.failWrites = true
  await press('Восстановить')
  const failed = 'Не удалось восстановить задачу. Повторите попытку.'
  expect(await screen.findByText(failed)).toBeVisible()
  device.failWrites = false
  await press('Восстановить')
  expect(screen.queryByText(failed)).toBeNull()
  expect(detailsAreOpen()).toBe(true)
  expect(screen.getByLabelText('Название задачи')).toBeEnabled()
  expect(screen.getByRole('button', { name: 'Выполнено' })).toBeVisible()
  // Deleted again from the same details, it is back in the list under them.
  await press('Удалить задачу')
  expect(detailsAreOpen()).toBe(false)
  expect(deletedList().getByRole('button', { name: 'Восстановить: Отчёт' })).toBeVisible()
})

test('a row that could not be restored stays and tells so', async () => {
  await openLists([{ title: 'Отчёт', deletedAt: '2026-12-21' }])
  await showList('Удалённые')
  device.failWrites = true
  await press('Восстановить: Отчёт')
  const failed = 'Не удалось восстановить задачу. Повторите попытку.'
  expect(await screen.findByText(failed)).toBeVisible()
  device.failWrites = false
  await press('Восстановить: Отчёт')
  expect(screen.getByText('Удалённых задач нет')).toBeVisible()
  expect(screen.queryByText(failed)).toBeNull()
})

test('a title typed while another device deletes the task is not lost', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
  await openLists([{ title: 'Отчёт', scheduledOn: today }])
  await press('Отчёт, Сегодня')
  await act(() => fireEvent.changeText(screen.getByLabelText('Название задачи'), 'Отчёт за год'))
  device.files.set('guest', [{ ...stored()[0]!, deletedAt: '2026-12-22' }])
  await act(() => device.spaces.at(-1)!.publish())
  await press('Назад')
  expect(alert.mock.lastCall![0]).toBe('Название не сохранено')
  await press('Восстановить')
  await press('Назад')
  expect(detailsAreOpen()).toBe(false)
  expect(stored()[0]).toMatchObject({ title: 'Отчёт за год', deletedAt: null })
})
