import { act, fireEvent, screen } from '@testing-library/react-native'
import { Alert, AppState, type AppStateStatus } from 'react-native'
import { accountStore } from '@/modules/account'
import { goBack } from './fake-phone'
import { device, fakeSpace } from './fake-task-space'
import {
  menuChoices,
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
// Nobody is signed in: the details of the guest follow the same rules as an account's.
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

beforeEach(async () => {
  device.reset()
  alert.mockClear()
  await accountStore.restore()
})

afterEach(() => stopApp())

const today = () => new Date().toLocaleDateString('sv-SE')
const title = () => screen.getByLabelText('Название задачи')
const typeTitle = (text: string) =>
  act(() => {
    fireEvent(title(), 'focus')
    fireEvent.changeText(title(), text)
  })
/** The user presses «Готово» on the keyboard, which also leaves the field. */
async function submitTitle() {
  await act(async () => {
    fireEvent(title(), 'submitEditing')
    fireEvent(title(), 'blur')
  })
}
const detailsAreOpen = () => screen.queryByRole('header', { name: 'Детали задачи' }) !== null
const stored = () => device.files.get('guest')!
const appBecomes = (state: AppStateStatus) =>
  act(async () => [...appStateListeners].forEach((listener) => listener(state)))
/** Answers the system dialog on screen. */
const answer = (name: string) =>
  act(async () => alert.mock.lastCall![2]!.find(({ text }) => text === name)!.onPress!())

test('a title typed in the details is kept by «Готово» and stays after a restart', async () => {
  await openLists([{ title: 'Позвонить в банк', scheduledOn: today() }])
  const before = stored()[0]!
  await press('Позвонить в банк, Сегодня')
  expect(title()).toHaveDisplayValue('Позвонить в банк')
  await typeTitle('  Позвонить\nв страховую ')
  await submitTitle()
  expect(title()).toHaveDisplayValue('Позвонить в страховую')
  await press('Назад')
  expect(screen.getByRole('button', { name: 'Позвонить в страховую, Сегодня' })).toBeVisible()

  await restartApp()
  await press('Позвонить в страховую, Сегодня')
  expect(title()).toHaveDisplayValue('Позвонить в страховую')
  // Only the title changed.
  expect(stored()).toEqual([{ ...before, title: 'Позвонить в страховую' }])
})

test('a title that the keyboard gives after the field was left is kept too', async () => {
  await openLists([{ title: 'Позвонить в банк', scheduledOn: today() }])
  await press('Позвонить в банк, Сегодня')
  await typeTitle('Позвонить')
  await submitTitle()
  await act(async () => void fireEvent.changeText(title(), 'Позвонить в страховую'))
  expect(stored()[0]!.title).toBe('Позвонить в страховую')
})

test('closing the details keeps the typed title: with «Назад» and with the system back', async () => {
  await openLists([{ title: 'Позвонить в банк' }])
  await showList(/^Входящие/)
  await press('Позвонить в банк')
  await typeTitle('Позвонить в страховую')
  await press('Назад')
  expect(detailsAreOpen()).toBe(false)
  await press('Позвонить в страховую')
  await typeTitle('Написать в страховую')
  await systemBack('Детали задачи')
  expect(detailsAreOpen()).toBe(false)
  expect(screen.getByRole('button', { name: 'Написать в страховую' })).toBeVisible()
  expect(alert).not.toHaveBeenCalled()
})

test.each([
  ['', 'Введите название задачи.'],
  ['  \n ', 'Введите название задачи.'],
  ['Банк\0', 'Удалите из названия недопустимый символ (NUL).'],
  ['я'.repeat(501), 'Сократите название до 500 символов. Сейчас 501.'],
])('the title %j is not kept and tells what to correct', async (typed, problem) => {
  await openLists([{ title: 'Позвонить в банк', scheduledOn: today() }])
  await press('Позвонить в банк, Сегодня')
  await typeTitle(typed)
  await submitTitle()
  expect(screen.getByRole('alert', { name: problem })).toBeVisible()
  expect(title()).toHaveDisplayValue(typed)
  expect(stored()[0]!.title).toBe('Позвонить в банк')

  // Closing does not lose the text silently, and «Повторить» leaves it to be corrected.
  await press('Назад')
  expect(alert).toHaveBeenCalledTimes(1)
  expect(alert.mock.lastCall!.slice(0, 2)).toEqual(['Название не сохранено', problem])
  await answer('Повторить')
  expect(detailsAreOpen()).toBe(true)
  expect(title()).toHaveDisplayValue(typed)
  expect(alert).toHaveBeenCalledTimes(1)

  await press('Назад')
  await answer('Отменить правку')
  expect(detailsAreOpen()).toBe(false)
  expect(screen.getByRole('button', { name: 'Позвонить в банк, Сегодня' })).toBeVisible()
})

test('a title that could not be written stays typed and is kept by «Повторить»', async () => {
  await openLists([{ title: 'Позвонить в банк', scheduledOn: today() }])
  await press('Позвонить в банк, Сегодня')
  device.failWrites = true
  await typeTitle('Позвонить в страховую')
  await submitTitle()
  const failed = 'Не удалось сохранить название. Повторите попытку.'
  expect(await screen.findByRole('alert', { name: failed })).toBeVisible()
  expect(title()).toHaveDisplayValue('Позвонить в страховую')

  await systemBack('Детали задачи')
  expect(alert.mock.lastCall!.slice(0, 2)).toEqual(['Название не сохранено', failed])
  await answer('Повторить')
  // It failed again, so the question comes again.
  expect(alert).toHaveBeenCalledTimes(2)
  device.failWrites = false
  await answer('Повторить')
  expect(detailsAreOpen()).toBe(false)
  expect(screen.getByRole('button', { name: 'Позвонить в страховую, Сегодня' })).toBeVisible()
  expect(stored()).toHaveLength(1)
})

test('a typed title that could not be kept outlives the task leaving the list', async () => {
  await openLists([{ title: 'Позвонить в банк' }])
  await showList(/^Входящие/)
  await press('Позвонить в банк')
  await typeTitle(' ')
  // «Входящие» lists only open tasks.
  await press('Выполнить')
  expect(screen.getByText('Здесь пока пусто', underSheets)).toBeOnTheScreen()
  expect(title()).toHaveDisplayValue(' ')
  await typeTitle('Позвонить в страховую')
  await submitTitle()
  expect(detailsAreOpen()).toBe(false)
  expect(stored()[0]).toMatchObject({ title: 'Позвонить в страховую', completed: true })
})

test('what is typed while the previous title is being written is kept too', async () => {
  await openLists([{ title: 'Банк', scheduledOn: today() }])
  await press('Банк, Сегодня')
  let write = () => {}
  device.writing = new Promise((resolve) => (write = resolve))
  await typeTitle('Банк и')
  await submitTitle()
  await typeTitle('Банк и страховая')
  await press('Назад')
  expect(detailsAreOpen()).toBe(true)
  await act(async () => write())
  expect(detailsAreOpen()).toBe(false)
  expect(stored()[0]!.title).toBe('Банк и страховая')
})

test('the details stay open for what is typed while closing them writes the title', async () => {
  await openLists([{ title: 'Банк', scheduledOn: today() }])
  await press('Банк, Сегодня')
  let write = () => {}
  device.writing = new Promise((resolve) => (write = resolve))
  await typeTitle('Банк и')
  await press('Назад')
  await typeTitle('Банк и страховая')
  await act(async () => write())
  expect(stored()[0]!.title).toBe('Банк и')
  expect(detailsAreOpen()).toBe(true)
  expect(title()).toHaveDisplayValue('Банк и страховая')
  await press('Назад')
  expect(detailsAreOpen()).toBe(false)
  expect(stored()[0]!.title).toBe('Банк и страховая')
  expect(alert).not.toHaveBeenCalled()
})

test('«Повторить» keeps what was typed while closing the details failed to write', async () => {
  await openLists([{ title: 'Банк', scheduledOn: today() }])
  await press('Банк, Сегодня')
  let write = () => {}
  device.writing = new Promise((resolve) => (write = resolve))
  device.failWrites = true
  await typeTitle('Банк и')
  await press('Назад')
  await typeTitle('Банк и страховая')
  await act(async () => write())
  expect(alert).toHaveBeenCalledTimes(1)
  device.failWrites = false
  await answer('Повторить')
  expect(detailsAreOpen()).toBe(false)
  expect(stored()[0]!.title).toBe('Банк и страховая')
})

test('a typed title is kept when the app leaves the foreground, where it may be unloaded', async () => {
  await openLists([{ title: 'Банк', scheduledOn: today() }])
  await press('Банк, Сегодня')
  await typeTitle('Страховая')
  await appBecomes('active')
  expect(stored()[0]!.title).toBe('Банк')
  await appBecomes('inactive')
  await appBecomes('background')
  expect(device.renames).toEqual([{ title: 'Страховая', basedOn: 1 }])
  expect(detailsAreOpen()).toBe(true)
  await restartApp()
  expect(screen.getByRole('button', { name: 'Страховая, Сегодня' })).toBeVisible()
})

test('an invalid title stays typed without a question when the app leaves the foreground', async () => {
  await openLists([{ title: 'Банк', scheduledOn: today() }])
  await press('Банк, Сегодня')
  await typeTitle(' ')
  await appBecomes('background')
  await appBecomes('active')
  expect(stored()[0]!.title).toBe('Банк')
  expect(device.renames).toEqual([])
  expect(title()).toHaveDisplayValue(' ')
  expect(alert).not.toHaveBeenCalled()
})

test('the title typed back while another one is being written wins', async () => {
  await openLists([{ title: 'Банк', scheduledOn: today() }])
  await press('Банк, Сегодня')
  let write = () => {}
  device.writing = new Promise((resolve) => (write = resolve))
  await typeTitle('Страховая')
  await submitTitle()
  await typeTitle('Банк')
  await press('Назад')
  await act(async () => write())
  expect(detailsAreOpen()).toBe(false)
  expect(stored()[0]!.title).toBe('Банк')
})

test('a title is based on the revision the user began to type over', async () => {
  await openLists([{ title: 'Банк', scheduledOn: today() }])
  await press('Банк, Сегодня')
  await typeTitle('Банк и')
  // Another device changed the title meanwhile: the typed one stays and is not based on it.
  device.titleRevision = 2
  device.files.set('guest', [{ ...stored()[0]!, title: 'Аптека' }])
  await act(() => device.spaces.at(-1)!.publish())
  expect(title()).toHaveDisplayValue('Банк и')
  await typeTitle('Банк и страховая')
  await submitTitle()
  await typeTitle('Банк')
  await submitTitle()
  expect(device.renames).toEqual([
    { title: 'Банк и страховая', basedOn: 1 },
    { title: 'Банк', basedOn: 2 },
  ])
})

const flag = (name: string) => screen.getByRole('button', { name: 'Приоритет: ' + name })
const choose = (name: string) =>
  act(() => fireEvent.press(screen.getByRole('radio', { name: name })))

test('the flag opens the six priorities, and the chosen one stays after a restart', async () => {
  await openLists([
    { title: 'Позвонить в банк', scheduledOn: today() },
    { title: 'Купить билеты', scheduledOn: today() },
  ])
  await press('Купить билеты, Сегодня')
  await act(() => fireEvent.press(flag('Без приоритета')))
  expect(menuChoices()).toEqual([
    'Без приоритета',
    'Самый высокий',
    'Высокий',
    'Средний',
    'Низкий',
    'Самый низкий',
  ])
  expect(screen.getByRole('radio', { name: 'Без приоритета' })).toBeChecked()
  expect(screen.getByRole('radio', { name: 'Высокий' })).not.toBeChecked()

  // The system back closes the menu first, then the details.
  await act(() => void goBack())
  expect(menuChoices()).toEqual([])
  expect(detailsAreOpen()).toBe(true)

  await act(() => fireEvent.press(flag('Без приоритета')))
  await choose('Высокий')
  expect(menuChoices()).toEqual([])
  expect(flag('Высокий')).toBeVisible()
  await systemBack('Детали задачи')
  expect(detailsAreOpen()).toBe(false)

  await restartApp()
  // Only a chosen priority has a flag, and it does not move the task up.
  expect(screen.getAllByRole('image', { name: /^Приоритет/ })).toHaveLength(1)
  expect(screen.getByRole('image', { name: 'Приоритет: Высокий' })).toBeVisible()
  expect(screen.getAllByRole('checkbox').map((box) => box.props.accessibilityLabel)).toEqual([
    'Позвонить в банк',
    'Купить билеты',
  ])

  await press('Купить билеты, Сегодня')
  await act(() => fireEvent.press(flag('Высокий')))
  expect(screen.getByRole('radio', { name: 'Высокий' })).toBeChecked()
  await choose('Без приоритета')
  await press('Назад')
  expect(screen.queryByRole('image', { name: /^Приоритет/ })).toBeNull()
})

test('a priority that could not be written tells so and keeps the previous one', async () => {
  await openLists([{ title: 'Позвонить в банк', scheduledOn: today(), priority: 'low' }])
  await press('Позвонить в банк, Сегодня')
  device.failWrites = true
  await act(() => fireEvent.press(flag('Низкий')))
  await choose('Высокий')
  expect(await screen.findByText('Не удалось изменить приоритет. Повторите попытку.')).toBeVisible()
  expect(flag('Низкий')).toBeVisible()
  device.failWrites = false
  await act(() => fireEvent.press(flag('Низкий')))
  await choose('Высокий')
  expect(flag('Высокий')).toBeVisible()
  expect(screen.queryByText('Не удалось изменить приоритет. Повторите попытку.')).toBeNull()
})

test('a priority chosen over one that is still being written is the one that is kept', async () => {
  await openLists([{ title: 'Купить билеты', scheduledOn: today() }])
  await press('Купить билеты, Сегодня')
  let written = () => {}
  device.writing = new Promise((resolve) => (written = resolve))
  await act(() => fireEvent.press(flag('Без приоритета')))
  await choose('Высокий')
  await act(() => fireEvent.press(flag('Высокий')))
  await choose('Низкий')
  await act(async () => written())
  expect(stored()[0]).toMatchObject({ priority: 'low' })
  expect(flag('Низкий')).toBeVisible()
})

test('opening the priorities leaves the title, which is kept', async () => {
  await openLists([{ title: 'Позвонить в банк', scheduledOn: today() }])
  await press('Позвонить в банк, Сегодня')
  await typeTitle('Позвонить в страховую')
  await act(() => fireEvent.press(flag('Без приоритета')))
  expect(stored()[0]!.title).toBe('Позвонить в страховую')
  await choose('Самый низкий')
  expect(stored()[0]).toMatchObject({ title: 'Позвонить в страховую', priority: 'lowest' })
})

test('the details close with a task another device took off the list', async () => {
  await openLists([{ title: 'Врач' }, { title: 'Аптека' }])
  await showList(/^Входящие/)
  await press('Врач')
  const doneElsewhere = { completed: true, completedAt: new Date().toISOString() }
  device.files.set(
    'guest',
    stored().map((task) => (task.title === 'Врач' ? { ...task, ...doneElsewhere } : task)),
  )
  await act(() => device.spaces.at(-1)!.publish())
  expect(detailsAreOpen()).toBe(false)
  expect(screen.getByRole('checkbox', { name: 'Аптека' })).toBeVisible()
})

test('a second press while the mark is being written is the same mark', async () => {
  await openLists([{ title: 'Врач' }])
  await showList(/^Все/)
  await press('Врач')
  let written = () => {}
  device.writing = new Promise((resolve) => (written = resolve))
  await press('Выполнить')
  await press('Выполнено')
  await act(async () => written())
  expect(stored()[0]).toMatchObject({ completed: true })
})

test('a mark that was not written is told in its list alone', async () => {
  await openLists([{ title: 'Врач' }])
  await showList(/^Все/)
  device.failWrites = true
  await act(() => fireEvent.press(screen.getByRole('checkbox', { name: 'Врач' })))
  const told = 'Не удалось изменить отметку. Повторите попытку.'
  expect(screen.getByText(told)).toBeVisible()
  expect(screen.getByRole('checkbox', { name: 'Врач' })).not.toBeChecked()
  await showList(/^Входящие/)
  expect(screen.queryByText(told)).toBeNull()
})

test('another row is marked while the first mark is still being written', async () => {
  await openLists([{ title: 'Врач' }, { title: 'Банк' }])
  await showList(/^Все/)
  let written = () => {}
  device.writing = new Promise((resolve) => (written = resolve))
  await act(() => fireEvent.press(screen.getByRole('checkbox', { name: 'Врач' })))
  await act(() => fireEvent.press(screen.getByRole('checkbox', { name: 'Банк' })))
  await act(async () => written())
  expect(stored().map(({ completed }) => completed)).toEqual([true, true])
})
