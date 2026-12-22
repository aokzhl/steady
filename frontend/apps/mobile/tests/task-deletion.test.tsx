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
/** The sheet of the details. */
const details = () => within(screen.getByTestId('task-details'))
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
  expect(details().getByText('Отчёт')).toBeVisible()
  expect(details().queryByLabelText('Название задачи')).toBeNull()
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

/** The guest types over the title of «Отчёт», and another device deletes the task meanwhile. */
async function typeOverDeleted(typed: string) {
  await openLists([{ title: 'Отчёт', scheduledOn: today }])
  await press('Отчёт, Сегодня')
  await act(() => fireEvent.changeText(screen.getByLabelText('Название задачи'), typed))
  device.files.set('guest', [{ ...stored()[0]!, deletedAt: '2026-12-22' }])
  await act(() => device.spaces.at(-1)!.publish())
}

test('a title typed while another device deletes the task is told apart from the saved one', async () => {
  await typeOverDeleted('Отчёт за год')
  expect(details().getByText('Отчёт')).toBeVisible()
  expect(details().getByText('Задача удалена на другом устройстве.')).toBeVisible()
  expect(details().getByText('Не сохранено: Отчёт за год')).toBeVisible()
  // «Восстановить» of the sheet keeps the typed title too.
  await press('Восстановить')
  expect(stored()[0]).toMatchObject({ title: 'Отчёт за год', deletedAt: null })
  expect(screen.getByLabelText('Название задачи')).toHaveDisplayValue('Отчёт за год')
  expect(screen.queryByText('Задача удалена на другом устройстве.')).toBeNull()
})

test('leaving a title typed for a deleted task offers to restore the task with it', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
  const answer = (name: string) =>
    act(async () => alert.mock.lastCall![2]!.find(({ text }) => text === name)!.onPress?.())
  await typeOverDeleted('Отчёт за год')
  await systemBack('Детали задачи')
  expect(alert.mock.lastCall!.slice(0, 2)).toEqual([
    'Название не сохранено',
    'Задача удалена на другом устройстве.',
  ])
  // Android shows three buttons at most.
  expect(alert.mock.lastCall![2]!.map(({ text }) => text)).toEqual([
    'Отмена',
    'Не сохранять',
    'Восстановить',
  ])
  await answer('Отмена')
  expect(detailsAreOpen()).toBe(true)

  // A failure is told in the sheet, which keeps the text.
  device.failWrites = true
  await answer('Восстановить')
  expect(
    await screen.findByText('Не удалось восстановить задачу. Повторите попытку.'),
  ).toBeVisible()
  expect(details().getByText('Не сохранено: Отчёт за год')).toBeVisible()
  device.failWrites = false
  await answer('Восстановить')
  expect(detailsAreOpen()).toBe(false)
  expect(stored()[0]).toMatchObject({ title: 'Отчёт за год', deletedAt: null })
  expect(alert).toHaveBeenCalledTimes(1)
})

test('leaving a title typed for a deleted task can give it up', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
  await typeOverDeleted('Отчёт за год')
  await press('Назад')
  await act(async () =>
    alert.mock.lastCall![2]!.find(({ text }) => text === 'Не сохранять')!.onPress!(),
  )
  expect(detailsAreOpen()).toBe(false)
  expect(stored()[0]).toMatchObject({ title: 'Отчёт', deletedAt: '2026-12-22' })
})

test('the title cannot be typed over while the deletion is being written', async () => {
  await openLists([{ title: 'Отчёт', scheduledOn: today }])
  await press('Отчёт, Сегодня')
  let write = () => {}
  device.writing = new Promise((resolve) => (write = resolve))
  await press('Удалить задачу')
  await act(() => jest.advanceTimersByTime(10))
  expect(screen.getByLabelText('Название задачи')).toBeDisabled()
  await act(async () => write())
  expect(detailsAreOpen()).toBe(false)
})

test('a second quick tap on «Восстановить» leaves the task that moved under the finger', async () => {
  await openLists([
    { title: 'Первая', deletedAt: '2026-12-20' },
    { title: 'Вторая', deletedAt: '2026-12-21' },
  ])
  await showList('Удалённые')
  await press('Восстановить: Вторая')
  await press('Восстановить: Первая')
  expect(deletedList().getByText('Первая')).toBeVisible()
  await act(() => jest.advanceTimersByTime(500))
  await press('Восстановить: Первая')
  expect(screen.getByText('Удалённых задач нет')).toBeVisible()
})

test('the notice takes its own place in the low sheet of a deleted task', async () => {
  await openLists([{ title: 'Отчёт', scheduledOn: today }])
  await deleteTask('Отчёт, Сегодня')
  await showList('Удалённые')
  await press('Отчёт, Сегодня')
  expect(details().getByText(deletedNotice)).toBeVisible()
  expect(screen.getByTestId('notice').parent).not.toHaveStyle({ position: 'absolute' })
})

test('the actions of the details stand in one line with the bin', async () => {
  await openLists([{ title: 'Отчёт', scheduledOn: today }])
  await press('Отчёт, Сегодня')
  for (const id of ['details-focus', 'complete-task'])
    expect(screen.getByTestId(id)).toHaveStyle({ alignSelf: 'center' })
})
