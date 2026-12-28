import { act, fireEvent, screen, within } from '@testing-library/react-native'
import { runInAction } from 'mobx'
import { accountStore } from '@/modules/account'
import { fakeAppState, moveClock, phone } from './fake-phone'
import { device, fakeSpace } from './fake-task-space'
import { openLists, press, restartApp, stopApp } from './task-page'

// Expo's Jest preset loads CommonJS. Exercise the same MobX store through its Node entry.
jest.mock('mobx', () => jest.requireActual('mobx/dist/index.js'))
jest.mock('mobx-react-lite', () => jest.requireActual('mobx-react-lite/dist/index.js'))
jest.mock('expo-router', () => ({ router: { push: jest.fn() }, usePathname: () => '/' }))
// Nobody is signed in: «Фокус» of the guest follows the same rules as an account's.
jest.mock('expo-secure-store', () => ({
  getItemAsync: async () => null,
  setItemAsync: async () => {},
  deleteItemAsync: async () => {},
}))
jest.mock('@powersync/react-native', () => ({
  PowerSyncDatabase: jest.fn((options: unknown) => ({ options })),
}))
jest.mock('@steady/task-sync', () => ({
  openAccountTasks: (ports: { database: unknown }) => mockSpace(ports.database),
  openGuestTasks: (ports: { database: unknown }) => mockSpace(ports.database),
}))
const mockSpace = (database: unknown) => fakeSpace(database as never, { state: 'local' })

const today = '2026-12-22'
const minute = 60_000
let appState: ReturnType<typeof fakeAppState>

beforeEach(async () => {
  jest.useFakeTimers({ now: new Date(2026, 11, 22, 10, 0) })
  appState = fakeAppState()
  phone.reset()
  device.reset()
  await accountStore.restore()
})

afterEach(() => {
  stopApp()
  jest.restoreAllMocks()
  jest.useRealTimers()
})

/** Time goes by; the space ends the stages of a pomodoro at their ends, as the package does. */
async function pass(ms: number) {
  await act(() => jest.advanceTimersByTime(ms))
  await act(async () => device.spaces.at(-1)?.settle())
}
/** The phone sleeps, or the app is gone: the clock goes on, and no timer runs. */
const sleep = (ms: number) => jest.setSystemTime(Date.now() + ms)
const openFocus = () => act(() => fireEvent.press(screen.getByTestId('nav-focus')))
const tap = (id: string) => act(() => fireEvent.press(screen.getByTestId(id)))
/** What the dial tells. */
const dial = () => screen.getByTestId('focus-dial').props.accessibilityLabel as string
const told = () =>
  screen.queryByTestId('session-indicator')?.props.accessibilityLabel as string | undefined
const records = () =>
  screen.queryAllByTestId('last-result').map((row) => row.props.accessibilityLabel as string)
const dayTime = () => screen.getByTestId('day-time').props.children as string
/** When the system is about to tell of the end of a stage, in minutes from now, and of what. */
const planned = () =>
  phone.scheduled.map(({ at, body }) => [(at - Date.now()) / minute, body] as const)

async function open(tasks: string[] = ['Собрать макет']) {
  await openLists(tasks.map((title) => ({ title, scheduledOn: today })))
  await openFocus()
}
async function startPomodoroOfTask() {
  await openLists([{ title: 'Собрать макет', scheduledOn: today }])
  await press('Инструменты времени: Собрать макет')
  await act(() => fireEvent.press(screen.getByRole('menuitem', { name: 'Помодоро' })))
}

test('the stopwatch runs without a task, and only its result is in the day', async () => {
  await open()
  expect(screen.getByText('Записей пока нет. Они появятся после первой сессии.')).toBeOnTheScreen()
  await tap('tool-stopwatch')
  expect(dial()).toBe('Секундомер, 00:00, Активное время')
  await press('Начать')
  await pass(3 * minute)
  expect(dial()).toBe('Секундомер, 03:00, Активное время')
  expect(told()).toBe('Секундомер, 03:00, идёт')
  expect(screen.getByTestId('tool-pomodoro')).toBeDisabled()
  expect(screen.queryByTestId('start-session')).toBeNull()
  expect(dayTime()).toBe('0 мин')

  await press('Пауза')
  await pass(minute)
  expect(dial()).toBe('Пауза, 03:00, Активное время')
  await press('Стоп')
  expect(dayTime()).toBe('3 мин')
  expect(records()).toEqual(['Без задачи, Секундомер · 10:00–10:04, 3 мин'])
  // The next one begins with the same tool, also after a restart.
  await restartApp()
  expect(dial()).toBe('Секундомер, 00:00, Активное время')
})

test('«Начать» counts for the chosen task, which has to be open', async () => {
  await open(['Собрать макет', 'Ответить на письмо'])
  await press('Задача для фокуса: Без задачи')
  await act(() => fireEvent.press(screen.getByLabelText('Ответить на письмо')))
  await press('Начать')
  expect(screen.getByTestId('focus-owner')).toHaveTextContent('Ответить на письмо')
  expect(device.sessions.get('guest')?.owner?.occurrence).toBe('occurrence-1')
})

test('the last five results show, and the day has only its own', async () => {
  // Each shows by the clock of its own zone, here the one of the device.
  const { timeZone } = Intl.DateTimeFormat().resolvedOptions()
  const result = (at: number, minutes: number) => {
    const iso = (moment: number) => new Date(moment).toISOString()
    const [startedAt, endedAt] = [iso(at), iso(at + minutes * minute)]
    return {
      ...{ id: iso(at), session: iso(at), tool: 'pomodoro' as const, owner: null, title: null },
      ...{ startedAt, endedAt, timeZone, activeSeconds: minutes * 60, fullPomodoros: 1 },
      ...{ endReason: 'finished' as const, plan: null, refused: null },
      delivery: { state: 'local' as const },
      segments: [{ kind: 'work' as const, startedAt, endedAt }],
    }
  }
  const day = (count: number) => new Date(2026, 11, count, 9, 0).getTime()
  device.results.set(
    'guest',
    [17, 18, 19, 20, 21, 22].map((on) => result(day(on), 25)),
  )
  await open()
  expect(dayTime()).toBe('25 мин')
  expect(screen.getByLabelText('Полные помодоро: 1')).toBeOnTheScreen()
  expect(records()).toHaveLength(5)
  expect(records()[0]).toBe('Без задачи, Помодоро · 09:00–09:25, 25 мин')
})

test('a pomodoro goes through its stages and tells each end', async () => {
  await open()
  expect(dial()).toBe('Помодоро, 25:00, 4 × 25 мин · отдых 5 / 15 мин')
  expect(screen.getByTestId('reset-cycle')).toBeDisabled()
  await press('Начать')
  expect(dial()).toBe('Помодоро, 25:00, Интервал 1 из 4')
  expect(phone.asked).toBe(1)
  expect(planned()).toEqual([[25, 'Пора начать короткий отдых.']])

  await pass(25 * minute)
  expect(dial()).toBe('Помодоро, 05:00, Короткий отдых')
  expect(told()).toBe('Помодоро · Короткий отдых, 05:00, ожидание')
  expect(planned()).toEqual([])
  // The buttons have just moved under the finger.
  await press('Стоп')
  expect(told()).toBeDefined()
  await pass(600)
  await press('Начать отдых')
  expect(planned()).toEqual([[5, 'Пора вернуться к работе.']])
  await pass(5 * minute)
  expect(told()).toBe('Помодоро · Интервал 2 из 4, 25:00, ожидание')
  await pass(600)
  await press('Начать следующий интервал')
  await pass(minute)
  await press('Стоп')
  expect(records()).toEqual(['Без задачи, Помодоро · 10:00–10:31, 26 мин'])
  expect(phone.scheduled).toEqual([])
  await press('Сбросить цикл: 1 из 4')
  expect(screen.getByText('Сбросить цикл: 0 из 4')).toBeOnTheScreen()
  // The answer is known.
  expect(phone.asked).toBe(1)
})

test('an early break keeps the rest of the interval and moves the notification', async () => {
  await open()
  await press('Начать')
  await pass(10 * minute)
  await press('Отдых')
  expect(dial()).toBe('Помодоро, 05:00, Короткий отдых')
  expect(planned()).toEqual([[5, 'Пора вернуться к работе.']])
  await pass(minute)
  await press('К работе')
  expect(dial()).toBe('Помодоро, 15:00, Интервал 1 из 4')
  expect(planned()).toEqual([[15, 'Пора начать короткий отдых.']])
  await pass(minute)
  await press('Пауза')
  expect(phone.scheduled).toEqual([])
  expect(dial()).toBe('Пауза, 14:00, Интервал 1 из 4')
  await pass(minute)
  await press('Продолжить')
  expect(planned()).toEqual([[14, 'Пора начать короткий отдых.']])
})

test('the first notification is planned once the user agrees, with what is left by then', async () => {
  let answer = () => {}
  phone.deciding = new Promise((resolve) => (answer = resolve))
  await open()
  await press('Начать')
  await pass(10_000)
  expect([phone.asked, phone.scheduled]).toEqual([1, []])
  await act(async () => answer())
  expect(phone.scheduled).toHaveLength(1)
  expect(phone.scheduled[0]!.at - Date.now()).toBe(25 * minute - 10_000)
})

test.each(['Пауза', 'Стоп'])('an answer after «%s» brings no earlier plan back', async (name) => {
  let answer = () => {}
  phone.deciding = new Promise((resolve) => (answer = resolve))
  await open()
  await press('Начать')
  await pass(minute)
  await press(name)
  await act(async () => answer())
  expect([phone.permission, phone.scheduled]).toEqual(['granted', []])
})

test('without the permission a pomodoro goes on, and nobody is asked twice', async () => {
  const failed = jest.spyOn(console, 'error')
  phone.answer = 'denied'
  await open()
  await press('Начать')
  await pass(minute)
  await press('Пауза')
  await pass(600)
  await press('Продолжить')
  expect(dial()).toBe('Помодоро, 24:00, Интервал 1 из 4')
  expect([phone.asked, phone.scheduled]).toEqual([1, []])
  expect(failed).not.toHaveBeenCalled()
})

test('Android, which calls the permission denied before anyone was asked, is asked for it', async () => {
  phone.deniedAtFirst = true
  await open()
  await press('Начать')
  expect(phone.asked).toBe(1)
  expect(planned()).toEqual([[25, 'Пора начать короткий отдых.']])
})

test('a slow answer about the permission holds back neither a notification nor a pause', async () => {
  phone.permission = 'granted'
  let answer = () => {}
  phone.answering = new Promise((resolve) => (answer = resolve))
  await open()
  await press('Начать')
  expect(planned()).toEqual([[25, 'Пора начать короткий отдых.']])
  await pass(minute)
  await press('Пауза')
  expect(phone.scheduled).toEqual([])
  await act(async () => answer())
  expect(phone.scheduled).toEqual([])
})

test('locked, the stages end at their own ends, and the system tells of them', async () => {
  device.plan = { ...device.plan, autoBreak: true }
  await open()
  await press('Начать')
  await pass(minute)
  expect(planned()).toEqual([
    [24, 'Начался короткий отдых.'],
    [29, 'Пора вернуться к работе.'],
  ])
  await act(async () => appState('background'))
  sleep(26 * minute)
  // Nothing is taken back while the app is away.
  expect(phone.scheduled).toHaveLength(2)
  await act(async () => appState('active'))
  expect(dial()).toBe('Помодоро, 03:00, Короткий отдых')
  expect(planned()).toEqual([[3, 'Пора вернуться к работе.']])
  await pass(600)
  await press('Стоп')
  expect(records()).toEqual(['Без задачи, Помодоро · 10:00–10:27, 25 мин'])
})

test('an end the app still sees in the background is left for the system to tell', async () => {
  await open()
  await press('Начать')
  await pass(25 * minute - 1)
  await act(async () => appState('background'))
  await pass(5)
  expect(phone.scheduled).toHaveLength(1)
  await act(async () => appState('active'))
  expect(phone.scheduled).toEqual([])
})

test('a pause given as the app leaves takes the notification back', async () => {
  await open()
  await press('Начать')
  await pass(minute)
  await act(async () => {
    fireEvent.press(screen.getByRole('button', { name: 'Пауза' }))
    appState('background')
  })
  expect(phone.scheduled).toEqual([])
})

test('without the app a pomodoro goes on, and its pause stays a pause', async () => {
  await open()
  await press('Начать')
  await pass(minute)
  sleep(10 * minute)
  // The system still has the notification of the start before.
  expect(phone.scheduled).toHaveLength(1)
  await restartApp()
  expect(dial()).toBe('Помодоро, 14:00, Интервал 1 из 4')
  expect(planned()).toEqual([[14, 'Пора начать короткий отдых.']])
  sleep(24 * 60 * minute)
  await restartApp()
  // It waited for the user since the end of the interval.
  expect(dial()).toBe('Помодоро, 05:00, Короткий отдых')
  expect(phone.scheduled).toEqual([])
})

test('the clock of the phone moved changes nothing of the time on screen', async () => {
  await open()
  await press('Начать')
  await pass(minute)
  moveClock(-3 * 60 * minute)
  await pass(minute)
  expect(dial()).toBe('Помодоро, 23:00, Интервал 1 из 4')
  await act(async () => appState('active'))
  expect(planned()).toEqual([[23, 'Пора начать короткий отдых.']])
})

test('a pomodoro of a task opens over the whole screen and folds back', async () => {
  await startPomodoroOfTask()
  const full = () => screen.queryByTestId('full-focus')
  expect(within(full()!).getByText('Собрать макет')).toBeOnTheScreen()
  await press('Свернуть фокус')
  expect(full()).toBeNull()
  expect(told()).toBe('Помодоро · Интервал 1 из 4, 25:00, идёт')
  await tap('session-indicator')
  await press('Открыть фокус')
  expect(full()).not.toBeNull()
  await pass(minute)
  // The module behind the screen has no buttons of its own here.
  await press('Стоп')
  expect(full()).toBeNull()
  // Another session does not open it by itself.
  await openFocus()
  await press('Начать')
  expect(full()).toBeNull()
})

test('a dial opened later shows the time at once, also in a module shown again', async () => {
  await open()
  await press('Начать')
  await act(() => fireEvent.press(screen.getByTestId('nav-tasks')))
  sleep(10 * minute + 100)
  await openFocus()
  expect(dial()).toBe('Помодоро, 15:00, Интервал 1 из 4')
})

test('«Выполнить» of the task ends the pomodoro and takes the notification back', async () => {
  await startPomodoroOfTask()
  await press('Свернуть фокус')
  await pass(2 * minute)
  await act(() => fireEvent.press(screen.getByRole('checkbox', { name: 'Собрать макет' })))
  expect(told()).toBeUndefined()
  expect(phone.scheduled).toEqual([])
  expect(device.results.get('guest')?.[0]?.endReason).toBe('owner_completed')
})

/** What is written now waits until the result is called. */
function holdWrites() {
  let written = () => {}
  device.writing = new Promise((resolve) => (written = resolve))
  return async () => {
    device.writing = Promise.resolve()
    await act(async () => written())
  }
}

test('a second press of «Начать» starts nothing more', async () => {
  await open()
  const write = holdWrites()
  await press('Начать')
  expect(screen.getByTestId('start-session')).toBeDisabled()
  await tap('start-session')
  await write()
  expect(told()).toMatch(/идёт$/)
  await pass(minute)
  await press('Стоп')
  expect(records()).toHaveLength(1)
})

test('«Стоп» right after «Пауза» works though the pause is still being answered', async () => {
  await open()
  await tap('tool-stopwatch')
  await press('Начать')
  await pass(minute)
  await press('Пауза')
  await press('Стоп')
  expect(told()).toBeUndefined()
  expect(records()).toEqual([expect.stringMatching(/, 1 мин$/)])
})

test('a menu closed before its pomodoro has started opens nothing', async () => {
  await openLists([{ title: 'Собрать макет', scheduledOn: today }])
  await press('Инструменты времени: Собрать макет')
  const write = holdWrites()
  await act(() => fireEvent.press(screen.getByRole('menuitem', { name: 'Помодоро' })))
  await press('Закрыть меню')
  await write()
  expect(told()).toBe('Помодоро · Интервал 1 из 4, 25:00, идёт')
  expect(screen.queryByTestId('full-focus')).toBeNull()
})

test('a session that cannot be saved waits on a pause for «Повторить»', async () => {
  await open()
  await press('Начать')
  await pass(2 * minute)
  device.failWrites = true
  await press('Стоп')
  expect(dial()).toBe('Пауза, 23:00, Интервал 1 из 4')
  expect(told()).toBe('Не удалось сохранить сессию, 23:00. Повторить')
  expect(phone.scheduled).toEqual([])
  await tap('save-session')
  expect(screen.getByTestId('save-error')).toBeOnTheScreen()
  await pass(5 * minute)
  device.failWrites = false
  await tap('session-indicator')
  expect(screen.queryByTestId('save-error')).toBeNull()
  expect(dial()).toBe('Пауза, 23:00, Интервал 1 из 4')
  await press('Стоп')
  expect(records()).toEqual([expect.stringMatching(/, 2 мин$/)])
})

test('results that cannot be read differ from no results', async () => {
  await open()
  await act(async () => device.spaces.at(-1)!.fail())
  expect(screen.getByText('Не удалось прочитать записи. Повторите попытку.')).toBeOnTheScreen()
  await tap('retry-results')
  expect(screen.getByText(/^Записей пока нет/)).toBeOnTheScreen()
})

test('«Сбросить цикл» changes which break the system is to tell of', async () => {
  device.cycles.set('guest', 3)
  await open()
  await press('Начать')
  expect(planned()).toEqual([[25, 'Пора начать длинный отдых.']])
  await press('Сбросить цикл: 3 из 4')
  expect(planned()).toEqual([[25, 'Пора начать короткий отдых.']])
})

test('the last results do not hide that the day cannot be read', async () => {
  device.failDay = true
  await open()
  expect(screen.getByText('Не удалось прочитать записи. Повторите попытку.')).toBeOnTheScreen()
  device.failDay = false
  await tap('retry-results')
  expect(dayTime()).toBe('0 мин')
})

describe('«Изменить остаток»', () => {
  const adjusted = () => screen.getByTestId('adjusted-time').props.children as string
  const type = (text: string) =>
    act(() => fireEvent.changeText(screen.getByLabelText('Приращение, минуты'), text))

  test('adds the last minutes again without a stop, and moves the notification', async () => {
    await open()
    await press('Начать')
    await pass(minute)
    for (const left of ['29:00', '34:00']) {
      await press('Изменить оставшееся время')
      expect(adjusted()).toBe('Новый остаток: ' + left)
      await press('Применить')
      expect(dial()).toBe(`Помодоро, ${left}, Интервал 1 из 4`)
    }
    expect(told()).toBe('Помодоро · Интервал 1 из 4, 34:00, идёт')
    expect(planned()).toEqual([[34, 'Пора начать короткий отдых.']])
    // What is left to come of it goes down with the time.
    await press('Изменить оставшееся время')
    await pass(1000)
    expect(adjusted()).toBe('Новый остаток: 38:59')
    await press('Закрыть')
    expect(dial()).toBe('Помодоро, 33:59, Интервал 1 из 4')
  })

  test('steps over nothing and takes no more than 20 minutes either way', async () => {
    await open()
    await press('Начать')
    await press('Изменить оставшееся время')
    await type('1')
    await press('Убавить минуту')
    expect(adjusted()).toBe('Новый остаток: 24:00')
    await type('−20')
    expect(screen.getByRole('button', { name: 'Убавить минуту' })).toBeDisabled()
    for (const wrong of ['21', '0', '-', '2.5']) {
      await type(wrong)
      expect(screen.getByRole('button', { name: 'Применить' })).toBeDisabled()
      expect(screen.getByText('От −20 до 20 минут, не ноль.')).toBeOnTheScreen()
    }
  })

  test('nothing left ends the interval by hand: it is no full pomodoro', async () => {
    device.plan = { ...device.plan, autoBreak: true }
    await open()
    await press('Начать')
    await pass(18 * minute)
    await press('Изменить оставшееся время')
    await type('-20')
    expect(adjusted()).toBe('Новый остаток: 00:00')
    await press('Применить')
    expect(told()).toBe('Помодоро · Короткий отдых, 05:00, ожидание')
    expect(phone.scheduled).toEqual([])
    expect(device.cycles.get('guest')).toBe(0)
    expect(screen.queryByTestId('adjust-time')).toBeNull()
  })

  test('keeps a pause, and goes with the interval', async () => {
    await open()
    await press('Начать')
    await press('Пауза')
    await press('Изменить оставшееся время')
    await press('Применить')
    expect(dial()).toBe('Пауза, 30:00, Интервал 1 из 4')
    await pass(600)
    await press('Продолжить')
    await press('Изменить оставшееся время')
    await pass(30 * minute)
    expect(screen.queryByTestId('adjustment')).toBeNull()
  })

  test('does not come back with the next interval', async () => {
    await open()
    await press('Начать')
    await press('Изменить оставшееся время')
    await type('-20')
    await pass(25 * minute)
    expect(screen.queryByTestId('adjustment')).toBeNull()
    await pass(600)
    await press('К работе')
    expect(dial()).toBe('Помодоро, 25:00, Интервал 2 из 4')
    expect(screen.queryByTestId('adjustment')).toBeNull()
    // Nor after the user has ended the interval with it.
    await press('Изменить оставшееся время')
    await type('-20')
    await pass(6 * minute)
    await press('Применить')
    await pass(600)
    await press('К работе')
    expect(dial()).toBe('Помодоро, 25:00, Интервал 3 из 4')
    expect(screen.queryByTestId('adjustment')).toBeNull()
  })

  test('goes with its interval while the phone sleeps over the next ones', async () => {
    device.plan = { ...device.plan, autoBreak: true, autoNext: true }
    await open()
    await press('Задача для фокуса: Без задачи')
    await act(() => fireEvent.press(screen.getByLabelText('Собрать макет')))
    await press('Начать')
    await press('Изменить оставшееся время')
    await act(async () => appState('background'))
    sleep(31 * minute)
    await act(async () => appState('active'))
    expect(dial()).toBe('Помодоро, 24:00, Интервал 2 из 4')
    expect(screen.queryByTestId('adjustment')).toBeNull()
  })

  test('a change written after its sheet was closed closes no other one', async () => {
    await open()
    await press('Начать')
    await press('Изменить оставшееся время')
    const write = holdWrites()
    await press('Применить')
    await press('Закрыть')
    await press('Изменить оставшееся время')
    await write()
    expect(screen.getByTestId('adjustment')).toBeOnTheScreen()
    await press('Закрыть')
    expect(dial()).toBe('Помодоро, 30:00, Интервал 1 из 4')
  })

  test('a change that cannot be written is told and can be repeated', async () => {
    await open()
    await press('Начать')
    await press('Изменить оставшееся время')
    device.failWrites = true
    await press('Применить')
    expect(
      await screen.findByText('Не удалось изменить остаток. Повторите попытку.'),
    ).toBeOnTheScreen()
    device.failWrites = false
    await press('Применить')
    expect(dial()).toBe('Пауза, 30:00, Интервал 1 из 4')
  })
})

describe('another space', () => {
  const a = { id: 'ead06aae-43ad-4178-96e7-9e83d159c4a0', email: 'a@example.test' }
  const b = { id: '01e5e0dc-b55f-4281-a7cd-7974a4b8fa78', email: 'b@example.test' }
  const signIn = (next: typeof a | null) =>
    act(async () => runInAction(() => void (accountStore.account = next)))
  const startStopwatch = async () => {
    await openFocus()
    await tap('tool-stopwatch')
    await press('Начать')
  }
  const saved = (file: string) =>
    (device.results.get(file) ?? []).map(({ tool, activeSeconds }) => [tool, activeSeconds])
  afterEach(() =>
    act(async () =>
      runInAction(() => {
        accountStore.account = null
        accountStore.lapsed = null
        accountStore.needsSignIn = false
      }),
    ),
  )

  test('a pomodoro of an account waits for it on a pause, and the guest has a stopwatch', async () => {
    await open()
    await signIn(a)
    await openFocus()
    await press('Начать')
    await pass(10 * minute)
    expect(phone.scheduled).toHaveLength(1)

    await signIn(null)
    expect(told()).toBeUndefined()
    expect(phone.scheduled).toEqual([])
    await startStopwatch()
    await pass(24 * 60 * minute)
    expect(told()).toBe('Секундомер, 1440:00, идёт')

    await signIn(a)
    expect(told()).toBe('Помодоро · Интервал 1 из 4, 15:00, на паузе')
    expect(phone.scheduled).toEqual([])
    await openFocus()
    await press('Продолжить')
    await pass(minute)
    await press('Стоп')
    expect([saved('accounts/' + a.id), saved('guest')]).toEqual([[['pomodoro', 660]], []])
    // The stopwatch of the guest stopped with the sign-in, and goes on from there.
    await signIn(null)
    expect(told()).toBe('Секундомер, 1440:00, на паузе')
  })

  test('a session of one account neither shows nor stands in the way in another', async () => {
    await open()
    await signIn(a)
    await startStopwatch()
    await pass(5 * minute)
    await signIn(b)
    expect(told()).toBeUndefined()
    await startStopwatch()
    await pass(minute)
    await press('Стоп')
    await signIn(a)
    expect(told()).toBe('Секундомер, 05:00, на паузе')
    // A restart later it is still on the pause.
    sleep(60 * minute)
    await restartApp()
    expect(told()).toBe('Секундомер, 05:00, на паузе')
    await openFocus()
    await press('Стоп')
    expect([saved('accounts/' + a.id), saved('accounts/' + b.id)]).toEqual([
      [['stopwatch', 300]],
      [['stopwatch', 60]],
    ])
  })

  test('a session of the device that sso has closed does not stop the time', async () => {
    await open()
    await signIn(a)
    await startStopwatch()
    await pass(minute)
    await act(async () =>
      runInAction(() => {
        accountStore.account = null
        accountStore.lapsed = a
        accountStore.needsSignIn = true
      }),
    )
    await pass(minute)
    expect(told()).toBe('Секундомер, 02:00, идёт')
  })

  test('opens although the pause of the last one cannot be written', async () => {
    await open()
    await press('Начать')
    await pass(minute)
    device.failWrites = true
    await signIn(a)
    expect(device.spaces.map(({ closed }) => closed)).toEqual([true, false])
    expect(phone.scheduled).toEqual([])
  })
})
