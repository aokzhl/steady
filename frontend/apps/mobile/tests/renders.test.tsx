import { TasksStore } from '@steady/stores'
import { act, fireEvent, screen, within } from '@testing-library/react-native'
import { accountStore } from '@/modules/account'
import { takeRenders } from './count-renders'
import { device, fakeSpace } from './fake-task-space'
import { aProject, openLists, showList, stopApp } from './task-page'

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
  jest.useFakeTimers({ now: new Date(2026, 11, 22, 10, 0) })
  device.reset()
  await accountStore.restore()
})
afterEach(() => {
  stopApp()
  jest.useRealTimers()
})

const publish = () => act(() => device.spaces.at(-1)!.publish())
const mark = (name: string) => act(() => fireEvent.press(screen.getByRole('checkbox', { name })))
/** What `act` draws of the list, by the names of its components. */
async function drawn(act: () => Promise<unknown>) {
  takeRenders()
  await act()
  const { counts } = takeRenders()
  const parts = ['OpenList', 'Section', 'RowPlace', 'ListRow', 'ListChild', 'TaskRow', 'ChildRow']
  return Object.fromEntries(parts.flatMap((name) => (counts[name] ? [[name, counts[name]]] : [])))
}

const house = aProject('Дом')
const tasks = [
  { title: 'Врач', scheduledOn: '2026-12-22' },
  { title: 'Макет', scheduledOn: '2026-12-22', project: house },
  { title: 'Текст', project: house, parentId: 'task-1' },
  { title: 'Цвета', project: house, parentId: 'task-1' },
  { title: 'Отчёт', scheduledOn: '2026-12-22', project: house },
]

test('a synchronisation that brings nothing draws nothing of the list', async () => {
  await openLists(tasks, [house])
  await showList(/^Сегодня/)
  expect(await drawn(publish)).toEqual({})
})

// The row is drawn at once as it is pressed, and again as the file tells when it was marked.
test('a mark draws its own row, and of the groups the one that counts it', async () => {
  await openLists(tasks, [house])
  await showList(/^Сегодня/)
  expect(await drawn(() => mark('Врач'))).toEqual({
    OpenList: 1,
    Section: 1,
    ListRow: 2,
    TaskRow: 2,
  })
  expect(screen.getByRole('checkbox', { name: 'Врач, выполнено' })).toBeChecked()
})

test('a mark of a subtask draws it and its task, which counts it, and no other subtask', async () => {
  device.expanded.set('guest', ['task-1'])
  await openLists(tasks, [house])
  await showList(/^Сегодня/)
  expect(await drawn(() => mark('Текст'))).toEqual({
    ...{ ListChild: 2, ChildRow: 2 },
    ...{ OpenList: 1, Section: 1, ListRow: 2, TaskRow: 2 },
  })
})

test('subtasks that show or fold draw neither the filters of the list nor «＋»', async () => {
  await openLists(tasks, [house])
  await showList(/^Сегодня/)
  takeRenders()
  await act(() => fireEvent.press(screen.getByRole('button', { name: /^Подзадачи: Макет/ })))
  const { counts } = takeRenders()
  expect(screen.getByText('Текст')).toBeVisible()
  expect(counts).toHaveProperty('ListChild')
  for (const name of ['ListFilters', 'NewTask']) expect(counts).not.toHaveProperty(name)
})

test('a change from another device draws the row it is of', async () => {
  await openLists(tasks, [house])
  await showList(/^Сегодня/)
  const files = device.files.get('guest')!
  const renamed = files.map((each) =>
    each.title === 'Отчёт' ? { ...each, title: 'Доклад' } : each,
  )
  device.files.set('guest', renamed)
  expect(await drawn(publish)).toEqual({ ListRow: 1, TaskRow: 1 })
  expect(screen.getByText('Доклад')).toBeVisible()
})

test('a long list draws the rows of the first screen before the others, and each of them once', async () => {
  const many = Array.from({ length: 100 }, (_, index) => ({
    ...{ title: 'Задача ' + index, scheduledOn: '2026-12-22' },
    ...(index % 2 ? { project: house } : {}),
  }))
  await openLists(many, [house])
  await showList(/^Завтра/)
  const rows = await drawn(() => showList(/^Сегодня/))
  expect(rows).toMatchObject({ RowPlace: 70, ListRow: 100, TaskRow: 100 })
  expect(screen.getByText('Задача 99')).toBeVisible()
})

test('a mark reads the records of the rows, and not the plain items of the whole list', async () => {
  await openLists(tasks, [house])
  await showList(/^Сегодня/)
  const itemOf = jest.spyOn(TasksStore.prototype, 'itemOf')
  await mark('Врач')
  // The row of the task alone, as it is pressed and as the file tells of it.
  expect(new Set(itemOf.mock.calls.map(([row]) => row.id))).toEqual(new Set(['occurrence-0']))
  itemOf.mockRestore()
})

/** What of the fields of the details `act` draws. */
async function drawnFields(act: () => Promise<unknown>) {
  takeRenders()
  await act()
  const { counts } = takeRenders()
  const fields = [
    ...['PlaceField', 'TitleField', 'ScheduleField', 'PriorityField', 'ProjectField'],
    ...['SubtasksPart', 'NotePart', 'LabelsPart', 'ToolsPart', 'HistoryPart', 'DetailsActions'],
  ]
  return fields.filter((name) => counts[name])
}

test('a change of one field draws no other field of the details', async () => {
  await openLists(tasks, [house])
  await showList(/^Сегодня/)
  await act(() => fireEvent.press(screen.getByRole('button', { name: /^Врач/ })))
  expect(await drawnFields(publish)).toEqual([])
  /** Another device changes the field, and the file has its next revision. */
  const change = (title: string, note: string | null = null) => {
    const [first, ...others] = device.files.get('guest')!
    device.files.set('guest', [{ ...first!, title, note }, ...others])
    return publish()
  }
  device.titleRevision = 2
  // The label of «Фокус ▾» has the title.
  expect(await drawnFields(() => change('Врач в 9'))).toEqual(['TitleField', 'DetailsActions'])
  device.noteRevision = 2
  expect(await drawnFields(() => change('Врач в 9', 'Взять полис'))).toEqual(['NotePart'])
  // As the server accepts what was changed here.
  device.titleRevision = 3
  expect(await drawnFields(publish)).toEqual([])
  device.planRevision = 2
  expect(await drawnFields(publish)).toEqual(['ToolsPart'])
  const press = (name: string) => act(() => fireEvent.press(screen.getByRole('button', { name })))
  await press('Приоритет: Без приоритета')
  const choose = () => act(() => fireEvent.press(screen.getByRole('radio', { name: 'Высокий' })))
  expect(await drawnFields(choose)).toEqual(['PriorityField'])
  const title = screen.getByLabelText('Название задачи')
  expect(await drawnFields(() => act(() => fireEvent.changeText(title, 'Врачи')))).toEqual([
    'TitleField',
  ])
})

test('a subtask added, opened or closed draws no other field of its task', async () => {
  await openLists(tasks, [house])
  await showList(/^Сегодня/)
  await act(() => fireEvent.press(screen.getByRole('button', { name: /^Макет/ })))
  const added = { id: 'added', taskId: 'added', title: 'Шрифты' }
  const add = () => {
    const files = device.files.get('guest')!
    device.files.set('guest', [...files, { ...files[2]!, ...added }])
    return publish()
  }
  expect(await drawnFields(add)).toEqual(['SubtasksPart'])
  // The rows have just moved, and a tap waits for them to stand.
  jest.setSystemTime(Date.now() + 1000)
  await act(() => fireEvent.press(screen.getByText('Шрифты')))
  const close = () =>
    act(() =>
      fireEvent.press(
        within(screen.getByTestId('child-details')).getByRole('button', { name: 'Назад' }),
      ),
    )
  expect(await drawnFields(close)).toEqual([])
  expect(screen.queryByTestId('child-details')).toBeNull()
})

test('a letter of the title draws no other field of the new task', async () => {
  await openLists(tasks, [house])
  const press = (name: string) => act(() => fireEvent.press(screen.getByRole('button', { name })))
  await press('Новая задача')
  await press('Подробнее')
  takeRenders()
  await act(() => fireEvent.changeText(screen.getByLabelText('Название'), 'Врач'))
  const { counts } = takeRenders()
  expect(counts).toMatchObject({ TitleField: 1, FormActions: 1 })
  const others = ['ScheduleField', 'PriorityField', 'ProjectField', 'NotePart', 'ToolsPart']
  for (const name of ['NewTaskSheet', ...others]) expect(counts).not.toHaveProperty(name)
})

test('the calendar draws the days, the groups and the rows that change, and nothing else', async () => {
  await openLists(
    [
      ...[tasks[0]!, { title: 'Банк', scheduledOn: '2026-12-22' }],
      ...[{ title: 'Обед', scheduledOn: '2026-12-24', project: house }, { title: 'Идея' }],
    ],
    [house],
  )
  await act(() => fireEvent.press(screen.getByTestId('nav-calendar')))
  /** What of the calendar `act` draws. */
  const drawnThere = async (act: () => Promise<unknown>) => {
    takeRenders()
    await act()
    const { counts } = takeRenders()
    const parts = ['MonthGrid', 'Day', 'DayTasks', 'UndatedTasks', 'ListRow', 'TaskRow']
    return Object.fromEntries(parts.flatMap((name) => (counts[name] ? [[name, counts[name]]] : [])))
  }
  const change = (title: string, more: object) => () => {
    const files = device.files.get('guest')!
    device.files.set(
      'guest',
      files.map((each) => (each.title === title ? { ...each, ...more } : each)),
    )
    return publish()
  }
  expect(await drawnThere(publish)).toEqual({})
  expect(await drawnThere(change('Врач', { title: 'Врач в 9' }))).toEqual({
    ListRow: 1,
    TaskRow: 1,
  })
  // Of a day that is not the chosen one there is only its place in the grid.
  expect(await drawnThere(change('Обед', { title: 'Обед с Аней' }))).toEqual({})
  const paint = () => {
    device.projects.set('guest', [{ ...house, color: 'studio' }])
    return publish()
  }
  expect(await drawnThere(paint)).toEqual({ Day: 1 })
  expect(await drawnThere(change('Идея', { title: 'Мысль' }))).toEqual({ ListRow: 1, TaskRow: 1 })
  expect(await drawnThere(() => mark('Банк'))).toEqual({ Day: 1, DayTasks: 1 })
})

test('the time that goes on draws itself alone: in the bar, in its panel, on the dial and in the sheet', async () => {
  await openLists(tasks, [house])
  const tap = (id: string) => act(() => fireEvent.press(screen.getByTestId(id)))
  const second = async () => {
    takeRenders()
    await act(() => jest.advanceTimersByTime(1000))
    const { counts } = takeRenders()
    // Not the icons, the shapes and the texts they are made of.
    const own =
      /^(Session|Panel|Capsule|Adjust|Dial|Action|Tool|Top|Sheet|Focus|Start|Running|Workspace|Modules|Popover)/
    return Object.keys(counts)
      .filter((name) => own.test(name))
      .sort()
  }
  await tap('nav-focus')
  await tap('start-session')
  expect(await second()).toEqual(['Capsule', 'Dial', 'SessionDial'])
  await tap('session-indicator')
  expect(await second()).toEqual(['Capsule', 'Dial', 'PanelTime', 'SessionDial'])
  await act(() => fireEvent.press(screen.getByRole('button', { name: 'Закрыть панель' })))
  await tap('adjust-time')
  expect(await second()).toEqual(['AdjustedTime', 'Capsule', 'Dial', 'SessionDial'])
})
