import { act, fireEvent, screen } from '@testing-library/react-native'
import { router } from 'expo-router'
import { BackHandler } from 'react-native'
import type { TimeResult } from '@steady/task-sync'
import { accountStore } from '@/modules/account'
import { phone } from './fake-phone'
import { device, fakeSpace } from './fake-task-space'
import { openLists, press, restartApp, stopApp } from './task-page'

// Expo's Jest preset loads CommonJS. Exercise the same MobX store through its Node entry.
jest.mock('mobx', () => jest.requireActual('mobx/dist/index.js'))
jest.mock('mobx-react-lite', () => jest.requireActual('mobx-react-lite/dist/index.js'))
const mockPath = { now: '/', listeners: new Set<() => void>() }
jest.mock('expo-router', () => ({
  router: { push: jest.fn() },
  usePathname: () =>
    jest.requireActual<typeof import('react')>('react').useSyncExternalStore(
      (listener) => {
        mockPath.listeners.add(listener)
        return () => mockPath.listeners.delete(listener)
      },
      () => mockPath.now,
    ),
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

const minute = 60_000
const zone = Intl.DateTimeFormat().resolvedOptions().timeZone

beforeEach(async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 22, 18, 0) })
  mockPath.now = '/'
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
const choose = (name: string) => act(() => fireEvent.press(screen.getByRole('radio', { name })))
const range = () => screen.getByTestId('report-range').props.children as string
const time = () => screen.getByTestId('report-time').props.children as string
const rows = () =>
  screen.queryAllByTestId('report-row').map((row) => row.props.accessibilityLabel as string)
const openReport = async () => {
  await tap('nav-more')
  await tap('nav-report')
}

/** A result of work from a moment of December 2026 by the clock of the phone. */
function result(
  [day, hour, from]: [day: number, hour: number, minute: number],
  minutes: number,
  more: Partial<TimeResult> = {},
): TimeResult {
  const start = new Date(2026, 11, day, hour, from).getTime()
  const iso = (moment: number) => new Date(moment).toISOString()
  const [startedAt, endedAt] = [iso(start), iso(start + minutes * minute)]
  const id = startedAt + (more.tool ?? '')
  return {
    ...{ id, session: id, tool: 'stopwatch', owner: null, title: null, timeZone: zone },
    ...{ startedAt, endedAt, activeSeconds: minutes * 60, fullPomodoros: 0, plan: null },
    ...{ endReason: 'stopped', refused: null, delivery: { state: 'local' } },
    segments: [{ kind: 'work', startedAt, endedAt }],
    ...more,
  }
}

const ofTask = { owner: { task: 'task-0', occurrence: 'occurrence-0' }, title: 'Макет' }
async function open(...results: TimeResult[]) {
  device.results.set('guest', results)
  await openLists([{ title: 'Макет', scheduledOn: '2026-12-22' }])
  await openReport()
}

test('«Ещё» opens the week, whose rows tell the tasks with their tools', async () => {
  await open(
    result([21, 9, 0], 25, { ...ofTask, tool: 'pomodoro', fullPomodoros: 1 }),
    result([22, 9, 0], 50, ofTask),
    result([22, 11, 0], 15),
    result([20, 9, 0], 60),
  )
  expect(range()).toBe('21 дек. — 27 дек.')
  expect(time()).toBe('1 ч 30 мин')
  expect(screen.getByText(/^Полные помодоро · /)).toHaveTextContent('Полные помодоро · 1')
  expect(rows()).toEqual([
    'Макет, 1 ч 15 мин, Помодоро 25 мин · Секундомер 50 мин',
    'Без задачи, 15 мин, Секундомер 15 мин',
  ])
  // The bar has the report among the rest.
  expect(screen.queryByTestId('nav-report')).toBeNull()
  expect(screen.getByTestId('nav-more').props.accessibilityState).toMatchObject({ selected: true })
})

test('the arrows go to the periods beside, and «Сегодня» comes back', async () => {
  await open(result([15, 9, 0], 30), result([22, 9, 0], 10))
  expect(screen.getByTestId('report-today')).toBeDisabled()
  await press('Предыдущий период')
  expect([range(), time()]).toEqual(['14 дек. — 20 дек.', '30 мин'])
  await choose('Месяц')
  expect([range(), time()]).toEqual(['1 дек. — 31 дек.', '40 мин'])
  await press('Следующий период')
  expect(range()).toBe('1 янв. 2027 — 31 янв. 2027')
  expect(screen.getByTestId('report-period')).toBeOnTheScreen()
  await press('Вернуться к сегодняшнему дню')
  expect(range()).toBe('1 дек. — 31 дек.')
})

test('work over midnight gives each day its part, and the week all of it', async () => {
  await open(result([21, 23, 50], 20))
  expect(time()).toBe('20 мин')
  await choose('День')
  expect(time()).toBe('10 мин')
  await press('Предыдущий период')
  expect(time()).toBe('10 мин')
})

test('«Хронология» has the sessions with their rest and the marks', async () => {
  await open(
    result([22, 9, 0], 20, {
      ...{ ...ofTask, tool: 'pomodoro', endedAt: new Date(2026, 11, 22, 9, 30).toISOString() },
      segments: [
        {
          kind: 'work',
          startedAt: new Date(2026, 11, 22, 9, 0).toISOString(),
          endedAt: new Date(2026, 11, 22, 9, 20).toISOString(),
        },
        {
          kind: 'break',
          startedAt: new Date(2026, 11, 22, 9, 20).toISOString(),
          endedAt: new Date(2026, 11, 22, 9, 25).toISOString(),
        },
      ],
    }),
  )
  await choose('Хронология')
  expect(screen.getByText(/^22 дек\. · 09:00 — 09:30 · Помодоро/)).toBeOnTheScreen()
  expect(screen.getByText('Отдых 5 мин · пауза 5 мин')).toBeOnTheScreen()
  await tap('nav-tasks')
  await act(() => fireEvent.press(screen.getByRole('checkbox', { name: 'Макет' })))
  await openReport()
  expect(screen.getByTestId('report-mark').props.accessibilityLabel).toBe(
    'Макет, 22 дек. · 18:00 · выполнено',
  )
})

test('the period, the view and the tool outlive a restart', async () => {
  await open(result([22, 9, 0], 10))
  await choose('День')
  await choose('Хронология')
  await press('Инструмент отчёта: Все инструменты')
  await choose('Помодоро')
  await restartApp()
  expect(range()).toBe('22 дек.')
  expect(screen.getByRole('radio', { name: 'Хронология' })).toBeChecked()
  expect(screen.getByRole('button', { name: 'Инструмент отчёта: Помодоро' })).toBeOnTheScreen()
})

test('nothing ever, nothing in the period, nothing of the tool and a failure differ', async () => {
  jest.spyOn(console, 'error').mockImplementation(() => {})
  await open()
  expect(screen.getByText('Записей пока нет')).toBeOnTheScreen()
  // A new result shows in the open report.
  device.results.set('guest', [result([15, 9, 0], 10)])
  await act(async () => device.spaces.at(-1)!.publish())
  expect(screen.getByText('За этот период записей нет')).toBeOnTheScreen()
  await press('Предыдущий период')
  await press('Инструмент отчёта: Все инструменты')
  await choose('Помодоро')
  expect(screen.getByText('Нет записей по выбранным фильтрам')).toBeOnTheScreen()
  await press('Сбросить фильтры')
  expect(time()).toBe('10 мин')
  device.failDay = true
  await press('Следующий период')
  expect(await screen.findByText('Не удалось прочитать записи')).toBeOnTheScreen()
  device.failDay = false
  await tap('retry-report')
  expect(screen.getByText('За этот период записей нет')).toBeOnTheScreen()
})

test('«Хронология» of «Фокус» opens the day once, wherever the report was left', async () => {
  await open(result([22, 9, 0], 10))
  await press('Предыдущий период')
  await tap('nav-focus')
  await press('Хронология за сегодня')
  expect(range()).toBe('22 дек.')
  expect(screen.getByRole('radio', { name: 'Хронология' })).toBeChecked()
  await choose('Неделя')
  await tap('nav-tasks')
  await openReport()
  expect(range()).toBe('21 дек. — 27 дек.')
})

test('«Ещё» closes with a tap elsewhere and the system back', async () => {
  const backs: Parameters<typeof BackHandler.addEventListener>[1][] = []
  jest.spyOn(BackHandler, 'addEventListener').mockImplementation((_event, handler) => {
    backs.push(handler)
    return { remove: () => backs.splice(backs.indexOf(handler), 1) } as never
  })
  await openLists()
  await tap('nav-more')
  expect(screen.getByTestId('nav-report')).toBeOnTheScreen()
  await tap('close-more')
  expect(screen.queryByTestId('nav-report')).toBeNull()
  await tap('nav-more')
  await act(async () => void backs.at(-1)!({} as never))
  expect(screen.queryByTestId('nav-report')).toBeNull()
})

test('what waits to be sent is told with «Повторить», or «Войти» for a closed session', async () => {
  device.resultsQueue = { waiting: 2, signInRequired: false, refused: 0 }
  await open(
    result([22, 9, 0], 10, { delivery: { state: 'pending' } }),
    result([22, 10, 0], 10, { delivery: { state: 'rejected', reason: 'refused' } }),
  )
  expect(screen.getByText('2 результата ожидают отправки')).toBeOnTheScreen()
  await press('Повторить отправку результатов')
  expect(device.sentNow).toBe(1)
  await choose('Хронология')
  expect(screen.getByText(/ · Ожидает отправки$/)).toBeOnTheScreen()
  expect(screen.getByText(/ · Не отправлено: сервер отклонил изменение$/)).toBeOnTheScreen()
  for (const [waiting, label] of [
    [21, '21 результат ожидает отправки'],
    [12, '12 результатов ожидают отправки'],
  ] as const) {
    device.resultsQueue = { waiting, signInRequired: false, refused: 0 }
    await act(async () => device.spaces.at(-1)!.publish())
    expect(screen.getByText(label)).toBeOnTheScreen()
  }
  device.resultsQueue = { waiting: 1, signInRequired: true, refused: 0 }
  await act(async () => device.spaces.at(-1)!.publish())
  expect(screen.queryByTestId('send-results')).toBeNull()
  await tap('sign-in-to-send')
  expect(router.push).toHaveBeenCalledWith('/account')
  device.resultsQueue = { waiting: 0, signInRequired: false, refused: 1 }
  await act(async () => device.spaces.at(-1)!.publish())
  expect(screen.queryByTestId('pending-results')).toBeNull()
})

test('«Ещё» does not stay open under a page that opens by itself', async () => {
  await openLists()
  await tap('nav-more')
  for (const path of ['/account', '/'])
    await act(async () => {
      mockPath.now = path
      mockPath.listeners.forEach((listener) => listener())
    })
  expect(screen.queryByTestId('nav-report')).toBeNull()
})

test('a long «Хронология» stays unfolded at midnight, and folds with another period', async () => {
  const many = (day: number) =>
    Array.from({ length: 70 }, (_, index) =>
      result([day, 8 + Math.floor(index / 10), (index % 10) * 5], 1, { id: `${day}-${index}` }),
    )
  await open(...many(15), ...many(22))
  await choose('Хронология')
  expect(screen.getAllByTestId('report-session')).toHaveLength(60)
  await tap('more-rows')
  expect(screen.getAllByTestId('report-session')).toHaveLength(70)
  await act(() => jest.advanceTimersByTime(7 * 60 * minute))
  expect(screen.getAllByTestId('report-session')).toHaveLength(70)
  await press('Предыдущий период')
  expect(screen.getAllByTestId('report-session')).toHaveLength(60)
})
