import { act, fireEvent, screen, within } from '@testing-library/react-native'
import { accountStore } from '@/modules/account'
import { goBack } from './fake-phone'
import { device, type fakeSpace } from './fake-task-space'
import { aLabel, aProject, openLists, press, showList, stopApp } from './task-page'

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

beforeEach(async () => {
  device.reset()
  await accountStore.restore()
})

afterEach(() => {
  stopApp()
  jest.restoreAllMocks()
})

const today = () => new Date().toLocaleDateString('sv-SE')
const field = () => screen.getByLabelText('Поиск задач')
const look = (text: string) => act(async () => void fireEvent.changeText(field(), text))
/** What was found, with the path of a subtask. */
const found = () =>
  screen
    .queryAllByTestId('search-result')
    .map((row) => (row.props.accessibilityLabel as string).split(',')[0])
const header = (name: string) => screen.queryByRole('header', { name })
const searchIsOpen = () => screen.queryByTestId('search') !== null
const widen = () => act(async () => void fireEvent.press(screen.getByTestId('search-everywhere')))
/** The user takes longer than the rows need to come to rest. */
const wait = () => jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 1000)
const title = () => screen.getByLabelText(/^Название (под)?задачи$/)

const studio = aProject('Студия')
const design = aLabel('дизайн')

const openStudio = () =>
  openLists(
    [
      { title: 'Лендинг студии', project: studio, scheduledOn: today() },
      { title: 'Собрать черновик', parentId: 'task-0', note: 'Две версии **лендинга**' },
      { title: 'Отправить лендинг', completed: true, completedAt: '2026-12-01T10:00:00.000Z' },
      { title: 'Макет лендинга', labels: [design] },
      { title: 'Старый лендинг', deletedAt: '2026-12-01T10:00:00.000Z' },
    ],
    [studio],
    [design],
  )

test('the search finds titles and notes in the open list, and one tap widens it', async () => {
  await openStudio()
  await press('Поиск')
  // Before the first letter it offers what the list has.
  expect(found()).toEqual(['Лендинг студии', 'Лендинг студии › Собрать черновик'])
  await look('ЛЕНДИНГ')
  expect(header('Задачи')).toBeVisible()
  expect(found()).toEqual(['Лендинг студии', 'Лендинг студии › Собрать черновик'])
  await look('макет')
  expect(found()).toEqual([])
  expect(screen.getByText('Ничего не найдено')).toBeVisible()
  expect(
    screen.getByText('В этом списке совпадений нет. Попробуйте искать во всех задачах.'),
  ).toBeVisible()
  await widen()
  expect(found()).toEqual(['Макет лендинга'])
  expect(header('Все задачи')).toBeVisible()
  expect(screen.queryByTestId('search-everywhere')).toBeNull()
  await look('лендинг')
  expect(found()).toEqual([
    'Лендинг студии',
    'Макет лендинга',
    'Отправить лендинг',
    'Лендинг студии › Собрать черновик',
  ])
  await press('Очистить запрос')
  expect(field()).toHaveDisplayValue('')
})

test('a result of another list opens over «Все задачи», a done one over «Выполненные»', async () => {
  await openStudio()
  await press('Поиск')
  await widen()
  await look('макет')
  wait()
  await press('Макет лендинга')
  expect(searchIsOpen()).toBe(false)
  expect(title()).toHaveDisplayValue('Макет лендинга')
  await press('Назад')
  expect(header('Все задачи')).toBeVisible()

  await press('Поиск')
  // Another search begins anew.
  expect(field()).toHaveDisplayValue('')
  await widen()
  await look('отправить')
  wait()
  await press(/^Отправить лендинг, выполнено/)
  expect(title()).toHaveDisplayValue('Отправить лендинг')
  await press('Назад')
  expect(header('Выполненные')).toBeVisible()
})

test('a found subtask opens its details, and its row shows under its task', async () => {
  await openStudio()
  await press('Поиск')
  await look('черновик')
  await press(/^Лендинг студии › Собрать черновик/)
  expect(screen.getByLabelText('Название подзадачи')).toHaveDisplayValue('Собрать черновик')
  await press('Назад')
  expect(header('Сегодня')).toBeVisible()
  expect(screen.getByRole('button', { name: 'Лендинг студии › Собрать черновик' })).toBeVisible()
})

test.each([
  ['«Отмена»', () => press('Отмена')],
  ['the system back', () => act(async () => void goBack())],
])('%s leaves the list with its filter as it was', async (_, close) => {
  await openStudio()
  await showList('дизайн')
  await press('Поиск')
  await look('студии')
  expect(found()).toEqual([])
  await widen()
  expect(found()).toHaveLength(1)
  await close()
  expect(searchIsOpen()).toBe(false)
  expect(header('#дизайн')).toBeVisible()
  expect(device.places.get('guest')).toEqual({ label: 'дизайн' })
})

test('an empty storage reads differently from no matches', async () => {
  await openLists()
  await press('Поиск')
  expect(within(screen.getByTestId('search')).getByText('Задач пока нет')).toBeVisible()
})

test('the last results stay until the next ones, and a late answer replaces no newer one', async () => {
  await openStudio()
  await press('Поиск')
  let answer = () => {}
  device.searching = new Promise((resolve) => (answer = resolve))
  await look('лен')
  device.searching = Promise.resolve()
  expect(found()).toHaveLength(2)
  await look('черновик')
  expect(found()).toEqual(['Лендинг студии › Собрать черновик'])
  await act(async () => answer())
  expect(found()).toEqual(['Лендинг студии › Собрать черновик'])
})

test('an answer that comes after the search was closed shows in no other one', async () => {
  await openStudio()
  await press('Поиск')
  let answer = () => {}
  device.searching = new Promise((resolve) => (answer = resolve))
  await look('черновик')
  await press('Отмена')
  device.searching = Promise.resolve()
  await press('Поиск')
  await act(async () => answer())
  expect(field()).toHaveDisplayValue('')
  expect(found()).toEqual(['Лендинг студии', 'Лендинг студии › Собрать черновик'])
})

test('until the wider search has answered, nothing is told of every task', async () => {
  await openStudio()
  await press('Поиск')
  await look('макет')
  const narrow = 'В этом списке совпадений нет. Попробуйте искать во всех задачах.'
  expect(screen.getByText(narrow)).toBeVisible()
  let answer = () => {}
  device.searching = new Promise((resolve) => (answer = resolve))
  await widen()
  expect(screen.getByText(narrow)).toBeVisible()
  await act(async () => answer())
  expect(found()).toEqual(['Макет лендинга'])
})

test('the same query typed again is searched anew', async () => {
  await openStudio()
  await press('Поиск')
  await look('письмо')
  await look('письма')
  let answer = () => {}
  device.searching = new Promise((resolve) => (answer = resolve))
  await act(async () => void (device.files.get('guest')![0]!.title = 'Письмо'))
  await look('письмо')
  await act(async () => answer())
  expect(found()).toEqual(['Письмо'])
})

test('a change from another device is found at once', async () => {
  await openStudio()
  await press('Поиск')
  await look('письмо')
  expect(found()).toEqual([])
  await act(async () => {
    device.files.get('guest')![0]!.title = 'Письмо'
    device.spaces.at(-1)!.publish()
  })
  expect(found()).toEqual(['Письмо'])
})

test('a search that fails can be tried again', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {})
  await openStudio()
  await press('Поиск')
  device.failSearch = true
  await look('лендинг')
  expect(screen.getByText('Не удалось найти задачи. Повторите попытку.')).toBeVisible()
  device.failSearch = false
  await press('Повторить')
  expect(found()).toHaveLength(2)
})

test('an older answer does not hide that the last search failed', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {})
  await openStudio()
  await press('Поиск')
  let answer = () => {}
  device.searching = new Promise((resolve) => (answer = resolve))
  await look('лен')
  device.failSearch = true
  await look('ленд')
  const failure = 'Не удалось найти задачи. Повторите попытку.'
  expect(screen.getByText(failure)).toBeVisible()
  await act(async () => answer())
  expect(screen.getByText(failure)).toBeVisible()
})

test('a found task of a folded group is there once its details are closed', async () => {
  await openStudio()
  await press('Студия, открытых: 1')
  expect(screen.queryByRole('button', { name: /^Лендинг студии, Сегодня/ })).toBeNull()
  await press('Поиск')
  await press(/^Лендинг студии, Студия/)
  await press('Назад')
  expect(screen.getByRole('button', { name: /^Лендинг студии, Сегодня/ })).toBeVisible()
})

test('a result of an archived project opens over the list of the project', async () => {
  const old = aProject('Старое', { archived: true })
  await openLists([{ title: 'Макет', project: old }], [old])
  await press('Поиск')
  expect(found()).toEqual([])
  await widen()
  wait()
  await press(/^Макет/)
  expect(title).toThrow()
  expect(screen.getByRole('header', { name: 'Детали задачи' })).toBeVisible()
  await press('Назад')
  expect(device.places.get('guest')).toEqual({ project: 'Старое' })
})

test('the period of the open project narrows the search too', async () => {
  await openLists(
    [
      { title: 'Лендинг', project: studio, scheduledOn: today() },
      { title: 'Лендинг без даты', project: studio },
    ],
    [studio],
  )
  await showList(/^Студия/)
  await act(async () => void fireEvent.press(screen.getByRole('radio', { name: 'Сегодня' })))
  await press('Поиск')
  await look('лендинг')
  expect(found()).toEqual(['Лендинг'])
  await widen()
  expect(found()).toEqual(['Лендинг', 'Лендинг без даты'])
})

test('a list that another device takes away gives way to the next one in the open search', async () => {
  await openStudio()
  await showList('дизайн')
  await press('Поиск')
  await look('лендинг')
  expect(found()).toEqual(['Макет лендинга'])
  await act(async () => {
    device.labels.set('guest', [])
    device.spaces.at(-1)!.publish()
  })
  expect(searchIsOpen()).toBe(true)
  expect(field()).toHaveDisplayValue('лендинг')
  expect(found()).toEqual(['Лендинг студии', 'Макет лендинга', 'Лендинг студии › Собрать черновик'])
})

test('the search does not come back by itself with a file that can be read again', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {})
  await openStudio()
  await press('Поиск')
  await act(async () => device.spaces.at(-1)!.fail())
  expect(searchIsOpen()).toBe(false)
  await press('Повторить')
  expect(screen.getByRole('button', { name: 'Поиск' })).toBeVisible()
  expect(searchIsOpen()).toBe(false)
})
