import { act, fireEvent, screen, within } from '@testing-library/react-native'
import { BackHandler } from 'react-native'
import type { TimeResult } from '@steady/task-sync'
import { accountStore } from '@/modules/account'
import { device, fakeSpace } from './fake-task-space'
import {
  aLabel,
  aProject,
  menuChoices,
  openLists,
  press,
  restartApp,
  showList,
  stopApp,
} from './task-page'

// Expo's Jest preset loads CommonJS. Exercise the same MobX store through its Node entry.
jest.mock('mobx', () => jest.requireActual('mobx/dist/index.js'))
jest.mock('mobx-react-lite', () => jest.requireActual('mobx-react-lite/dist/index.js'))
jest.mock('expo-router', () => ({ router: { push: jest.fn() }, usePathname: () => '/' }))
jest.mock('@react-native-async-storage/async-storage', () => ({
  getAllKeys: async () => [],
  multiRemove: async () => {},
}))
// Nobody is signed in: the report of the guest follows the same rules as an account's.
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

const zone = Intl.DateTimeFormat().resolvedOptions().timeZone

beforeEach(async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 22, 18, 0) })
  device.reset()
  await accountStore.restore()
})

afterEach(() => {
  stopApp()
  jest.restoreAllMocks()
  jest.useRealTimers()
})

const tap = (id: string) => act(() => fireEvent.press(screen.getByTestId(id)))
const choose = (name: string) => act(() => fireEvent.press(screen.getByRole('radio', { name })))
const time = () => screen.getByTestId('report-time').props.children as string
const spoken = (id: string) =>
  screen.queryAllByTestId(id).map((row) => row.props.accessibilityLabel as string)
const rows = () => spoken('report-row')
const week = () => screen.getByTestId('project-week').props.children as string
const openReport = async () => {
  await tap('nav-more')
  await tap('nav-report')
}
const chooseProject = async (name: string) => {
  await press(/^Проект отчёта: /)
  await choose(name)
}
async function chooseLabels(names: string[], match?: 'Любая' | 'Все') {
  await press(/^Фильтр по меткам/)
  for (const name of names) await act(() => fireEvent.press(screen.getByRole('checkbox', { name })))
  if (match) {
    const condition = within(screen.getByLabelText('Условие меток'))
    await act(() => fireEvent.press(condition.getByRole('radio', { name: match })))
  }
  await press('Готово')
}

/** Minutes of a task, by its place among the tasks, on a day of December 2026; of none for null. */
function work(
  task: number | null,
  minutes: number,
  { day = 22, hour = 9, ...more }: { day?: number; hour?: number } & Partial<TimeResult> = {},
): TimeResult {
  const start = new Date(2026, 11, day, hour).getTime()
  const startedAt = new Date(start).toISOString()
  const endedAt = new Date(start + minutes * 60_000).toISOString()
  const id = startedAt + String(task)
  return {
    ...{ id, session: id, tool: 'stopwatch', title: task === null ? null : 'Прежнее имя' },
    ...{ owner: task === null ? null : { task: 'task-' + task, occurrence: 'occurrence-' + task } },
    ...{ timeZone: zone, startedAt, endedAt, activeSeconds: minutes * 60, fullPomodoros: 0 },
    ...{ plan: null, endReason: 'stopped', refused: null, delivery: { state: 'local' } },
    segments: [{ kind: 'work', startedAt, endedAt }],
    ...more,
  }
}

const studio = aProject('Студия', { color: 'studio' })
const home = aProject('Дом', { archived: true })
const [design, urgent] = [aLabel('дизайн'), aLabel('важное')]

/** «Макет» with «Черновик» of «Студия», «Полка» of the archived «Дом», «Врач» of no project. */
async function open(...results: TimeResult[]) {
  device.results.set('guest', results)
  await openLists(
    [
      { title: 'Макет', project: studio, labels: [design, urgent] },
      { title: 'Черновик', parentId: 'task-0', project: studio },
      { title: 'Полка', project: home, labels: [urgent] },
      { title: 'Врач' },
    ],
    [studio, home],
    [design, urgent],
  )
}

test('a subtask stands under its task, whose row has the time of both', async () => {
  await open(work(0, 10), work(1, 15, { hour: 10 }))
  await openReport()
  expect(time()).toBe('25 мин')
  expect(rows()).toEqual(['Макет, 25 мин, Секундомер 25 мин'])
  expect(spoken('report-subtask')).toEqual(['Макет › Черновик, 15 мин, Секундомер 15 мин'])
})

test('the summary goes by tasks, projects and tools, the total the same', async () => {
  await open(
    ...[work(0, 10), work(1, 15, { hour: 10 }), work(2, 20, { hour: 11 })],
    work(3, 5, { hour: 12, tool: 'pomodoro' }),
    work(null, 30, { hour: 13 }),
  )
  await openReport()
  await choose('Проекты')
  expect(time()).toBe('1 ч 20 мин')
  expect(rows()).toEqual([
    'Без задачи, 30 мин, Секундомер 30 мин',
    'Студия, 25 мин, Секундомер 25 мин',
    'Дом · в архиве, 20 мин, Секундомер 20 мин',
    'Входящие, 5 мин, Помодоро 5 мин',
  ])
  expect(spoken('report-subtask')).toEqual([])
  await choose('Инструменты')
  expect(rows()).toEqual(['Секундомер, 1 ч 15 мин', 'Помодоро, 5 мин'])
  await choose('Хронология')
  expect(screen.queryByRole('radio', { name: 'Инструменты' })).toBeNull()
})

test('one project counts, an archived one too, and a task takes its time to another', async () => {
  await open(work(0, 10), work(1, 15, { hour: 10 }), work(2, 20, { hour: 11 }))
  await openReport()
  await press('Проект отчёта: Все проекты')
  expect(menuChoices()).toEqual(expect.arrayContaining(['Все проекты', 'Входящие', 'Студия']))
  await choose('Дом · в архиве')
  expect(rows()).toEqual(['Полка, 20 мин, Секундомер 20 мин'])
  await chooseProject('Студия')
  expect(time()).toBe('25 мин')
  await chooseProject('Входящие')
  expect(screen.getByText('Нет записей по выбранным фильтрам')).toBeOnTheScreen()
  // The task with its subtask leaves the project, and all of its history goes with it.
  const stored = device.files.get('guest')!
  device.files.set(
    'guest',
    stored.map((task, index) => (index < 2 ? { ...task, project: null } : task)),
  )
  await act(async () => device.spaces.at(-1)!.publish())
  expect(time()).toBe('25 мин')
})

test('a task with both labels counts once for any of them, and alone for all', async () => {
  await open(work(0, 10), work(2, 20, { hour: 11 }), work(3, 5, { hour: 12 }))
  await openReport()
  await chooseLabels(['дизайн', 'важное'])
  expect(time()).toBe('30 мин')
  expect(
    screen.getByRole('button', { name: 'Фильтр по меткам: #дизайн или #важное' }),
  ).toBeOnTheScreen()
  await chooseLabels([], 'Все')
  expect(time()).toBe('10 мин')
})

test('the filters and the grouping outlive a restart, and «Сбросить фильтры» clears them', async () => {
  await open(work(0, 10), work(3, 5, { hour: 12 }))
  await openReport()
  await choose('Проекты')
  await chooseProject('Входящие')
  await chooseLabels(['дизайн'])
  await restartApp()
  expect(screen.getByRole('radio', { name: 'Проекты' })).toBeChecked()
  expect(screen.getByRole('button', { name: 'Проект отчёта: Входящие' })).toBeOnTheScreen()
  expect(screen.getByRole('button', { name: 'Фильтр по меткам: #дизайн' })).toBeOnTheScreen()
  await press('Сбросить фильтры')
  expect(time()).toBe('15 мин')
  expect(screen.getByRole('button', { name: 'Проект отчёта: Все проекты' })).toBeOnTheScreen()
  expect(screen.getByRole('button', { name: 'Фильтр по меткам' })).toBeOnTheScreen()
  expect(screen.getByRole('radio', { name: 'Проекты' })).toBeChecked()
})

test('without labels there is no chip of them', async () => {
  await openLists([{ title: 'Макет' }])
  await openReport()
  expect(screen.queryByTestId('label-filter')).toBeNull()
  expect(screen.getByTestId('report-project')).toBeOnTheScreen()
})

test('a project tells its week, live, and its report has the same time', async () => {
  const backs: Parameters<typeof BackHandler.addEventListener>[1][] = []
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
    backs.push(handler)
    return { remove: () => backs.splice(backs.indexOf(handler), 1) } as never
  })
  const before = work(0, 40, { day: 15 })
  await open(before)
  // The report was left elsewhere, narrowed otherwise.
  await openReport()
  await choose('День')
  await choose('Хронология')
  await choose('Сводка')
  await choose('Инструменты')
  await chooseLabels(['важное'])
  await showList(/^Студия/)
  expect(week()).toBe('За неделю записей нет')
  device.results.set('guest', [
    before,
    work(0, 25, { tool: 'pomodoro', fullPomodoros: 1 }),
    work(1, 15, { hour: 10 }),
    work(3, 50, { hour: 11 }),
  ])
  await act(async () => device.spaces.at(-1)!.publish())
  expect(week()).toBe('За неделю: 40 мин · 1 полный помодоро')

  await press('Открыть в отчёте')
  expect(screen.getByTestId('report-range').props.children).toBe('21 дек. — 27 дек.')
  expect(screen.getByRole('button', { name: 'Проект отчёта: Студия' })).toBeOnTheScreen()
  expect(screen.getByRole('button', { name: 'Фильтр по меткам' })).toBeOnTheScreen()
  expect(time()).toBe('40 мин')
  expect(rows()).toEqual(['Макет, 40 мин, Помодоро 25 мин · Секундомер 15 мин'])

  await act(async () => void backs.at(-1)!({} as never))
  expect(screen.getByRole('header', { name: 'Студия' })).toBeOnTheScreen()
  expect(week()).toBe('За неделю: 40 мин · 1 полный помодоро')
})

test('only a project tells its week', async () => {
  await open(work(0, 10))
  expect(screen.queryByTestId('project-week')).toBeNull()
  await showList(/^важное/)
  expect(screen.queryByTestId('open-report')).toBeNull()
})

test('a chosen project and labels are not named before they are read, and no other ones are', async () => {
  await open(work(0, 10))
  await openReport()
  await chooseProject('Студия')
  await chooseLabels(['дизайн'])
  device.holdNames = true
  await restartApp()
  const texts = () =>
    ['report-project', 'label-filter'].map((id) => {
      const [text] = within(screen.getByTestId(id)).getAllByText(/.*/)
      return text!.props.children as string
    })
  expect(texts()).toEqual([' ', ' '])
  device.holdNames = false
  await act(async () => device.spaces.at(-1)!.publish())
  expect(texts()).toEqual(['Студия', '#дизайн'])
})

test('a deleted label comes back to the filter with its undo, also after another choice', async () => {
  await open(work(0, 10), work(2, 20, { hour: 11 }))
  await openReport()
  await chooseLabels(['дизайн'])
  const labels = device.labels.get('guest')!
  const keep = async (left: typeof labels) => {
    device.labels.set('guest', left)
    await act(async () => device.spaces.at(-1)!.publish())
  }
  await keep(labels.filter(({ id }) => id !== 'дизайн'))
  expect(time()).toBe('30 мин')
  await chooseLabels(['важное'])
  await keep(labels)
  expect(screen.getByRole('button', { name: /^Фильтр по меткам: / })).toHaveAccessibleName(
    'Фильтр по меткам: #дизайн или #важное',
  )
})

test('the week of a project tells when it cannot be read', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {})
  await open(work(0, 10))
  device.failDay = true
  await showList(/^Студия/)
  expect(week()).toBe('Не удалось прочитать время')
})
