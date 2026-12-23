import { act, fireEvent, screen, within } from '@testing-library/react-native'
import { accountStore } from '@/modules/account'
import { addDays } from '@steady/task-sync/task-list'
import { device, type fakeSpace } from './fake-task-space'
import { aLabel, aProject, openLists, press, restartApp, showList, stopApp } from './task-page'

// Expo's Jest preset loads CommonJS. Exercise the same MobX store through its Node entry.
jest.mock('mobx', () => jest.requireActual('mobx/dist/index.js'))
jest.mock('mobx-react-lite', () => jest.requireActual('mobx-react-lite/dist/index.js'))
jest.mock('expo-router', () => ({ router: { push: jest.fn() }, usePathname: () => '/' }))
jest.mock('@react-native-async-storage/async-storage', () => ({
  getAllKeys: async () => [],
  multiRemove: async () => {},
}))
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
const tomorrow = () => addDays(today(), 1)
const header = (name: string) => screen.queryByRole('header', { name })
const period = (name: string) => screen.getByRole('radio', { name })
const choosePeriod = (name: string) => act(async () => void fireEvent.press(period(name)))
const chooseMore = async (name: string) => {
  await press(/^Ещё периоды/)
  await choosePeriod(name)
}
const option = (name: string) => screen.getByRole('checkbox', { name })
/** Chooses `names` in the sheet of the filter, with «Любая» or «Все» if it is given. */
async function chooseLabels(names: string[], match?: 'Любая' | 'Все') {
  await press(/^Фильтр по меткам/)
  for (const name of names) await act(async () => void fireEvent.press(option(name)))
  if (match) {
    const condition = within(screen.getByLabelText('Условие меток'))
    await act(async () => void fireEvent.press(condition.getByRole('radio', { name: match })))
  }
  await press('Готово')
}
/** The titles of the listed tasks. */
const titles = () =>
  screen
    .queryAllByTestId('task-title')
    .map((row) => (row.props.accessibilityLabel as string).split(',')[0])
const count = () => screen.getByTestId('found-count').props.children as string

const studio = aProject('Студия')
const design = aLabel('дизайн')
const urgent = aLabel('важное')
const reading = aLabel('чтение')

const openStudio = () =>
  openLists(
    [
      { title: 'Макет', project: studio, scheduledOn: today(), labels: [design, urgent] },
      { title: 'Ревью', project: studio, scheduledOn: tomorrow(), labels: [design] },
      { title: 'Архив', project: studio, labels: [urgent] },
      {
        title: 'Отправлено',
        project: studio,
        scheduledOn: today(),
        completed: true,
        completedAt: new Date().toISOString(),
      },
      { title: 'Врач', scheduledOn: tomorrow(), labels: [urgent] },
    ],
    [studio],
    [design, urgent, reading],
  )

test('a project is narrowed by a period, and each shows its tasks and their number', async () => {
  await openStudio()
  await showList(/^Студия/)
  expect(period('Все')).toBeChecked()
  expect(titles()).toEqual(['Макет', 'Ревью', 'Архив'])
  expect(count()).toBe('3 задачи')
  await choosePeriod('Завтра')
  expect(header('Студия · Завтра')).toBeVisible()
  expect(titles()).toEqual(['Ревью'])
  expect(count()).toBe('1 задача')

  // The menu changes nothing until a period is chosen in it.
  await press('Ещё периоды')
  await press('Закрыть меню')
  expect(titles()).toEqual(['Ревью'])
  await chooseMore('Без даты')
  expect(header('Студия · Без даты')).toBeVisible()
  expect(titles()).toEqual(['Архив'])
  expect(screen.getByRole('button', { name: 'Ещё периоды: Без даты' })).toBeSelected()
  await chooseMore('Следующие 7 дней')
  expect(titles()).toEqual(['Макет', 'Отправлено', 'Ревью'])
  await chooseMore('Выполненные')
  expect(titles()).toEqual(['Отправлено'])
  expect(screen.getByRole('button', { name: /^Отправлено, Выполнено сегодня/ })).toBeVisible()
  await choosePeriod('Все')
  expect(header('Студия')).toBeVisible()
})

test('labels narrow by any of them, and by all once it is asked', async () => {
  await openStudio()
  await showList(/^Студия/)
  await chooseLabels(['дизайн'])
  expect(header('Студия · #дизайн')).toBeVisible()
  expect(titles()).toEqual(['Макет', 'Ревью'])
  await press('Фильтр по меткам: #дизайн')
  // One label has no condition to choose, but its place is kept: no row moves under the finger.
  expect(screen.getByRole('radio', { name: 'Любая' })).toBeDisabled()
  await press('Готово')
  await chooseLabels(['важное'])
  expect(header('Студия · #дизайн или #важное')).toBeVisible()
  expect(titles()).toEqual(['Макет', 'Ревью', 'Архив'])
  await chooseLabels([], 'Все')
  expect(header('Студия · #дизайн и #важное')).toBeVisible()
  expect(titles()).toEqual(['Макет'])
  await choosePeriod('Завтра')
  expect(titles()).toEqual([])
  expect(header('Студия · Завтра · #дизайн и #важное')).toBeVisible()
})

test('a shared list has the labels alone, and «Удалённые» no filter', async () => {
  await openStudio()
  await showList(/^Все задачи/)
  expect(screen.queryByLabelText('Период')).toBeNull()
  await chooseLabels(['важное'])
  expect(header('Все задачи · #важное')).toBeVisible()
  expect(titles()).toEqual(['Макет', 'Архив', 'Врач'])
  expect(count()).toBe('3 задачи')
  await showList(/^Удалённые/)
  expect(screen.queryByTestId('list-filters')).toBeNull()
})

test('the list of a label is widened by another one, and its own cannot be given up', async () => {
  await openStudio()
  await showList('дизайн')
  expect(titles()).toEqual(['Макет', 'Ревью'])
  await press('Фильтр по меткам: #дизайн')
  expect(option('дизайн')).toBeChecked()
  expect(option('дизайн')).toBeDisabled()
  await press('Готово')
  await chooseLabels(['важное'])
  expect(header('#дизайн или #важное')).toBeVisible()
  expect(titles()).toEqual(['Макет', 'Ревью', 'Врач', 'Архив'])
  await chooseLabels([], 'Все')
  expect(titles()).toEqual(['Макет'])
})

test('the period stays between projects and labels, and a shared list gives it up', async () => {
  await openStudio()
  await showList(/^Студия/)
  await choosePeriod('Завтра')
  await chooseLabels(['дизайн'])
  await showList('важное')
  expect(header('#важное · Завтра')).toBeVisible()
  expect(titles()).toEqual(['Врач'])
  await showList(/^Студия/)
  expect(header('Студия · Завтра')).toBeVisible()
  await showList(/^Все задачи/)
  await showList(/^Студия/)
  expect(header('Студия')).toBeVisible()
  // The shared list on screen opens anew without its filter.
  await showList(/^Все задачи/)
  await chooseLabels(['дизайн'])
  await showList(/^Все задачи/)
  expect(header('Все задачи')).toBeVisible()
})

test('a restart brings back the list with its filters and nothing else open', async () => {
  await openStudio()
  await showList(/^Студия/)
  await choosePeriod('Завтра')
  await chooseLabels(['дизайн', 'важное'], 'Все')
  await press(/^Фильтр по меткам/)
  await restartApp()
  expect(header('Студия · Завтра · #дизайн и #важное')).toBeVisible()
  expect(period('Завтра')).toBeChecked()
  expect(header('Метки')).toBeNull()
  expect(header('Списки и проекты')).toBeNull()
  // «Завтра» is of the day of the start.
  expect(device.filters.get('guest')).toEqual({
    period: 'tomorrow',
    labels: ['дизайн', 'важное'],
    match: 'all',
  })
})

test('an empty storage, an empty period and no matches read differently', async () => {
  await openStudio()
  await showList('чтение')
  expect(screen.getByText('Здесь пока пусто')).toBeVisible()
  expect(screen.queryByTestId('reset-filters')).toBeNull()
  await choosePeriod('Завтра')
  expect(screen.getByText('Завтра: задач нет')).toBeVisible()
  expect(screen.getByText('Выберите другой период')).toBeVisible()
  await showList(/^Студия/)
  await chooseLabels(['чтение'])
  expect(screen.getByText('Нет задач по выбранным фильтрам')).toBeVisible()
  expect(screen.getByText('Измените метки или период')).toBeVisible()
  expect(count()).toBe('0 задач')
  await press('Сбросить фильтры')
  expect(header('Студия')).toBeVisible()
  expect(titles()).toEqual(['Макет', 'Ревью', 'Архив'])

  device.files.set('guest', [])
  await restartApp()
  await chooseLabels(['чтение'])
  expect(screen.getByText('Задач пока нет')).toBeVisible()
  expect(screen.getByText('Добавьте первую задачу кнопкой ＋')).toBeVisible()
})

test('a deleted label narrows nothing until «Отменить» brings it back', async () => {
  await openStudio()
  await showList(/^Студия/)
  await chooseLabels(['дизайн'])
  await press('Списки и проекты')
  await act(() => fireEvent(screen.getByRole('button', { name: 'дизайн' }), 'longPress'))
  await act(async () => void fireEvent.press(screen.getByRole('menuitem', { name: 'Удалить' })))
  await press('Закрыть списки')
  expect(header('Студия')).toBeVisible()
  expect(titles()).toEqual(['Макет', 'Ревью', 'Архив'])
  await press('Отменить')
  expect(header('Студия · #дизайн')).toBeVisible()
  expect(titles()).toEqual(['Макет', 'Ревью'])
})

test('an added task gives up only the filter that would hide it', async () => {
  await openStudio()
  await showList(/^Студия/)
  await chooseMore('Без даты')
  await chooseLabels(['дизайн'])
  await press('Новая задача')
  await act(() => fireEvent.changeText(screen.getByLabelText('Название'), 'Идеи'))
  await press('Готово')
  expect(header('Студия · Без даты')).toBeVisible()
  expect(titles()).toEqual(['Архив', 'Идеи'])
})

test('without a label there is no chip, and an archived project has no filters', async () => {
  await openLists([], [studio, aProject('Старый', { archived: true })])
  expect(screen.queryByTestId('list-filters')).toBeNull()
  await showList('Студия')
  expect(period('Все')).toBeChecked()
  expect(screen.queryByTestId('label-filter')).toBeNull()
  await press('Списки и проекты')
  await press(/^Архив проектов/)
  await press('Старый')
  expect(screen.queryByTestId('list-filters')).toBeNull()
})

test('the sheet of the filter does not come back with the next label', async () => {
  await openStudio()
  await showList(/^Студия/)
  await press('Фильтр по меткам')
  const labels = device.labels.get('guest')!
  const change = (next: typeof labels) =>
    act(async () => {
      device.labels.set('guest', next)
      device.spaces.at(-1)!.publish()
    })
  await change([])
  expect(screen.queryByTestId('label-filter-sheet')).toBeNull()
  await change(labels)
  expect(screen.queryByTestId('label-filter-sheet')).toBeNull()
})

test('«Завтра» of a filter is of the day it is opened on', async () => {
  const now = new Date()
  jest.useFakeTimers({ now })
  await openLists(
    [
      { title: 'Завтрашнее', project: studio, scheduledOn: tomorrow() },
      { title: 'Послезавтрашнее', project: studio, scheduledOn: addDays(today(), 2) },
    ],
    [studio],
  )
  await showList(/^Студия/)
  await choosePeriod('Завтра')
  expect(titles()).toEqual(['Завтрашнее'])
  jest.setSystemTime(new Date(now.getTime() + 24 * 60 * 60_000))
  await restartApp()
  expect(header('Студия · Завтра')).toBeVisible()
  expect(titles()).toEqual(['Послезавтрашнее'])
  await choosePeriod('Сегодня')
  expect(titles()).toEqual(['Завтрашнее'])
  jest.useRealTimers()
})
