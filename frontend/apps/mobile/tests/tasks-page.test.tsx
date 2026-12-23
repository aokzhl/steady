import type {
  GuestTaskPorts,
  TaskList,
  TaskOccurrence,
  TaskSpace,
  TaskSyncPorts,
} from '@steady/task-sync'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, fireEvent, render, screen, within } from '@testing-library/react-native'
import { router } from 'expo-router'
import type { ReactNode } from 'react'
import { Alert } from 'react-native'
import { accountStore } from '@/modules/account'
import { followWorkspaceTasks } from '@/modules/task-space'
import { WorkspacePage } from '@/pages/workspace-page'
import { device, fakeSpace } from './fake-task-space'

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

const { openAccountTasks, openGuestTasks } = jest.requireMock<{
  openAccountTasks: jest.Mock<TaskSpace, [TaskSyncPorts]>
  openGuestTasks: jest.Mock<TaskSpace, [GuestTaskPorts]>
}>('@steady/task-sync')

const accountA = { id: 'ead06aae-43ad-4178-96e7-9e83d159c4a0', email: 'a@example.test' }
const accountB = { id: '01e5e0dc-b55f-4281-a7cd-7974a4b8fa78', email: 'b@example.test' }

let stopFollowing = () => {}

beforeEach(async () => {
  device.reset()
  openGuestTasks.mockReset()
  openGuestTasks.mockImplementation(({ database }) => fakeSpace(database, { state: 'local' }))
  openAccountTasks.mockReset()
  openAccountTasks.mockImplementation(({ database }) => fakeSpace(database, { state: 'pending' }))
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
  return render(<WorkspacePage />, { wrapper })
}

/** «＋» opens the create sheet; «Готово» adds the task for today. */
async function createTask(title: string) {
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Новая задача' })))
  await act(() => fireEvent.changeText(screen.getByLabelText('Название'), title))
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Готово' })))
}

/** In «Расписание» without a time the user opens the time and turns its wheel. */
async function turnWheel() {
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Время, не задано' })))
  expect(screen.getByRole('button', { name: 'Убрать время' })).toBeDisabled()
  await act(() => fireEvent.press(screen.getByRole('button', { name: /^Плановое время/ })))
  await act(() => fireEvent.press(screen.getByRole('adjustable', { name: 'Колесо времени' })))
}

/** Today in the device time zone as `YYYY-MM-DD`: the Swedish locale writes dates that way. */
const today = () => new Date().toLocaleDateString('sv-SE')

test('the guest starts with an empty Today and adds a task for today with ＋', async () => {
  await renderToday()
  expect(await screen.findByText('Задач пока нет')).toBeVisible()
  expect(screen.getByText('Добавьте первую задачу кнопкой ＋')).toBeVisible()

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
  expect(screen.queryByText('Задач пока нет')).toBeNull()
  // The guest's own file, never connected: the account's space is not opened at all.
  expect(openAccountTasks).not.toHaveBeenCalled()
  expect(openGuestTasks.mock.calls[0]![0].database).toMatchObject({
    options: {
      schema: { name: 'guest schema' },
      database: { dbFilename: 'tasks.sqlite', dbLocation: 'guest' },
    },
  })
  expect(device.files.get('guest')).toEqual([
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
  await turnWheel()
  // «Отмена» leaves the task without a time.
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Отмена' })))
  expect(screen.queryByText('Расписание')).toBeNull()
  expect(screen.getByRole('button', { name: 'Сегодня' })).toBeVisible()

  // «Готово» saves the time the wheel shows.
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Сегодня' })))
  await turnWheel()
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
  expect(device.spaces.every(({ closed }) => closed)).toBe(true)
  stopFollowing = followWorkspaceTasks()
  await renderToday()
  expect(await screen.findByRole('checkbox', { name: 'Позвонить в банк, выполнено' })).toBeChecked()
  expect(screen.getByText('Сегодня, 10:30')).toBeVisible()
  expect(device.files.get('guest')).toEqual([
    expect.objectContaining({ completed: true, completedAt: expect.any(String) }),
  ])

  // «Убрать время» removes the time once «Готово» saves it.
  await act(() =>
    fireEvent.press(screen.getByRole('button', { name: 'Позвонить в банк, Сегодня, 10:30' })),
  )
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Сегодня · 10:30' })))
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Время, 10:30' })))
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Убрать время' })))
  expect(screen.getByRole('button', { name: 'Время, не задано' })).toBeVisible()
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Готово' })))
  expect(screen.getByRole('button', { name: 'Сегодня' })).toBeVisible()
  expect(device.files.get('guest')).toEqual([expect.objectContaining({ plannedTime: null })])
})

test('a failed write tells so and keeps the typed title and the chosen time', async () => {
  await renderToday()
  device.failWrites = true
  await createTask('Позвонить в банк')
  expect(await screen.findByText('Не удалось создать задачу. Повторите попытку.')).toBeVisible()
  expect(screen.getByLabelText('Название')).toHaveDisplayValue('Позвонить в банк')
  device.failWrites = false
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Готово' })))
  expect(screen.queryByLabelText('Название')).toBeNull()
  expect(screen.getByText('Позвонить в банк')).toBeVisible()

  await act(() =>
    fireEvent.press(screen.getByRole('button', { name: 'Позвонить в банк, Сегодня' })),
  )
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Сегодня' })))
  await turnWheel()
  device.failWrites = true
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Готово' })))
  expect(await screen.findByText('Не удалось сохранить задачу. Повторите попытку.')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Время, 10:30' })).toBeVisible()
  device.failWrites = false
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Готово' })))
  expect(screen.getByRole('button', { name: 'Сегодня · 10:30' })).toBeVisible()

  // A failed mark tells so too.
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Назад' })))
  device.failWrites = true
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
  expect(await screen.findByText('Задач пока нет')).toBeVisible()
  expect(screen.queryByText('Подготовить план на день')).toBeNull()
  expect([...mockStorage.keys()]).toEqual(['steady.other'])
})

/** sso and Focus of the stand accept `account`, A by default; the page switches to its space. */
async function signIn(account = accountA) {
  mockRequest.mockImplementation(async (request) => {
    const path = new URL(request.url).pathname
    if (path.endsWith('/sessions'))
      return Response.json({ access_token: `${account.id}.1`, refresh_token: 'r1' })
    if (path.endsWith('/account')) return Response.json(account)
    return new Response(null, { status: 204 })
  })
  let signedIn = false
  await act(async () => {
    signedIn = await accountStore.signIn({ email: account.email, password: 'test-password' })
  })
  expect(signedIn).toBe(true)
}

const accountFile = 'accounts/' + accountA.id

/** Tasks that reach the account's file from Focus, as PowerSync writes them. */
async function synced(tasks: Partial<TaskOccurrence>[]) {
  device.files.set(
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
    device.spaces
      .filter(({ file }) => file === accountFile)
      .at(-1)!
      .publish(),
  )
}

test('an account adds a task with ＋ to its own space and changes it like the guest', async () => {
  await renderToday()
  await signIn()
  expect(await screen.findByText('Задач пока нет')).toBeVisible()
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
  await turnWheel()
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Готово' })))
  expect(screen.getByRole('button', { name: 'Сегодня · 10:30' })).toBeVisible()
  expect(device.files.get(accountFile)).toEqual([
    expect.objectContaining({ title: 'Задача A', completed: true, plannedTime: 630 }),
  ])
  expect(device.files.get('guest')).toBeUndefined()
})

test('a failed write of an account tells so and keeps the typed title and the chosen time', async () => {
  await renderToday()
  await signIn()
  device.failWrites = true
  await createTask('Задача A')
  expect(await screen.findByText('Не удалось создать задачу. Повторите попытку.')).toBeVisible()
  expect(screen.getByLabelText('Название')).toHaveDisplayValue('Задача A')
  device.failWrites = false
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Готово' })))
  expect(await screen.findByText('Задача A')).toBeVisible()

  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Задача A, Сегодня' })))
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Сегодня' })))
  await turnWheel()
  device.failWrites = true
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Готово' })))
  expect(await screen.findByText('Не удалось сохранить задачу. Повторите попытку.')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Время, 10:30' })).toBeVisible()
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Отмена' })))
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Выполнить' })))
  expect(await screen.findByText('Не удалось изменить отметку. Повторите попытку.')).toBeVisible()
  expect(device.files.get(accountFile)).toEqual([
    expect.objectContaining({ title: 'Задача A', completed: false, plannedTime: null }),
  ])
})

test('the guest and an account never see each other’s tasks, and the account keeps its file', async () => {
  await renderToday()
  await createTask('Задача гостя')
  await signIn()
  expect(await screen.findByText('Задач пока нет')).toBeVisible()
  expect(screen.queryByText('Задача гостя')).toBeNull()
  expect(device.spaces.find(({ file }) => file === 'guest')!.closed).toBe(true)
  await createTask('Неотправленная задача A')
  expect(screen.getByText('Неотправленная задача A')).toBeVisible()

  await act(() => accountStore.signOut())
  expect(await screen.findByText('Задача гостя')).toBeVisible()
  expect(screen.queryByText('Неотправленная задача A')).toBeNull()
  expect(device.spaces.find(({ file }) => file === accountFile)!.closed).toBe(true)
  // The account's file and its queue stay on the device for its next sign-in.
  expect(device.files.get(accountFile)).toEqual([
    expect.objectContaining({ title: 'Неотправленная задача A' }),
  ])

  await signIn()
  expect(await screen.findByText('Неотправленная задача A')).toBeVisible()
  expect(screen.queryByText('Задача гостя')).toBeNull()
})

test('an account undoes only what it added itself: the notice of the guest is gone', async () => {
  await renderToday()
  await createTask('Задача гостя')
  expect(screen.getByRole('button', { name: 'Отменить' })).toBeVisible()
  await signIn()
  expect(await screen.findByText('Задач пока нет')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Отменить' })).toBeNull()

  await createTask('Задача A')
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Отменить' })))
  expect(await screen.findByText('Задач пока нет')).toBeVisible()
  expect(device.files.get(accountFile)).toEqual([])
  expect(device.files.get('guest')).toEqual([expect.objectContaining({ title: 'Задача гостя' })])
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
  expect(device.files.get(accountFile)!.find(({ title }) => title === 'Конфликт')!.completed).toBe(
    true,
  )
})

test('the details of an account tell how far a title and a priority got', async () => {
  await renderToday()
  await signIn()
  await synced([
    { title: 'Правка в пути', priority: 'high', delivery: { state: 'pending' } },
    { title: 'Другое название', delivery: { state: 'conflict', group: 'title' } },
    { title: 'Чужая задача', delivery: { state: 'rejected', reason: 'refused' } },
  ])
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Правка в пути, Сегодня' })))
  // One note in the row and one in the details, not one for each field.
  expect(screen.getAllByText('Ожидает отправки')).toHaveLength(2)
  expect(screen.getByRole('button', { name: 'Приоритет: Высокий' })).toBeEnabled()
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Назад' })))

  // Another title in Focus leaves the local one free to change.
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Другое название, Сегодня' })))
  expect(screen.getAllByText('Конфликт: на сервере другое название')).toHaveLength(2)
  expect(screen.getByLabelText('Название задачи')).toBeEnabled()
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Назад' })))

  // A task Focus refused can no longer be changed.
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Чужая задача, Сегодня' })))
  expect(screen.getAllByText('Не отправлено: сервер отклонил изменение')).toHaveLength(2)
  expect(screen.getByLabelText('Название задачи')).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Приоритет: Без приоритета' })).toBeDisabled()
})

test('a task whose creation Focus refused is discarded from this device after a question', async () => {
  const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
  const answer = (name: string) =>
    act(async () => alert.mock.lastCall![2]!.find(({ text }) => text === name)!.onPress?.())
  const press = (name: string) => act(() => fireEvent.press(screen.getByRole('button', { name })))
  await renderToday()
  await signIn()
  await synced([
    { title: 'Чужая задача', delivery: { state: 'rejected', reason: 'refused' } },
    { title: 'Своя задача' },
  ])
  await press('Чужая задача, Сегодня')
  await press('Удалить задачу')
  expect(alert.mock.lastCall!.slice(0, 2)).toEqual([
    'Удалить задачу с этого устройства?',
    'Сервер её не принял, восстановить будет нельзя.',
  ])
  expect(alert.mock.lastCall![2]!.map(({ text }) => text)).toEqual(['Отмена', 'Удалить'])
  await answer('Отмена')
  expect(screen.getByRole('header', { name: 'Детали задачи' })).toBeVisible()

  device.failWrites = true
  await press('Удалить задачу')
  await answer('Удалить')
  expect(await screen.findByText('Не удалось удалить задачу. Повторите попытку.')).toBeVisible()
  device.failWrites = false
  await press('Удалить задачу')
  await answer('Удалить')
  // Nothing of it stays, so there is nothing to undo.
  expect(screen.queryByRole('header', { name: 'Детали задачи' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Отменить' })).toBeNull()
  expect(device.files.get(accountFile)).toEqual([expect.objectContaining({ title: 'Своя задача' })])
  await showList('deleted')
  expect(await screen.findByText('Удалённых задач нет')).toBeVisible()
  alert.mockRestore()
})

test('the guest and each account have a draft of their own', async () => {
  const press = (name: string) => act(() => fireEvent.press(screen.getByRole('button', { name })))
  async function leaveDraft(title: string) {
    await press('Новая задача')
    await act(() => fireEvent.changeText(screen.getByLabelText('Название'), title))
    await press('Подробнее')
    await press('Назад')
  }
  async function expectDraft(title: string) {
    await press('Новая задача')
    await press('Продолжить черновик')
    expect(screen.getByLabelText('Название')).toHaveDisplayValue(title)
    await press('Назад')
  }
  await renderToday()
  await leaveDraft('Черновик гостя')
  await signIn(accountA)
  await leaveDraft('Черновик A')
  await act(() => accountStore.signOut())
  await expectDraft('Черновик гостя')
  await signIn(accountB)
  await leaveDraft('Черновик B')
  await act(() => accountStore.signOut())
  await signIn(accountA)
  await expectDraft('Черновик A')
})

test('a title typed before «Продолжить черновик» does not move to another space', async () => {
  const press = (name: string) => act(() => fireEvent.press(screen.getByRole('button', { name })))
  const typed = () => screen.getByLabelText('Название')
  await renderToday()
  await press('Новая задача')
  await act(() => fireEvent.changeText(typed(), 'Черновик гостя'))
  await press('Подробнее')
  await press('Назад')
  await press('Новая задача')
  await act(() => fireEvent.changeText(typed(), 'Купить билеты'))
  await press('Продолжить черновик')
  await press('Назад')

  await signIn()
  await press('Новая задача')
  expect(typed()).toHaveDisplayValue('')
  await press('Назад')
  await act(() => accountStore.signOut())
  await press('Новая задача')
  expect(typed()).toHaveDisplayValue('')
})

test('▶ opens the time tools, of which only the stopwatch is available yet', async () => {
  await renderToday()
  await createTask('Позвонить в банк')
  await act(() =>
    fireEvent.press(screen.getByRole('button', { name: 'Инструменты времени: Позвонить в банк' })),
  )
  for (const tool of ['Помодоро', 'Настроить помодоро…'])
    expect(screen.getByRole('menuitem', { name: tool + ', появится позже' })).toBeDisabled()
  expect(screen.getAllByText('Появится позже')).toHaveLength(2)
  expect(screen.getByRole('menuitem', { name: 'Секундомер' })).toBeEnabled()

  // A tap outside closes the menu.
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Закрыть меню' })))
  expect(screen.queryByRole('menuitem', { name: 'Помодоро, появится позже' })).toBeNull()
})

/** ☰ opens the drawer and its item with this id shows that list. */
async function showList(list: TaskList) {
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Списки и проекты' })))
  await act(() => fireEvent.press(screen.getByTestId('list-' + list)))
}

test('the guest and each account return to their own last list', async () => {
  await renderToday()
  expect(await screen.findByRole('header', { name: 'Сегодня' })).toBeVisible()
  await showList('tomorrow')
  await signIn()
  expect(await screen.findByRole('header', { name: 'Сегодня' })).toBeVisible()
  await showList('inbox')

  await act(() => accountStore.signOut())
  expect(await screen.findByRole('header', { name: 'Завтра' })).toBeVisible()
  await signIn(accountB)
  expect(await screen.findByRole('header', { name: 'Сегодня' })).toBeVisible()
  await showList('completed')

  await act(() => accountStore.signOut())
  expect(await screen.findByRole('header', { name: 'Завтра' })).toBeVisible()
  await signIn()
  expect(await screen.findByRole('header', { name: 'Входящие' })).toBeVisible()
  await act(() => accountStore.signOut())
  await signIn(accountB)
  expect(await screen.findByRole('header', { name: 'Выполненные' })).toBeVisible()
})

test('a task deleted on another device leaves Today and returns once it is restored', async () => {
  await renderToday()
  await signIn()
  await createTask('Позвонить в банк')
  await createTask('Купить хлеб')
  const list = () => within(screen.getByLabelText('Задачи на сегодня'))
  const tasks = openAccountTasks.mock.results.at(-1)!.value as TaskSpace
  const { taskId } = device.files.get('accounts/' + accountA.id)![0]!
  await act(() => tasks.deleteTask(taskId))
  expect(list().queryByText('Позвонить в банк')).toBeNull()
  expect(list().getByText('Купить хлеб')).toBeVisible()
  for (const other of ['all', 'inbox', 'completed'] as const) {
    await showList(other)
    expect(screen.queryByText('Позвонить в банк')).toBeNull()
  }
  await showList('today')
  await act(() => tasks.restoreTask(taskId))
  expect(list().getByText('Позвонить в банк')).toBeVisible()
})

test('the drawer closes when sso closes the session, so the sign-in page is not under it', async () => {
  await renderToday()
  await signIn()
  await showList('tomorrow')
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Списки и проекты' })))
  expect(screen.getByTestId('list-tomorrow')).toBeVisible()
  mockRequest.mockImplementation(async () => new Response(null, { status: 401 }))
  await act(() => accountStore.restore())
  expect(accountStore.needsSignIn).toBe(true)
  expect(router.push).toHaveBeenCalledWith('/account')
  expect(screen.queryByTestId('list-tomorrow')).toBeNull()
  // The account's tasks stay on the page behind it.
  expect(screen.getByRole('header', { name: 'Завтра' })).toBeVisible()
})

test('an empty list of an account waits for its first load', async () => {
  device.firstLoad = 'loading'
  await renderToday()
  // The guest has nothing to load.
  expect(await screen.findByText('Задач пока нет')).toBeVisible()
  await signIn()
  expect(await screen.findByText('Загружаем задачи…')).toBeVisible()
  expect(screen.queryByText(/задач.* нет/i)).toBeNull()
  expect(screen.queryByText(/кнопкой ＋/)).toBeNull()

  const publish = () => act(() => device.spaces.at(-1)!.publish())
  device.firstLoad = 'offline'
  await publish()
  expect(screen.getByText('Нет связи. Задачи загрузятся, когда появится сеть.')).toBeVisible()
  // ＋ works meanwhile, and its task shows at once.
  await createTask('Без сети')
  expect(screen.getByText('Без сети')).toBeVisible()
  expect(screen.queryByText(/Нет связи/)).toBeNull()

  await showList('tomorrow')
  expect(screen.getByText(/Нет связи/)).toBeVisible()
  device.firstLoad = 'loaded'
  await publish()
  expect(screen.getByText('На завтра задач нет')).toBeVisible()
})

test('the calendar of an account tells no empty day before its first load', async () => {
  device.firstLoad = 'loading'
  await renderToday()
  await signIn()
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Календарь' })))
  expect(screen.getByText('Загружаем задачи…')).toBeVisible()
  expect(screen.queryByText('На этот день задач нет')).toBeNull()
  expect(screen.queryByText('Все задачи с датой')).toBeNull()
  device.firstLoad = 'loaded'
  await act(() => device.spaces.at(-1)!.publish())
  expect(screen.getByText('На этот день задач нет')).toBeVisible()
  expect(screen.getByText('Все задачи с датой')).toBeVisible()
})

test('the guest and an account search only their own tasks, and a switch closes the search', async () => {
  const press = (name: string) => act(() => fireEvent.press(screen.getByRole('button', { name })))
  const found = () =>
    screen.queryAllByTestId('search-result').map((row) => row.props.accessibilityLabel as string)
  await renderToday()
  await createTask('Лендинг гостя')
  await press('Поиск')
  expect(found()).toEqual(['Лендинг гостя'])
  device.firstLoad = 'loading'
  await signIn()
  expect(screen.queryByTestId('search')).toBeNull()

  await press('Поиск')
  // Its tasks are still to come from Focus, so nothing tells that there are none.
  expect(within(screen.getByTestId('search')).getByText('Загружаем задачи…')).toBeVisible()
  device.firstLoad = 'loaded'
  await synced([{ title: 'Лендинг аккаунта' }])
  await act(() => fireEvent.press(screen.getByTestId('search-everywhere')))
  await act(() => fireEvent.changeText(screen.getByLabelText('Поиск задач'), 'лендинг'))
  expect(found()).toEqual(['Лендинг аккаунта'])
})
