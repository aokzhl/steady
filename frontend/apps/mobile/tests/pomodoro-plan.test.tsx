import type { PomodoroPlan } from '@steady/task-sync'
import { act, fireEvent, screen, within } from '@testing-library/react-native'
import { accountStore } from '@/modules/account'
import { phone } from './fake-phone'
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
// Nobody is signed in: the settings of the guest follow the same rules as an account's.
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
const general: PomodoroPlan = {
  ...{ work: 25, shortBreak: 5, longBreak: 15, intervals: 4, longBreakAfter: 4 },
  ...{ autoBreak: false, autoNext: false },
}

beforeEach(async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 22, 10, 0) })
  phone.reset()
  device.reset()
  await accountStore.restore()
})

afterEach(() => {
  stopApp()
  jest.restoreAllMocks()
  jest.useRealTimers()
})

const tap = (id: string) => act(() => fireEvent.press(screen.getByTestId(id)))
const type = (id: string, text: string) =>
  act(() => fireEvent.changeText(screen.getByTestId('plan-' + id), text))
const plan = () => screen.queryByTestId('plan')
const dial = () => screen.getByTestId('focus-dial').props.accessibilityLabel as string
const planOf = (title: string) => {
  const task = device.files.get('guest')!.find((each) => each.title === title)
  return task?.plan ?? null
}
const chooseTask = async (title: string) => {
  await tap('focus-task')
  await act(() => fireEvent.press(screen.getByLabelText(title)))
}
async function open() {
  await openLists([
    { title: 'Собрать макет', scheduledOn: today },
    { title: 'Черновик', parentId: 'task-0' },
  ])
}
const configure = async () => {
  await press('Инструменты времени: Собрать макет')
  await act(() => fireEvent.press(screen.getByRole('menuitem', { name: 'Настроить помодоро…' })))
}

test('the general settings are for the next pomodoro and outlive a restart', async () => {
  device.cycles.set('guest', 2)
  await open()
  await tap('nav-focus')
  await press('Параметры помодоро')
  expect(screen.getByText('Сейчас в цикле 2 из 4 полных интервалов')).toBeOnTheScreen()
  await type('work', '50')
  await tap('plan-intervals-less')
  await tap('plan-shortBreak-more')
  await act(() => fireEvent(screen.getByTestId('plan-autoBreak'), 'valueChange', true))
  expect(screen.getByTestId('plan-total')).toHaveTextContent('150 мин')
  await press('Сохранить')
  expect(plan()).toBeNull()
  expect(device.plan).toEqual({
    ...general,
    ...{ work: 50, intervals: 3, shortBreak: 6, autoBreak: true },
  })
  await restartApp()
  expect(dial()).toBe('Помодоро, 50:00, 3 × 50 мин · отдых 6 / 15 мин')
})

test('a wrong number is told and kept, and nothing is saved', async () => {
  await open()
  await tap('nav-focus')
  await press('Параметры помодоро')
  await type('work', '181')
  expect(screen.getByText('Целое число от 1 до 180')).toBeOnTheScreen()
  expect(screen.getByRole('button', { name: 'Сохранить' })).toBeDisabled()
  await type('work', '180')
  expect(screen.getByRole('button', { name: 'Увеличить: Рабочий интервал' })).toBeDisabled()
  device.failWrites = true
  await press('Сохранить')
  expect(
    await screen.findByText('Не удалось сохранить параметры. Повторите попытку.'),
  ).toBeOnTheScreen()
  expect(screen.getByTestId('plan-work')).toHaveDisplayValue('180')
  device.failWrites = false
  await press('Сохранить')
  expect(device.plan).toEqual({ ...general, work: 180 })
})

test('a single interval hides the breaks, which come back with the second one', async () => {
  await open()
  await tap('nav-focus')
  await press('Параметры помодоро')
  await type('shortBreak', '7')
  await type('intervals', '1')
  expect(screen.queryByText('Отдых')).toBeNull()
  expect(screen.queryByText('Переходы')).toBeNull()
  await tap('plan-intervals-more')
  expect(screen.getByTestId('plan-shortBreak')).toHaveDisplayValue('7')
})

test('«Параметры» of a chosen task are its own', async () => {
  await open()
  await tap('nav-focus')
  await chooseTask('Собрать макет')
  await press('Параметры помодоро')
  expect(screen.getByTestId('plan-task')).toHaveTextContent('Собрать макет')
  // The cycle is of the general ones.
  expect(screen.queryByText(/^Сейчас в цикле/)).toBeNull()
  await type('work', '40')
  await press('Сохранить')
  expect(dial()).toBe('Помодоро, 40:00, 4 × 40 мин · отдых 5 / 15 мин')
  expect([device.plan, planOf('Собрать макет')]).toEqual([general, { ...general, work: 40 }])
  await chooseTask('Без задачи')
  expect(dial()).toContain('25:00')
})

test('«Настроить помодоро…» starts one with its settings, and the task keeps none', async () => {
  await open()
  await configure()
  expect(screen.getByTestId('plan-task')).toHaveTextContent('Собрать макет')
  await type('work', '10')
  await press('Начать')
  expect(plan()).toBeNull()
  expect(within(screen.getByTestId('full-focus')).getByTestId('focus-time')).toHaveTextContent(
    '10:00',
  )
  expect([device.plan, planOf('Собрать макет')]).toEqual([general, null])
})

test('«Запомнить» gives them to the task with the start, or does nothing of it', async () => {
  await open()
  await configure()
  await type('work', '10')
  await press('Закрыть')
  await configure()
  await type('work', '15')
  await act(() =>
    fireEvent.press(screen.getByRole('checkbox', { name: 'Запомнить параметры для этой задачи' })),
  )
  device.failWrites = true
  await press('Начать')
  expect(
    await screen.findByText('Не удалось запустить помодоро. Повторите попытку.'),
  ).toBeOnTheScreen()
  expect(planOf('Собрать макет')).toBeNull()
  device.failWrites = false
  await press('Начать')
  expect(planOf('Собрать макет')).toEqual({ ...general, work: 15 })
  expect(device.sessions.get('guest')?.pomodoro?.plan.work).toBe(15)
})

describe('«Инструменты»', () => {
  const toolsPlan = () => screen.getAllByTestId('task-plan').at(-1)!
  const chooseOwn = (value: 'own' | 'inherited') =>
    act(() => fireEvent.press(screen.getAllByTestId('plan-of-task-' + value).at(-1)!))

  test('of a task begin its own settings as the general ones and give them up again', async () => {
    await open()
    await press(/^Собрать макет, /)
    expect(toolsPlan()).toHaveTextContent('Как в общих: 4 × 25 мин · отдых 5 / 15 мин')
    await chooseOwn('own')
    expect(planOf('Собрать макет')).toEqual(general)
    await press('Изменить параметры помодоро')
    await type('work', '50')
    await press('Сохранить')
    expect(toolsPlan()).toHaveTextContent('4 × 50 мин · отдых 5 / 15 мин')
    await chooseOwn('inherited')
    expect(planOf('Собрать макет')).toBeNull()
  })

  test('of a subtask follow the ones of its task until it has its own', async () => {
    await open()
    device.files.get('guest')![0]!.plan = { ...general, work: 50 }
    await press(/^Собрать макет, /)
    await press(/^Черновик/)
    expect(toolsPlan()).toHaveTextContent('Как у родителя: 4 × 50 мин · отдых 5 / 15 мин')
    await chooseOwn('own')
    expect(planOf('Черновик')).toEqual({ ...general, work: 50 })
    device.failWrites = true
    await chooseOwn('inherited')
    expect(
      await screen.findByText('Не удалось изменить параметры помодоро. Повторите попытку.'),
    ).toBeOnTheScreen()
    expect(planOf('Черновик')).toEqual({ ...general, work: 50 })
  })

  test('of the full form go with the task and its subtasks as they are created', async () => {
    await openLists()
    await press('Новая задача')
    await act(() => fireEvent.changeText(screen.getByLabelText('Название'), 'Ремонт'))
    await press('Подробнее')
    await chooseOwn('own')
    await press('Изменить параметры помодоро')
    await type('work', '45')
    await press('Сохранить')
    const child = screen.getByLabelText('Новая подзадача')
    await act(() => fireEvent.changeText(child, 'Краска'))
    await act(() => fireEvent(child, 'submitEditing'))
    // The rows have just moved under the finger.
    await act(() => jest.advanceTimersByTime(1000))
    await press('Краска')
    expect(toolsPlan()).toHaveTextContent('Как у родителя: 4 × 45 мин · отдых 5 / 15 мин')
    await chooseOwn('own')
    await act(() => fireEvent.press(screen.getByTestId('draft-subtask-done')))
    await press('Создать задачу')
    expect([planOf('Ремонт'), planOf('Краска')]).toEqual([
      { ...general, work: 45 },
      { ...general, work: 45 },
    ])
  })
})
