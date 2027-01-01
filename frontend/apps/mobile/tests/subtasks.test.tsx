import { act, fireEvent, screen, within } from '@testing-library/react-native'
import { Alert, AppState, type AppStateStatus } from 'react-native'
import { accountStore } from '@/modules/account'
import { saveUnsavedInput } from '@/shared/lib/unsaved-input'
import { device, type fakeSpace } from './fake-task-space'
import {
  aLabel,
  aProject,
  openLists,
  press,
  restartApp,
  showList,
  stopApp,
  systemBack,
  underSheets,
} from './task-page'

// Expo's Jest preset loads CommonJS. Exercise the same MobX store through its Node entry.
jest.mock('mobx', () => jest.requireActual('mobx/dist/index.js'))
jest.mock('mobx-react-lite', () => jest.requireActual('mobx-react-lite/dist/index.js'))
jest.mock('expo-router', () => ({ router: { push: jest.fn() }, usePathname: () => '/' }))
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

const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {})
/** Who follows the app going to the background and back. */
const appStateListeners = new Set<(state: AppStateStatus) => void>()
jest.spyOn(AppState, 'addEventListener').mockImplementation((_, listener) => {
  appStateListeners.add(listener as (state: AppStateStatus) => void)
  return {
    remove: () => appStateListeners.delete(listener as (state: AppStateStatus) => void),
  } as ReturnType<typeof AppState.addEventListener>
})
let clock: jest.SpyInstance | undefined
const timeIs = (moment: number) => {
  clock = jest.spyOn(Date, 'now').mockReturnValue(moment)
}

beforeEach(async () => {
  device.reset()
  alert.mockClear()
  await accountStore.restore()
})

afterEach(() => {
  stopApp()
  clock?.mockRestore()
})

const today = () => new Date().toLocaleDateString('sv-SE')
const stored = () => device.files.get('guest')!
const task = (title: string) => stored().find((each) => each.title === title)
/** The titles of the subtasks of a task in the file, in order. */
const childrenOf = (title: string) =>
  stored()
    .filter(({ parentId }) => parentId === task(title)!.taskId)
    .map((child) => child.title)
const tap = (label: string | RegExp) =>
  act(async () => void fireEvent.press(screen.getByRole('checkbox', { name: label })))
/** The rows of the list from the top: every task, and under an open one its subtasks. */
const rows = () =>
  screen
    .queryAllByTestId(/^(task|child)-title$/, underSheets)
    .map((row) => (row.props.accessibilityLabel as string).split(',')[0])
const arrow = (title: string) => screen.getByRole('button', { name: 'Подзадачи: ' + title })
/** Answers the system dialog on screen. */
const answer = (name: string) =>
  act(async () => alert.mock.lastCall![2]!.find(({ text }) => text === name)!.onPress?.())
/** What another device changed reaches this one. */
const otherDevice = (change: () => void) =>
  act(async () => {
    change()
    device.spaces.at(-1)!.publish()
  })
const appBecomes = (state: AppStateStatus) =>
  act(async () => [...appStateListeners].forEach((listener) => listener(state)))

const studio = aProject('Студия')
const design = aLabel('дизайн')
const urgent = aLabel('важное')

const layout = () => [
  { title: 'Макет', scheduledOn: today() },
  { title: 'Референсы', parentId: 'task-0', completed: true },
  { title: 'Черновик', parentId: 'task-0', labels: [urgent] },
  { title: 'Банк', scheduledOn: today() },
]

test('the arrow shows the subtasks under their task, and a restart keeps them open', async () => {
  await openLists(layout(), [], [urgent])
  expect(rows()).toEqual(['Макет', 'Банк'])
  expect(
    screen.getByRole('button', { name: 'Макет, Сегодня, Подзадачи: выполнено 1 из 2' }),
  ).toBeVisible()
  expect(screen.getByText('1/2')).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Подзадачи: Банк' })).toBeNull()
  expect(arrow('Макет')).toBeCollapsed()
  await press('Подзадачи: Макет')
  expect(arrow('Макет')).toBeExpanded()
  expect(rows()).toEqual(['Макет', 'Макет › Референсы', 'Макет › Черновик', 'Банк'])

  await restartApp()
  expect(rows()).toHaveLength(4)
  await showList(/^Все задачи/)
  expect(rows()).toHaveLength(4)
  await press('Подзадачи: Макет')
  expect(rows()).toEqual(['Макет', 'Банк'])
})

test('a task and its subtasks are marked apart, and a done one stays for an open subtask', async () => {
  await openLists(layout())
  await showList(/^Все задачи/)
  await tap('Макет')
  // The open subtask keeps it here, open for good.
  expect(task('Черновик')!.completed).toBe(false)
  expect(rows()).toEqual(['Макет', 'Макет › Референсы', 'Макет › Черновик', 'Банк'])
  expect(arrow('Макет')).toBeDisabled()
  expect(arrow('Макет')).toBeExpanded()
  await tap('Черновик')
  expect(rows()).toEqual(['Банк'])
  await showList(/^Выполненные/)
  expect(rows()).toEqual(['Макет'])

  // All subtasks done leave their task open.
  await tap('Макет, выполнено')
  await showList(/^Все задачи/)
  expect(rows()).toEqual(['Макет', 'Банк'])
  expect(screen.getByText('2/2')).toBeVisible()
})

test('a second quick tap does not mark the row that came under the finger', async () => {
  await openLists([
    { title: 'Макет', completed: true },
    { title: 'Черновик', parentId: 'task-0' },
    { title: 'Банк' },
    { title: 'Врач' },
  ])
  await showList(/^Все задачи/)
  timeIs(10_000)
  await tap('Черновик')
  timeIs(10_300)
  await tap('Банк')
  expect(task('Банк')!.completed).toBe(false)
  timeIs(10_600)
  await tap('Банк')
  expect(task('Банк')!.completed).toBe(true)
})

test('a task the filter keeps only for its subtask is dimmed and not marked from its row', async () => {
  await openLists(
    [
      { title: 'Макет', scheduledOn: today(), labels: [design] },
      { title: 'Черновик', parentId: 'task-0', labels: [urgent] },
      { title: 'Ревью', parentId: 'task-0' },
    ],
    [],
    [design, urgent],
  )
  await showList('важное')
  expect(rows()).toEqual(['Макет', 'Макет › Черновик'])
  expect(screen.getByRole('checkbox', { name: 'Макет' })).toBeDisabled()
  expect(screen.queryByRole('button', { name: 'Инструменты времени: Макет' })).toBeNull()
  expect(arrow('Макет')).toBeDisabled()
  expect(screen.getByText('Макет')).toHaveStyle({ opacity: 0.55 })
  expect(screen.getByText('0/2')).toBeVisible()
  expect(screen.getByTestId('found-count')).toHaveTextContent('0 задач')
  await tap('Черновик')
  expect(task('Черновик')!.completed).toBe(true)
  expect(task('Макет')!.completed).toBe(false)
})

const typed = () => screen.getByLabelText('Новая подзадача')
const type = (text: string) => act(() => fireEvent.changeText(typed(), text))
/** «Готово» on the keyboard, which leaves the field open. */
const submit = () => act(async () => void fireEvent(typed(), 'submitEditing'))
const sheet = (id: string) => within(screen.getByTestId(id))
const back = (id: string) =>
  act(async () => void fireEvent.press(sheet(id).getByRole('button', { name: 'Назад' })))

test('the details add subtasks one after another, mark them and count the done ones', async () => {
  await openLists([{ title: 'Макет', scheduledOn: today() }])
  await press('Макет, Сегодня')
  await type('Референсы')
  await submit()
  expect(typed()).toHaveDisplayValue('')
  await type('  Черновик ')
  // «Готово» twice adds it once.
  await act(async () => {
    fireEvent(typed(), 'submitEditing')
    fireEvent(typed(), 'submitEditing')
  })
  expect(childrenOf('Макет')).toEqual(['Референсы', 'Черновик'])
  timeIs(Date.now() + 1000)
  await tap('Референсы')
  expect(task('Референсы')!.completed).toBe(true)
  expect(task('Макет')!.completed).toBe(false)
  expect(screen.getByRole('header', { name: 'Подзадачи: выполнено 1 из 2' })).toBeVisible()
  // Leaving the details adds what is typed.
  await type('Отправить')
  await press('Назад')
  expect(childrenOf('Макет')).toEqual(['Референсы', 'Черновик', 'Отправить'])
  expect(screen.getByRole('button', { name: /^Макет, .*выполнено 1 из 3/ })).toBeVisible()
})

test('a second quick tap on «＋» does not mark the subtask that came to its place', async () => {
  await openLists([{ title: 'Макет', scheduledOn: today() }])
  await press('Макет, Сегодня')
  timeIs(10_000)
  await type('Черновик')
  await press('Добавить подзадачу')
  timeIs(10_200)
  await tap('Черновик')
  expect(task('Черновик')!.completed).toBe(false)
  timeIs(10_600)
  await tap('Черновик')
  expect(task('Черновик')!.completed).toBe(true)
})

test('leaving the field adds the title, also one the keyboard gives a moment later', async () => {
  await openLists([{ title: 'Макет', scheduledOn: today() }])
  await press('Макет, Сегодня')
  await act(() => fireEvent(typed(), 'focus'))
  await type('Референсы')
  expect(childrenOf('Макет')).toEqual([])
  await act(async () => void fireEvent(typed(), 'blur'))
  expect(childrenOf('Макет')).toEqual(['Референсы'])
  await act(async () => void fireEvent.changeText(typed(), 'Черновик'))
  expect(childrenOf('Макет')).toEqual(['Референсы', 'Черновик'])
  expect(typed()).toHaveDisplayValue('')
  // Typing in the field again waits for its end.
  await act(() => fireEvent(typed(), 'focus'))
  await type('Отправить')
  expect(childrenOf('Макет')).toHaveLength(2)
})

test('a subtask that could not be added stays typed, and closing asks about it', async () => {
  await openLists([{ title: 'Макет', scheduledOn: today() }])
  jest.spyOn(console, 'error').mockImplementation(() => {})
  await press('Макет, Сегодня')
  await type('Черновик')
  device.failWrites = true
  await submit()
  expect(screen.getByText('Не удалось добавить подзадачу. Повторите попытку.')).toBeVisible()
  expect(typed()).toHaveDisplayValue('Черновик')
  await press('Назад')
  expect(alert.mock.lastCall![0]).toBe('Подзадача не добавлена')
  expect(await saveUnsavedInput()).toBe(
    'Подзадача не добавлена. Если сменить аккаунт, её название пропадёт.',
  )
  device.failWrites = false
  await answer('Повторить')
  expect(screen.queryByTestId('task-details')).toBeNull()
  expect(childrenOf('Макет')).toEqual(['Черновик'])
  expect(await saveUnsavedInput()).toBeNull()

  await press(/^Макет, /)
  await type('я'.repeat(501))
  await press('Назад')
  expect(alert.mock.lastCall!.slice(0, 2)).toEqual([
    'Подзадача не добавлена',
    'Сократите название до 500 символов. Сейчас 501.',
  ])
  await answer('Отменить правку')
  expect(screen.queryByTestId('task-details')).toBeNull()
  expect(childrenOf('Макет')).toEqual(['Черновик'])
})

test('the app going to the background adds the typed subtask', async () => {
  await openLists([{ title: 'Макет', scheduledOn: today() }])
  await press('Макет, Сегодня')
  await type('Черновик')
  await appBecomes('inactive')
  expect(childrenOf('Макет')).toEqual([])
  await appBecomes('background')
  expect(childrenOf('Макет')).toEqual(['Черновик'])
})

test('a subtask typed while another device deletes the task is kept until it is restored', async () => {
  await openLists([{ title: 'Макет', scheduledOn: today() }])
  jest.spyOn(console, 'error').mockImplementation(() => {})
  await press('Макет, Сегодня')
  await type('Черновик')
  await otherDevice(() => {
    stored()[0]!.deletedAt = new Date().toISOString()
  })
  expect(screen.getByText('Не сохранено: Черновик')).toBeVisible()
  await press('Назад')
  expect(alert.mock.lastCall!.slice(0, 2)).toEqual([
    'Подзадача не добавлена',
    'Задача удалена на другом устройстве.',
  ])
  await answer('Восстановить')
  expect(task('Макет')!.deletedAt).toBeNull()
  expect(childrenOf('Макет')).toEqual(['Черновик'])
})

test('a subtask opens over its task with its own note and labels and the plan of the task', async () => {
  await openLists(
    [
      { title: 'Макет', project: studio, scheduledOn: today(), plannedTime: 780 },
      { title: 'Черновик', parentId: 'task-0', labels: [urgent], note: 'Две версии' },
    ],
    [studio],
    [design, urgent],
  )
  await press(/^Макет, /)
  await act(async () => void fireEvent.press(sheet('task-details').getByText('Черновик')))
  const child = sheet('child-details')
  expect(child.getByLabelText('Название подзадачи')).toHaveDisplayValue('Черновик')
  expect(child.getByRole('button', { name: 'Задача: Макет' })).toBeVisible()
  expect(child.getByLabelText('Расписание: Сегодня · 13:00')).toBeVisible()
  expect(child.getByLabelText('Проект: Студия')).toBeVisible()
  expect(child.getByText('Проект и расписание задаёт родитель.')).toBeVisible()
  expect(child.getByText('Две версии')).toBeVisible()
  // One level, and no priority.
  expect(child.queryByText('Подзадачи')).toBeNull()
  expect(child.queryByRole('button', { name: /^Приоритет/ })).toBeNull()
  await press('Убрать метку важное')
  expect(task('Черновик')!.labels).toEqual([])
  await act(() => fireEvent.changeText(child.getByLabelText('Название подзадачи'), 'Эскиз'))
  await act(async () => void fireEvent.press(child.getByRole('button', { name: 'Выполнить' })))
  expect(task('Эскиз')!.completed).toBe(true)
  expect(task('Макет')!.completed).toBe(false)

  // «←» goes back to the task, and so does the path.
  await back('child-details')
  expect(screen.queryByTestId('child-details')).toBeNull()
  expect(sheet('task-details').getByText('Эскиз')).toBeVisible()
  await act(async () => void fireEvent.press(sheet('task-details').getByText('Эскиз')))
  await press('Задача: Макет')
  expect(screen.queryByTestId('child-details')).toBeNull()
  expect(screen.getByTestId('task-details')).toBeVisible()

  // The project and the time of the task are the ones of the subtask at once.
  await act(async () => void fireEvent.press(sheet('task-details').getByText('Эскиз')))
  await otherDevice(() => {
    stored()[0]!.project = null
    stored()[0]!.plannedTime = null
  })
  expect(sheet('child-details').getByLabelText('Проект: Входящие')).toBeVisible()
  expect(sheet('child-details').getByLabelText('Расписание: Сегодня')).toBeVisible()
})

test('a subtask opened from its row leads to its task by the path', async () => {
  await openLists(layout())
  await press('Подзадачи: Макет')
  await press('Макет › Черновик')
  await press('Задача: Макет')
  expect(screen.queryByTestId('child-details')).toBeNull()
  expect(screen.getByLabelText('Название задачи')).toHaveDisplayValue('Макет')
  await back('task-details')
  expect(screen.queryByTestId('task-details')).toBeNull()
})

test('a deleted subtask comes back to its task by «Отменить» and from «Удалённые»', async () => {
  await openLists(layout())
  await press('Подзадачи: Макет')
  await press('Макет › Черновик')
  await press('Удалить подзадачу')
  expect(screen.getByText('Подзадача перемещена в «Удалённые»')).toBeVisible()
  expect(rows()).toEqual(['Макет', 'Макет › Референсы', 'Банк'])
  await press('Отменить')
  expect(rows()).toContain('Макет › Черновик')

  await press('Макет › Черновик')
  await press('Удалить подзадачу')
  await showList(/^Удалённые/)
  expect(rows()).toEqual(['Макет › Черновик'])
  await press('Восстановить: Черновик')
  await showList(/^Сегодня/)
  expect(rows()).toContain('Макет › Черновик')
})

test('a deleted task takes its subtasks and brings them back; one deleted before waits for it', async () => {
  await openLists([
    { title: 'Макет', scheduledOn: today() },
    { title: 'Черновик', parentId: 'task-0' },
    { title: 'Ревью', parentId: 'task-0', deletedAt: '2026-12-01T10:00:00.000Z' },
  ])
  await press(/^Макет, /)
  await press('Удалить задачу')
  await showList(/^Удалённые/)
  expect(rows()).toEqual(['Макет', 'Макет › Ревью'])
  const waits = 'Сначала восстановите задачу «Макет».'
  expect(screen.getByText(waits)).toBeVisible()
  expect(screen.getByRole('button', { name: 'Восстановить: Ревью' })).toBeDisabled()
  await press(/^Макет › Ревью/)
  expect(sheet('child-details').getByText(waits)).toBeVisible()
  expect(screen.queryByRole('button', { name: 'Восстановить' })).toBeNull()
  await back('child-details')
  await press('Восстановить: Макет')
  expect(screen.getByRole('button', { name: 'Восстановить: Ревью' })).toBeEnabled()
  await showList(/^Сегодня/)
  await press('Подзадачи: Макет')
  expect(rows()).toEqual(['Макет', 'Макет › Черновик'])
})

test('a note typed in a subtask whose task another device deletes comes back with the task', async () => {
  await openLists(layout())
  jest.spyOn(console, 'error').mockImplementation(() => {})
  await press('Подзадачи: Макет')
  await press('Макет › Черновик')
  const title = () => screen.getByLabelText('Название подзадачи')
  await act(() => fireEvent.changeText(title(), 'Эскиз'))
  await otherDevice(() => {
    task('Макет')!.deletedAt = new Date().toISOString()
  })
  expect(screen.getByText('Не сохранено: Эскиз')).toBeVisible()
  await systemBack('Детали задачи')
  expect(alert.mock.lastCall!.slice(0, 2)).toEqual([
    'Название не сохранено',
    'Задача «Макет» удалена на другом устройстве.',
  ])
  await answer('Восстановить')
  expect(task('Макет')!.deletedAt).toBeNull()
  expect(childrenOf('Макет')).toEqual(['Референсы', 'Эскиз'])
})

test('subtasks of an archived project can only be read', async () => {
  const archive = aProject('Архив', { archived: true })
  await openLists(
    [
      { title: 'Макет', project: archive },
      { title: 'Черновик', parentId: 'task-0' },
    ],
    [archive],
  )
  device.expanded.set('guest', ['task-0'])
  device.places.set('guest', { project: 'Архив' })
  await restartApp()
  expect(rows()).toEqual(['Макет', 'Макет › Черновик'])
  expect(screen.getByRole('checkbox', { name: 'Черновик' })).toBeDisabled()
  await press(/^Макет, Подзадачи/)
  expect(screen.queryByLabelText('Новая подзадача')).toBeNull()
  await back('task-details')
  await press('Макет › Черновик')
  expect(screen.queryByLabelText('Название подзадачи')).toBeNull()
  expect(screen.queryByRole('button', { name: 'Удалить подзадачу' })).toBeNull()
})

/** Opens the full form with the title «Макет». */
async function openForm() {
  await press('Новая задача')
  await act(() => fireEvent.changeText(screen.getByLabelText('Название'), 'Макет'))
  await press('Подробнее')
}
const draft = () => device.drafts.get('guest')
const childTitle = () => screen.getByLabelText('Название подзадачи')

test('the form gives a new task subtasks with their own notes and labels', async () => {
  await openLists([], [], [design, urgent])
  await openForm()
  await type('Референсы')
  await submit()
  await type('Черновик')
  await submit()
  expect(typed()).toHaveDisplayValue('')
  expect(screen.getByRole('header', { name: 'Подзадачи: выполнено 0 из 2' })).toBeVisible()
  timeIs(Date.now() + 1000)
  await press('Черновик')
  expect(childTitle()).toHaveDisplayValue('Черновик')
  await act(async () => {
    fireEvent.press(sheet('draft-subtask').getByRole('button', { name: 'Добавить метку' }))
  })
  await tap('важное')
  await act(async () => void fireEvent.press(screen.getByTestId('labels-done')))
  await act(async () => void fireEvent.press(screen.getByTestId('draft-subtask-done')))
  // The last title is a subtask too, without «Готово» on the keyboard.
  await type('Отправить')
  expect(stored()).toEqual([])

  await press('Назад')
  await restartApp()
  await press('Новая задача')
  await press('Продолжить черновик')
  expect(screen.getByRole('button', { name: 'Черновик' })).toBeVisible()
  await press('Создать задачу')
  expect(childrenOf('Макет')).toEqual(['Референсы', 'Черновик', 'Отправить'])
  expect(task('Черновик')!.labels).toEqual([expect.objectContaining({ name: 'важное' })])
  expect(task('Макет')!.labels).toEqual([])
  expect(draft()).toBeUndefined()
})

test('a subtask of the form is corrected before the task is created, and can be taken away', async () => {
  await openLists()
  await openForm()
  await type('я'.repeat(501))
  const long = 'Сократите название до 500 символов. Сейчас 501.'
  await press('Создать задачу')
  expect(screen.getByRole('alert', { name: long })).toBeVisible()
  expect(draft()).toMatchObject({ newChild: 'я'.repeat(501) })
  expect(stored()).toEqual([])
  await type('Черновик')
  await submit()

  timeIs(Date.now() + 1000)
  await press('Черновик')
  await act(() => fireEvent.changeText(childTitle(), 'я'.repeat(501)))
  await act(async () => void fireEvent.press(screen.getByTestId('draft-subtask-done')))
  expect(screen.getByRole('alert', { name: long })).toBeVisible()
  // The app is unloaded here: the draft has the title as it was typed, and creating tells of it.
  await restartApp()
  await press('Новая задача')
  await press('Продолжить черновик')
  await press('Создать задачу')
  expect(stored()).toEqual([])
  expect(childTitle()).toHaveDisplayValue('я'.repeat(501))
  await act(() => fireEvent.changeText(childTitle(), 'Эскиз'))
  // An emptied title gives way to a valid one only.
  await act(async () => void fireEvent.press(screen.getByTestId('draft-subtask-done')))
  await press('Эскиз')
  await act(() => fireEvent.changeText(childTitle(), ' '))
  await act(async () => void fireEvent.press(screen.getByTestId('draft-subtask-done')))
  expect(draft()!.children).toEqual([expect.objectContaining({ title: 'Эскиз' })])

  await press('Эскиз')
  await press('Удалить подзадачу')
  expect(alert.mock.lastCall![0]).toBe('Удалить подзадачу?')
  await answer('Удалить')
  expect(draft()!.children).toEqual([])
  await press('Создать задачу')
  expect(stored()).toHaveLength(1)
})

/** Opens the details of a subtask from the open details of its task. */
const openChild = (title: string) =>
  act(async () => void fireEvent.press(sheet('task-details').getByText(title)))

test('a slow deletion of a subtask does not close another one opened meanwhile', async () => {
  await openLists(layout())
  await press(/^Макет, /)
  await openChild('Референсы')
  let written = () => {}
  device.writing = new Promise((resolve) => (written = resolve))
  await press('Удалить подзадачу')
  device.writing = Promise.resolve()
  await back('child-details')
  await openChild('Черновик')
  await act(() => fireEvent.changeText(childTitle(), 'Эскиз'))
  await act(async () => written())
  expect(childrenOf('Макет')).toHaveLength(2)
  expect(task('Референсы')!.deletedAt).not.toBeUndefined()
  expect(childTitle()).toHaveDisplayValue('Эскиз')
})

test('a second quick tap on «Удалить подзадачу» does not delete the task under it', async () => {
  await openLists(layout())
  await press(/^Макет, /)
  await openChild('Черновик')
  timeIs(10_000)
  await press('Удалить подзадачу')
  timeIs(10_300)
  await press('Удалить задачу')
  expect(task('Черновик')!.deletedAt).toBeTruthy()
  expect(task('Макет')!.deletedAt).toBeFalsy()
  timeIs(10_600)
  await press('Удалить задачу')
  expect(task('Макет')!.deletedAt).toBeTruthy()
})

test('a task the filter keeps only for a subtask opens any other one of its own', async () => {
  await openLists(
    [
      { title: 'Макет', scheduledOn: today() },
      { title: 'Черновик', parentId: 'task-0', labels: [urgent] },
      { title: 'Ревью', parentId: 'task-0' },
    ],
    [],
    [urgent],
  )
  await showList('важное')
  await press(/^Макет, /)
  await openChild('Ревью')
  expect(childTitle()).toHaveDisplayValue('Ревью')
  await back('child-details')
  await openChild('Черновик')
  expect(childTitle()).toHaveDisplayValue('Черновик')
})

test('a task that left the list with a subtask still typed opens the subtask of the tap', async () => {
  await openLists(layout())
  await press(/^Макет, /)
  await type('Отправить')
  await otherDevice(() => {
    task('Макет')!.scheduledOn = '2099-01-01'
  })
  expect(rows()).toEqual(['Банк'])
  await openChild('Черновик')
  expect(childTitle()).toHaveDisplayValue('Черновик')
  await back('child-details')
  expect(screen.getByLabelText('Название задачи')).toHaveDisplayValue('Макет')
})

test('the task under its open subtask shows what another device changes in it', async () => {
  await openLists(layout())
  await press(/^Макет, /)
  await openChild('Черновик')
  await otherDevice(() => {
    task('Макет')!.note = 'Согласовать цвета'
    task('Референсы')!.title = 'Примеры'
    const added = { id: 'added', taskId: 'added', title: 'Отправить', completed: false }
    device.files.set('guest', [...stored(), { ...task('Черновик')!, ...added }])
  })
  const under = within(screen.getByTestId('task-details', underSheets))
  for (const text of ['Согласовать цвета', 'Примеры', 'Отправить'])
    expect(under.getByText(text, underSheets)).toBeOnTheScreen()
  expect(childTitle()).toHaveDisplayValue('Черновик')
  await back('child-details')
  expect(screen.getByRole('header', { name: 'Подзадачи: выполнено 1 из 3' })).toBeVisible()
})

test('a failed restoration of the task is told in the details of its subtask', async () => {
  await openLists(layout())
  await press(/^Макет, /)
  await openChild('Черновик')
  await act(() => fireEvent.changeText(childTitle(), 'Эскиз'))
  await otherDevice(() => {
    task('Макет')!.deletedAt = new Date().toISOString()
  })
  await back('child-details')
  device.failWrites = true
  await answer('Восстановить')
  expect(
    await sheet('child-details').findByText('Не удалось восстановить задачу. Повторите попытку.'),
  ).toBeVisible()
  expect(screen.getByText('Не сохранено: Эскиз')).toBeVisible()
})

test('a failed mark of a subtask is told in «Подзадачи» and not at another one', async () => {
  await openLists(layout())
  await press(/^Макет, /)
  device.failWrites = true
  await tap('Черновик')
  const failure = 'Не удалось изменить отметку. Повторите попытку.'
  expect(await sheet('task-details').findByText(failure)).toBeVisible()
  await openChild('Референсы')
  expect(sheet('child-details').queryByText(failure)).toBeNull()
  await back('child-details')
  await openChild('Черновик')
  expect(sheet('child-details').getByText(failure)).toBeVisible()
})

test('a second tap on a subtask in the details while its mark is being written is the same mark', async () => {
  await openLists(layout())
  await press(/^Макет, /)
  let written = () => {}
  device.writing = new Promise((resolve) => (written = resolve))
  await tap('Черновик')
  await tap('Черновик, выполнено')
  // Another one is marked meanwhile.
  await tap('Референсы, выполнено')
  await act(async () => written())
  expect(task('Черновик')!.completed).toBe(true)
  expect(task('Референсы')!.completed).toBe(false)
  await tap('Черновик, выполнено')
  expect(task('Черновик')!.completed).toBe(false)
})

test('the sheet of a draft subtask tells that the draft was not written', async () => {
  await openLists()
  await openForm()
  await type('Черновик')
  await submit()
  timeIs(Date.now() + 1000)
  await press('Черновик')
  const subtask = () => sheet('draft-subtask')
  device.failWrites = true
  await act(() => fireEvent.changeText(childTitle(), 'Эскиз'))
  expect(await subtask().findByText('Не сохранено · Повторить')).toBeVisible()
  device.failWrites = false
  await act(async () => {
    fireEvent.press(subtask().getByRole('button', { name: 'Не сохранено. Повторить' }))
  })
  expect(subtask().queryByText('Не сохранено · Повторить')).toBeNull()
  expect(draft()!.children).toEqual([expect.objectContaining({ title: 'Эскиз' })])
})

test('what was typed for a task that is gone for good is not held any more', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {})
  await openLists([{ title: 'Макет', scheduledOn: today() }])
  await press('Макет, Сегодня')
  await type('Черновик')
  // Focus refuses the task meanwhile.
  await otherDevice(() => {
    stored()[0]!.delivery = { state: 'rejected', reason: 'refused' }
  })
  await press('Удалить задачу')
  await answer('Удалить')
  expect(stored()).toEqual([])
  expect(await saveUnsavedInput()).toBeNull()
})

test('the subtasks move to another day with their task', async () => {
  await openLists(layout())
  await press('Подзадачи: Макет')
  await otherDevice(() => {
    // The app leaves out the present year, so this one is long over.
    stored()[0]!.scheduledOn = '2020-12-01'
  })
  await showList(/^Все задачи/)
  await press('Макет › Черновик')
  expect(screen.getByLabelText('Расписание: 1 дек. 2020')).toBeVisible()
})
