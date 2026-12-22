import type { GuestTaskPorts, TaskOccurrence, TaskSpace, TaskSyncPorts } from '@steady/task-sync'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, within } from '@testing-library/react-native'
import type { ReactNode } from 'react'
import { accountStore } from '@/modules/account'
import { followWorkspaceTasks } from '@/modules/tasks'
import { TodayPage } from '@/pages/today-page'

// Expo's Jest preset loads CommonJS. Exercise the same MobX store through its Node entry.
jest.mock('mobx', () => jest.requireActual('mobx/dist/index.js'))
jest.mock('mobx-react-lite', () => jest.requireActual('mobx-react-lite/dist/index.js'))
jest.mock('expo-router', () => ({
  router: { push: jest.fn() },
  Stack: { Screen: () => null },
  usePathname: () => '/',
}))
const mockStorage = new Map<string, string>()
jest.mock('@react-native-async-storage/async-storage', () => ({
  getAllKeys: jest.fn(async () => [...mockStorage.keys()]),
  multiRemove: jest.fn(async (keys: string[]) => {
    for (const key of keys) mockStorage.delete(key)
  }),
}))
// sso, Focus and the Keychain stand behind the device's network and secure store.
const mockKeychain = new Map<string, string>()
const mockRequest = jest.fn<Promise<Response>, [Request]>()
jest.mock('expo/fetch', () => ({ fetch: (request: Request) => mockRequest(request) }))
jest.mock('expo-secure-store', () => ({
  getItemAsync: async (key: string) => mockKeychain.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => {
    mockKeychain.set(key, value)
  },
  deleteItemAsync: async (key: string) => {
    mockKeychain.delete(key)
  },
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
// The native SQLite files stay behind the package: a fake space stands in for each file and keeps
// its tasks across reopening, as the file does.
jest.mock('@powersync/react-native', () => ({
  PowerSyncDatabase: jest.fn((options: unknown) => ({ options })),
}))
jest.mock('@steady/task-sync', () => ({
  taskSchema: { name: 'account schema' },
  guestTaskSchema: { name: 'guest schema' },
  openAccountTasks: jest.fn(),
  openGuestTasks: jest.fn(),
}))

type FakeDatabase = { options: { schema: unknown; database: { dbLocation: string } } }
const { openAccountTasks, openGuestTasks } = jest.requireMock<{
  openAccountTasks: jest.Mock<TaskSpace, [TaskSyncPorts]>
  openGuestTasks: jest.Mock<TaskSpace, [GuestTaskPorts]>
}>('@steady/task-sync')

const accountA = { id: 'ead06aae-43ad-4178-96e7-9e83d159c4a0', email: 'a@example.test' }

/** The tasks of each file, by its location, and the fake spaces opened on them. */
let files: Map<string, TaskOccurrence[]>
let spaces: { file: string; closed: boolean; publish: () => void }[]
/** The next write of any space fails, as a full disk or a locked file makes it. */
let failWrites: boolean

function fakeSpace(database: FakeDatabase, created: TaskOccurrence['delivery']): TaskSpace {
  const file = database.options.database.dbLocation
  const listeners = new Set<{ day: string; listener: (tasks: TaskOccurrence[]) => void }>()
  const tasks = () => files.get(file) ?? []
  const space = {
    file,
    closed: false,
    publish() {
      for (const { day, listener } of listeners)
        listener(tasks().filter((task) => task.scheduledOn === day))
    },
  }
  spaces.push(space)
  async function write(change: (tasks: TaskOccurrence[]) => TaskOccurrence[]) {
    if (space.closed) throw new Error('Пространство задач закрыто.')
    if (failWrites) throw new Error('database is locked')
    files.set(file, change(tasks()))
    space.publish()
  }
  const update = (id: string, patch: Partial<TaskOccurrence>) =>
    write((all) => all.map((task) => (task.id === id ? { ...task, ...patch } : task)))
  return {
    createTask: jest.fn(async ({ title, day }) => {
      const task: TaskOccurrence = {
        id: `${file}#${tasks().length + 1}`,
        taskId: `${file}#task-${tasks().length + 1}`,
        title: title.trim(),
        completed: false,
        delivery: created,
        scheduledOn: day,
        plannedTime: null,
        completedAt: null,
      }
      await write((all) => [...all, task])
      return task
    }),
    setCompleted: jest.fn((id, completed) =>
      update(id, { completed, completedAt: completed ? '2026-12-21T09:15:00.000Z' : null }),
    ),
    setPlannedTime: jest.fn((id, minutes) => update(id, { plannedTime: minutes })),
    watchDay(day, listener) {
      const watch = { day, listener }
      listeners.add(watch)
      listener(tasks().filter((task) => task.scheduledOn === day))
      return () => listeners.delete(watch)
    },
    // Today on the phone lists through watchDay; the lists come with #198.
    watchList: () => () => {},
    watchCounts: () => () => {},
    // The last list and the empty storage come with #200.
    watchEmpty: () => () => {},
    readViewState: async () => ({
      module: 'tasks',
      list: 'today',
      occurrence: null,
      sidebarHidden: false,
    }),
    saveViewState: async () => {},
    unsentChanges: async () => 0,
    async close() {
      space.closed = true
      listeners.clear()
    },
  }
}

let stopFollowing = () => {}

beforeEach(async () => {
  files = new Map()
  spaces = []
  failWrites = false
  openGuestTasks.mockReset()
  openGuestTasks.mockImplementation(({ database }) =>
    fakeSpace(database as unknown as FakeDatabase, { state: 'local' }),
  )
  openAccountTasks.mockReset()
  openAccountTasks.mockImplementation(({ database }) =>
    fakeSpace(database as unknown as FakeDatabase, { state: 'pending' }),
  )
  mockRequest.mockImplementation(async () => new Response(null, { status: 401 }))
  await accountStore.restore()
  if (accountStore.account || accountStore.lapsed) await accountStore.signOut()
  stopFollowing = followWorkspaceTasks()
})

afterEach(() => stopFollowing())

async function renderToday() {
  const client = new QueryClient()
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  )
  return render(<TodayPage />, { wrapper })
}

/** «＋» opens the create sheet; «Готово» adds the task for today. */
async function createTask(title: string) {
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Новая задача' })))
  await act(() => fireEvent.changeText(screen.getByLabelText('Название'), title))
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Готово' })))
}

/** Today in the device time zone as `YYYY-MM-DD`: the Swedish locale writes dates that way. */
const today = () => new Date().toLocaleDateString('sv-SE')

test('the guest starts with an empty Today and adds a task for today with ＋', async () => {
  await renderToday()
  expect(await screen.findByText('На сегодня задач нет')).toBeVisible()
  expect(screen.getByText('Добавьте задачу кнопкой ＋')).toBeVisible()

  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Новая задача' })))
  expect(screen.getByText('Входящие · Сегодня')).toBeVisible()
  // «Готово» waits for a title.
  expect(screen.getByRole('button', { name: 'Готово' })).toBeDisabled()
  await act(() => fireEvent.changeText(screen.getByLabelText('Название'), '   '))
  expect(screen.getByRole('button', { name: 'Готово' })).toBeDisabled()
  await act(() => fireEvent.changeText(screen.getByLabelText('Название'), 'Позвонить в банк'))
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Готово' })))

  expect(screen.queryByLabelText('Название')).toBeNull()
  const list = screen.getByLabelText('Задачи на сегодня')
  expect(within(list).getByText('Позвонить в банк')).toBeVisible()
  expect(within(list).getByText('Сегодня')).toBeVisible()
  expect(screen.queryByText('На сегодня задач нет')).toBeNull()
  // The guest's own file, never connected: the account's space is not opened at all.
  expect(openAccountTasks).not.toHaveBeenCalled()
  expect(openGuestTasks.mock.calls[0]![0].database).toMatchObject({
    options: {
      schema: { name: 'guest schema' },
      database: { dbFilename: 'tasks.sqlite', dbLocation: 'guest' },
    },
  })
  expect(files.get('guest')).toEqual([
    expect.objectContaining({ title: 'Позвонить в банк', scheduledOn: today() }),
  ])
})

test('the guest marks a task, plans and removes its time, and finds it all after a restart', async () => {
  await renderToday()
  await createTask('Позвонить в банк')
  const open = screen.getByRole('checkbox', { name: 'Позвонить в банк' })
  await act(() => fireEvent.press(open))
  expect(screen.getByRole('checkbox', { name: 'Позвонить в банк, выполнено' })).toBeChecked()

  // The title opens the details; the chip opens «Расписание» without a time yet.
  await act(() =>
    fireEvent.press(screen.getByRole('button', { name: 'Позвонить в банк, Сегодня' })),
  )
  expect(screen.getByText('Детали задачи')).toBeVisible()
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Сегодня' })))
  expect(screen.getByRole('button', { name: 'Убрать время' })).toBeDisabled()
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Время, Не задано' })))
  await act(() => fireEvent.press(screen.getByRole('adjustable', { name: 'Колесо времени' })))
  // «Отмена» leaves the task without a time.
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Отмена' })))
  expect(screen.queryByText('Расписание')).toBeNull()
  expect(screen.getByRole('button', { name: 'Сегодня' })).toBeVisible()

  // «Готово» saves the time the wheel shows.
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Сегодня' })))
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Время, Не задано' })))
  await act(() => fireEvent.press(screen.getByRole('adjustable', { name: 'Колесо времени' })))
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Готово' })))
  expect(screen.queryByText('Расписание')).toBeNull()
  expect(screen.getByRole('button', { name: 'Сегодня · 10:30' })).toBeVisible()

  // «Выполнено» in the details unmarks it, «Выполнить» marks it again, «Назад» returns.
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Выполнено' })))
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Выполнить' })))
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Назад' })))
  expect(screen.getByText('Сегодня, 10:30')).toBeVisible()

  // The app starts again: the guest's file still holds the task, its time and its mark.
  await screen.unmount()
  stopFollowing()
  expect(spaces.every(({ closed }) => closed)).toBe(true)
  stopFollowing = followWorkspaceTasks()
  await renderToday()
  expect(await screen.findByRole('checkbox', { name: 'Позвонить в банк, выполнено' })).toBeChecked()
  expect(screen.getByText('Сегодня, 10:30')).toBeVisible()
  expect(files.get('guest')).toEqual([
    expect.objectContaining({ completed: true, completedAt: '2026-12-21T09:15:00.000Z' }),
  ])

  // «Убрать время» removes the time once «Готово» saves it.
  await act(() =>
    fireEvent.press(screen.getByRole('button', { name: 'Позвонить в банк, Сегодня, 10:30' })),
  )
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Сегодня · 10:30' })))
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Убрать время' })))
  expect(screen.getByRole('button', { name: 'Время, Не задано' })).toBeVisible()
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Готово' })))
  expect(screen.getByRole('button', { name: 'Сегодня' })).toBeVisible()
  expect(files.get('guest')).toEqual([expect.objectContaining({ plannedTime: null })])
})

test('a failed write tells so and keeps the typed title and the chosen time', async () => {
  await renderToday()
  failWrites = true
  await createTask('Позвонить в банк')
  expect(await screen.findByText('Не удалось создать задачу. Повторите попытку.')).toBeVisible()
  expect(screen.getByLabelText('Название')).toHaveDisplayValue('Позвонить в банк')
  failWrites = false
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Готово' })))
  expect(screen.queryByLabelText('Название')).toBeNull()
  expect(screen.getByText('Позвонить в банк')).toBeVisible()

  await act(() =>
    fireEvent.press(screen.getByRole('button', { name: 'Позвонить в банк, Сегодня' })),
  )
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Сегодня' })))
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Время, Не задано' })))
  await act(() => fireEvent.press(screen.getByRole('adjustable', { name: 'Колесо времени' })))
  failWrites = true
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Готово' })))
  expect(await screen.findByText('Не удалось сохранить задачу. Повторите попытку.')).toBeVisible()
  expect(screen.getByText('10:30')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Сегодня' })).toBeVisible()
  failWrites = false
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Готово' })))
  expect(screen.getByRole('button', { name: 'Сегодня · 10:30' })).toBeVisible()

  // A failed mark tells so too.
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Назад' })))
  failWrites = true
  await act(() => fireEvent.press(screen.getByRole('checkbox', { name: 'Позвонить в банк' })))
  expect(await screen.findByText('Не удалось изменить отметку. Повторите попытку.')).toBeVisible()
  expect(screen.getByRole('checkbox', { name: 'Позвонить в банк' })).not.toBeChecked()
})

test('the demo task of an earlier version is gone: the guest sees an empty Today', async () => {
  stopFollowing()
  mockStorage.set('steady.today.demo.guest', JSON.stringify({ minutes: 540, completed: true }))
  mockStorage.set('steady.today.demo.' + accountA.id, JSON.stringify({ minutes: 0 }))
  mockStorage.set('steady.other', 'kept')
  stopFollowing = followWorkspaceTasks()
  await renderToday()
  expect(await screen.findByText('На сегодня задач нет')).toBeVisible()
  expect(screen.queryByText('Подготовить план на день')).toBeNull()
  expect([...mockStorage.keys()]).toEqual(['steady.other'])
})

/** sso and Focus of the stand accept A; Today switches to its space. */
async function signIn() {
  mockRequest.mockImplementation(async (request) => {
    const path = new URL(request.url).pathname
    if (path.endsWith('/sessions'))
      return Response.json({ access_token: `${accountA.id}.1`, refresh_token: 'r1' })
    if (path.endsWith('/account')) return Response.json(accountA)
    return new Response(null, { status: 204 })
  })
  let signedIn = false
  await act(async () => {
    signedIn = await accountStore.signIn({ email: accountA.email, password: 'test-password' })
  })
  expect(signedIn).toBe(true)
}

const accountFile = 'accounts/' + accountA.id

/** Tasks that reach the account's file from Focus, as PowerSync writes them. */
async function synced(tasks: Partial<TaskOccurrence>[]) {
  files.set(
    accountFile,
    tasks.map((task, index) => ({
      id: 'synced-' + index,
      taskId: 'synced-task-' + index,
      title: 'Задача ' + index,
      completed: false,
      delivery: { state: 'confirmed' },
      scheduledOn: today(),
      plannedTime: null,
      completedAt: null,
      ...task,
    })),
  )
  await act(() =>
    spaces
      .filter(({ file }) => file === accountFile)
      .at(-1)!
      .publish(),
  )
}

test('an account adds a task with ＋ to its own space and changes it like the guest', async () => {
  await renderToday()
  await signIn()
  expect(await screen.findByText('На сегодня задач нет')).toBeVisible()
  expect(openAccountTasks.mock.calls[0]![0]).toMatchObject({
    owner: accountA.id,
    database: {
      options: {
        schema: { name: 'account schema' },
        database: { dbFilename: 'tasks.sqlite', dbLocation: accountFile },
      },
    },
  })

  await createTask('Задача A')
  // The new task waits for Focus until it leaves the queue.
  expect(screen.getByText('Ожидает отправки')).toBeVisible()
  await act(() =>
    fireEvent.press(screen.getByRole('checkbox', { name: 'Задача A, Ожидает отправки' })),
  )
  expect(
    screen.getByRole('checkbox', { name: 'Задача A, выполнено, Ожидает отправки' }),
  ).toBeChecked()
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Задача A, Сегодня' })))
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Сегодня' })))
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Время, Не задано' })))
  await act(() => fireEvent.press(screen.getByRole('adjustable', { name: 'Колесо времени' })))
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Готово' })))
  expect(screen.getByRole('button', { name: 'Сегодня · 10:30' })).toBeVisible()
  expect(files.get(accountFile)).toEqual([
    expect.objectContaining({ title: 'Задача A', completed: true, plannedTime: 630 }),
  ])
  expect(files.get('guest')).toBeUndefined()
})

test('a failed write of an account tells so and keeps the typed title and the chosen time', async () => {
  await renderToday()
  await signIn()
  failWrites = true
  await createTask('Задача A')
  expect(await screen.findByText('Не удалось создать задачу. Повторите попытку.')).toBeVisible()
  expect(screen.getByLabelText('Название')).toHaveDisplayValue('Задача A')
  failWrites = false
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Готово' })))
  expect(await screen.findByText('Задача A')).toBeVisible()

  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Задача A, Сегодня' })))
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Сегодня' })))
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Время, Не задано' })))
  await act(() => fireEvent.press(screen.getByRole('adjustable', { name: 'Колесо времени' })))
  failWrites = true
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Готово' })))
  expect(await screen.findByText('Не удалось сохранить задачу. Повторите попытку.')).toBeVisible()
  expect(screen.getByText('10:30')).toBeVisible()
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Отмена' })))
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Выполнить' })))
  expect(await screen.findByText('Не удалось изменить отметку. Повторите попытку.')).toBeVisible()
  expect(files.get(accountFile)).toEqual([
    expect.objectContaining({ title: 'Задача A', completed: false, plannedTime: null }),
  ])
})

test('the guest and an account never see each other’s tasks, and the account keeps its file', async () => {
  await renderToday()
  await createTask('Задача гостя')
  await signIn()
  expect(await screen.findByText('На сегодня задач нет')).toBeVisible()
  expect(screen.queryByText('Задача гостя')).toBeNull()
  expect(spaces.find(({ file }) => file === 'guest')!.closed).toBe(true)
  await createTask('Неотправленная задача A')
  expect(screen.getByText('Неотправленная задача A')).toBeVisible()

  await act(() => accountStore.signOut())
  expect(await screen.findByText('Задача гостя')).toBeVisible()
  expect(screen.queryByText('Неотправленная задача A')).toBeNull()
  expect(spaces.find(({ file }) => file === accountFile)!.closed).toBe(true)
  // The account's file and its queue stay on the device for its next sign-in.
  expect(files.get(accountFile)).toEqual([
    expect.objectContaining({ title: 'Неотправленная задача A' }),
  ])

  await signIn()
  expect(await screen.findByText('Неотправленная задача A')).toBeVisible()
  expect(screen.queryByText('Задача гостя')).toBeNull()
})

test('tasks from Focus arrive in the open list with how far each change got', async () => {
  await renderToday()
  await signIn()
  await synced([{ title: 'С Mac', plannedTime: 540 }])
  expect(await screen.findByText('С Mac')).toBeVisible()
  expect(screen.getByText('Сегодня, 09:00')).toBeVisible()

  await synced([
    { title: 'Без сети', completed: true, delivery: { state: 'pending' } },
    { title: 'После выхода', completed: true, delivery: { state: 'signInRequired' } },
    { title: 'Отклонено', delivery: { state: 'rejected', reason: 'refused' } },
    { title: 'Конфликт', completed: true, delivery: { state: 'conflict', confirmed: false } },
    { title: 'Доставлено' },
  ])
  expect(screen.queryByText('С Mac')).toBeNull()
  expect(screen.getByText('Ожидает отправки')).toBeVisible()
  expect(screen.getByText('Войдите для синхронизации')).toBeVisible()
  expect(screen.getByText('Не отправлено: сервер отклонил изменение')).toBeVisible()
  expect(screen.getByText('Конфликт: на сервере задача не выполнена')).toBeVisible()
  expect(screen.getByRole('checkbox', { name: 'Доставлено' })).toBeEnabled()
  // Until the user can choose between the local and Focus's mark, it stays.
  const conflict = screen.getByRole('checkbox', {
    name: 'Конфликт, выполнено, Конфликт: на сервере задача не выполнена',
  })
  expect(conflict).toBeDisabled()
  await act(() => fireEvent.press(conflict))
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Конфликт, Сегодня' })))
  expect(screen.getByRole('button', { name: 'Выполнено' })).toBeDisabled()
  expect(files.get(accountFile)!.find(({ title }) => title === 'Конфликт')!.completed).toBe(true)
})

test('▶ opens the time tools, none of which is available yet', async () => {
  await renderToday()
  await createTask('Позвонить в банк')
  await act(() =>
    fireEvent.press(screen.getByRole('button', { name: 'Инструменты времени: Позвонить в банк' })),
  )
  for (const tool of ['Помодоро', 'Настроить помодоро…', 'Секундомер'])
    expect(screen.getByRole('menuitem', { name: tool + ', появится позже' })).toBeDisabled()
  expect(screen.getAllByText('Появится позже')).toHaveLength(3)

  // A tap outside closes the menu.
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Закрыть меню' })))
  expect(screen.queryByRole('menuitem', { name: 'Помодоро, появится позже' })).toBeNull()
})
