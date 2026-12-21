import AsyncStorage from '@react-native-async-storage/async-storage'
import type { AccountTasks, TaskOccurrence, TaskSyncPorts } from '@steady/task-sync'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render as renderScreen, screen } from '@testing-library/react-native'
import type { ReactElement, ReactNode } from 'react'
import { followAccountTasks, TodayTasks } from '@/modules/tasks'

jest.mock('mobx', () => jest.requireActual('mobx/dist/index.js'))
jest.mock('mobx-react-lite', () => jest.requireActual('mobx-react-lite/dist/index.js'))
jest.mock('@react-native-async-storage/async-storage', () => ({
  getItem: jest.fn(),
  setItem: jest.fn(async () => {}),
}))
// The native time picker stands in as a button that turns its wheel to 10:30.
jest.mock('@expo/ui/community/datetime-picker', () => {
  const { Pressable } = jest.requireActual<typeof import('react-native')>('react-native')
  return {
    __esModule: true,
    default: ({
      value,
      onValueChange,
    }: {
      value: Date
      onValueChange: (e: object, d: Date) => void
    }) => (
      <Pressable
        accessibilityRole="adjustable"
        accessibilityLabel="Колесо времени"
        onPress={() => {
          const time = new Date(value)
          time.setHours(10, 30)
          onValueChange({}, time)
        }}
      />
    ),
  }
})
// The native SQLite file stays behind the package; the fake space stands in for its local copy.
jest.mock('@powersync/react-native', () => ({
  PowerSyncDatabase: jest.fn((options: unknown) => ({ options })),
}))
jest.mock('@steady/task-sync', () => ({ taskSchema: {}, openAccountTasks: jest.fn() }))
jest.mock('@/modules/account', () => ({
  taskSyncSession: {
    endpoint: 'https://steady.test/sync',
    issueSyncToken: jest.fn(),
    authorized: jest.fn(),
    applyTaskChanges: jest.fn(),
  },
}))

const { openAccountTasks } = jest.requireMock<{
  openAccountTasks: jest.Mock<AccountTasks, [TaskSyncPorts]>
}>('@steady/task-sync')

const accountA = 'ead06aae-43ad-4178-96e7-9e83d159c4a0'
const accountB = '01e5e0dc-b55f-4281-a7cd-7974a4b8fa78'

type FakeSpace = {
  owner: string
  closed: boolean
  publish: (tasks: TaskOccurrence[]) => void
  setCompleted: jest.Mock<Promise<void>, [string, boolean]>
}
let spaces: FakeSpace[] = []

beforeEach(() => {
  spaces = []
  openAccountTasks.mockClear()
  openAccountTasks.mockImplementation(({ owner }) => {
    const listeners = new Set<(tasks: TaskOccurrence[]) => void>()
    let tasks: TaskOccurrence[] = []
    const space: FakeSpace = {
      owner,
      closed: false,
      publish(next) {
        tasks = next
        for (const listener of listeners) listener(next)
      },
      // Like the local copy, the mark reaches the open list through the watch.
      setCompleted: jest.fn(async (id, completed) =>
        space.publish(tasks.map((task) => (task.id === id ? { ...task, completed } : task))),
      ),
    }
    spaces.push(space)
    return {
      createTask: jest.fn(),
      setCompleted: space.setCompleted,
      unsentChanges: async () => 0,
      watchDay(_day, listener) {
        listeners.add(listener)
        listener(tasks)
        return () => listeners.delete(listener)
      },
      async close() {
        space.closed = true
        listeners.clear()
      },
    }
  })
  jest
    .mocked(AsyncStorage.getItem)
    .mockImplementation(async () => JSON.stringify({ minutes: 540, completed: false }))
})

afterEach(() => followAccountTasks(null))

function render(screenTree: ReactElement) {
  const client = new QueryClient()
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  return renderScreen(screenTree, { wrapper })
}

const task = (
  title: string,
  completed = false,
  delivery: TaskOccurrence['delivery'] = { state: 'confirmed' },
): TaskOccurrence => ({ id: title, taskId: 'task-' + title, title, completed, delivery })

test('an account sees its synced tasks for today, and new ones arrive in the open list', async () => {
  followAccountTasks(accountA)
  await render(<TodayTasks owner={accountA} />)
  expect(await screen.findByText('На сегодня задач нет')).toBeVisible()
  expect(screen.queryByText('Подготовить план на день')).toBeNull()

  await act(() => spaces[0]!.publish([task('Задача A с Focus')]))
  expect(await screen.findByText('Задача A с Focus')).toBeVisible()
  await act(() => spaces[0]!.publish([task('Задача A с Focus', true), task('Вторая задача A')]))
  expect(screen.getByRole('checkbox', { name: 'Задача A с Focus, выполнено' })).toBeChecked()
  expect(screen.getByText('Вторая задача A')).toBeVisible()
  expect(spaces.map(({ owner }) => owner)).toEqual([accountA])
})

test('the guest keeps the local demo task and leaving an account closes its space', async () => {
  followAccountTasks(accountA)
  await render(<TodayTasks owner={accountA} />)
  await act(() => spaces[0]!.publish([task('Задача A с Focus')]))
  expect(await screen.findByText('Задача A с Focus')).toBeVisible()

  await act(() => followAccountTasks('guest'))
  await screen.rerender(<TodayTasks owner="guest" />)
  expect(await screen.findByText('Подготовить план на день')).toBeVisible()
  expect(screen.queryByText('Задача A с Focus')).toBeNull()
  expect(spaces[0]!.closed).toBe(true)

  await act(() => followAccountTasks(accountB))
  await screen.rerender(<TodayTasks owner={accountB} />)
  expect(await screen.findByText('На сегодня задач нет')).toBeVisible()
  expect(spaces.map(({ owner }) => owner)).toEqual([accountA, accountB])
  expect(openAccountTasks.mock.calls[1]![0].database).toMatchObject({
    options: { database: { dbFilename: 'tasks.sqlite', dbLocation: 'accounts/' + accountB } },
  })
})

test('a tap marks and unmarks the task occurrence in the open list', async () => {
  followAccountTasks(accountA)
  await render(<TodayTasks owner={accountA} />)
  await act(() => spaces[0]!.publish([task('Задача A с Focus')]))
  const open = await screen.findByRole('checkbox', { name: 'Задача A с Focus' })
  expect(open).not.toBeChecked()

  await act(() => fireEvent.press(open))
  const done = screen.getByRole('checkbox', { name: 'Задача A с Focus, выполнено' })
  expect(done).toBeChecked()
  await act(() => fireEvent.press(done))
  expect(screen.getByRole('checkbox', { name: 'Задача A с Focus' })).not.toBeChecked()
  expect(spaces[0]!.setCompleted.mock.calls).toEqual([
    ['Задача A с Focus', true],
    ['Задача A с Focus', false],
  ])
})

test('each task shows how far its change got and an unaccepted one cannot be marked', async () => {
  followAccountTasks(accountA)
  await render(<TodayTasks owner={accountA} />)
  await act(() =>
    spaces[0]!.publish([
      task('Без сети', true, { state: 'pending' }),
      task('После выхода', true, { state: 'signInRequired' }),
      task('Отклонено', false, { state: 'rejected', reason: 'refused' }),
      task('Конфликт', true, { state: 'conflict', confirmed: false }),
      task('Доставлено'),
    ]),
  )
  expect(await screen.findByText('Ожидает отправки')).toBeVisible()
  expect(screen.getByText('Войдите для синхронизации')).toBeVisible()
  expect(screen.getByText('Не отправлено: сервер отклонил изменение')).toBeVisible()
  expect(screen.getByText('Конфликт: на сервере задача не выполнена')).toBeVisible()
  expect(
    screen.getByRole('checkbox', { name: 'Без сети, выполнено, Ожидает отправки' }),
  ).toBeChecked()
  expect(screen.getByRole('checkbox', { name: 'Доставлено' })).toBeEnabled()
  const conflict = screen.getByRole('checkbox', {
    name: 'Конфликт, выполнено, Конфликт: на сервере задача не выполнена',
  })
  expect(conflict).toBeDisabled()
  await act(() => fireEvent.press(conflict))
  expect(spaces[0]!.setCompleted).not.toHaveBeenCalled()
})

test('an account row shows its schedule and ▶, and only the checkbox marks it', async () => {
  followAccountTasks(accountA)
  await render(<TodayTasks owner={accountA} />)
  await act(() => spaces[0]!.publish([task('Задача A с Focus')]))
  expect(await screen.findByText('Сегодня')).toBeVisible()
  // Editing an account task is not available yet: its title opens nothing.
  expect(screen.queryByRole('button', { name: 'Задача A с Focus' })).toBeNull()
  expect(
    screen.getByRole('button', { name: 'Инструменты времени: Задача A с Focus' }),
  ).toBeVisible()
  expect(spaces[0]!.setCompleted).not.toHaveBeenCalled()
})

test('▶ opens the time tools, none of which is available yet', async () => {
  await render(<TodayTasks owner="guest" />)
  await act(() =>
    fireEvent.press(
      screen.getByRole('button', { name: 'Инструменты времени: Подготовить план на день' }),
    ),
  )
  for (const tool of ['Помодоро', 'Настроить помодоро…', 'Секундомер'])
    expect(screen.getByRole('menuitem', { name: tool + ', появится позже' })).toBeDisabled()
  expect(screen.getAllByText('Появится позже')).toHaveLength(3)

  // A tap outside closes the menu.
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Закрыть меню' })))
  expect(screen.queryByRole('menuitem', { name: 'Помодоро, появится позже' })).toBeNull()
})

test('the guest marks the task with its checkbox and plans its time in «Расписание»', async () => {
  await render(<TodayTasks owner="guest" />)
  const open = await screen.findByRole('checkbox', { name: 'Подготовить план на день' })
  expect(screen.getByText('Сегодня, 09:00')).toBeVisible()
  await act(() => fireEvent.press(open))
  const done = screen.getByRole('checkbox', { name: 'Подготовить план на день, выполнено' })
  expect(done).toBeChecked()
  expect(screen.queryByText('Детали задачи')).toBeNull()
  await act(() => fireEvent.press(done))

  // The title opens the details with the schedule chip.
  await act(() =>
    fireEvent.press(
      screen.getByRole('button', { name: 'Подготовить план на день, Сегодня, 09:00' }),
    ),
  )
  expect(screen.getByText('Детали задачи')).toBeVisible()
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Сегодня · 09:00' })))
  expect(screen.getByText('Расписание')).toBeVisible()

  // «Отмена» leaves the time as it was.
  await act(() => fireEvent.press(screen.getByRole('adjustable', { name: 'Колесо времени' })))
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Отмена' })))
  expect(screen.queryByText('Расписание')).toBeNull()
  expect(screen.getByRole('button', { name: 'Сегодня · 09:00' })).toBeVisible()
  expect(AsyncStorage.setItem).not.toHaveBeenCalledWith(
    'steady.today.demo.guest',
    expect.stringContaining('630'),
  )

  // × closes it without saving too.
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Сегодня · 09:00' })))
  await act(() => fireEvent.press(screen.getByRole('adjustable', { name: 'Колесо времени' })))
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Закрыть' })))
  expect(screen.queryByText('Расписание')).toBeNull()
  expect(screen.getByRole('button', { name: 'Сегодня · 09:00' })).toBeVisible()

  // «Готово» saves the new time.
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Сегодня · 09:00' })))
  await act(() => fireEvent.press(screen.getByRole('adjustable', { name: 'Колесо времени' })))
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Готово' })))
  expect(screen.queryByText('Расписание')).toBeNull()
  expect(screen.getByRole('button', { name: 'Сегодня · 10:30' })).toBeVisible()
  expect(AsyncStorage.setItem).toHaveBeenLastCalledWith(
    'steady.today.demo.guest',
    JSON.stringify({ minutes: 630, completed: false }),
  )

  // «Выполнить» marks the task from its details, and «Назад» returns to the list.
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Выполнить' })))
  expect(screen.getByRole('button', { name: 'Выполнено' })).toBeVisible()
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Назад' })))
  expect(screen.queryByText('Детали задачи')).toBeNull()
  expect(screen.getByText('Сегодня, 10:30')).toBeVisible()
  expect(
    screen.getByRole('checkbox', { name: 'Подготовить план на день, выполнено' }),
  ).toBeChecked()
})
