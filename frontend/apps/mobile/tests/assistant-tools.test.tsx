import type { ProposedSettings, ProposedTimer, TaskOccurrence } from '@steady/task-sync'
import { defaultPlan } from '@steady/task-sync/time-session'
import { act, fireEvent, screen, within } from '@testing-library/react-native'
import { Appearance } from 'react-native'
import { themeChoice } from '@/modules/settings'
import { tasksFor } from '@/modules/task-space'
import { openThemeChange } from '../../../packages/task-sync/service/theme-change.ts'
import {
  a,
  ask,
  chatIsOpen,
  goTo,
  leavePhone,
  newPhone,
  openChat,
  play,
  settled,
  tap,
} from './assistant-app'
import { recording, serviceOf } from './fake-assistant'
import { phone } from './fake-phone'
import { device, fakeSpace } from './fake-task-space'
import { aProject, press, pressBack, restartApp } from './task-page'

// The cards of the time tools and of the settings, and the session in the header of the chat. What a decision does to
// the session is played by the test with the commands of the space; that both are one transaction is the business of
// @steady/task-sync.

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
const mockOpened: { theme?: unknown }[] = []
jest.mock('@steady/task-sync', () => {
  const open =
    (state: 'local' | 'confirmed') =>
    ({ database, ...ports }: { database: unknown }) => {
      mockOpened.push(ports)
      return jest
        .requireActual<{ fakeSpace: typeof fakeSpace }>('./fake-task-space')
        .fakeSpace(database, { state })
    }
  return { openAccountTasks: open('confirmed'), openGuestTasks: open('local') }
})
jest.mock('@steady/assistant-client', () => ({
  ...jest.requireActual<object>('./fake-assistant'),
  references: { parse: (given: unknown) => given },
}))

const minute = 60_000
const file = 'accounts/' + a.id
const setScheme = jest.spyOn(Appearance, 'setColorScheme').mockImplementation(() => {})

beforeEach(async () => {
  await newPhone()
  mockOpened.length = 0
  device.projects.set(file, [aProject('Студия')])
  const task: Partial<TaskOccurrence> = { completed: false, plannedTime: null, completedAt: null }
  device.files.set(file, [
    {
      ...{ ...task, id: 'occurrence-0', taskId: 'task-0', title: 'Подготовить экран' },
      ...{ delivery: { state: 'confirmed' }, scheduledOn: '2026-12-22' },
      project: aProject('Студия'),
    } as never,
  ])
})
afterEach(leavePhone)

const space = () => tasksFor(a.id)
const session = () => device.sessions.get(file) ?? null
const pass = (ms: number) => act(async () => void (await jest.advanceTimersByTimeAsync(ms)))
const start = (tool: 'pomodoro' | 'stopwatch', occurrence: string | null) =>
  act(async () => space().startSession({ tool, occurrence }))

const waiting = { result: null, version: 0, isTold: true }
type Timer = Partial<Omit<ProposedTimer, 'kind'>> & Pick<ProposedTimer, 'action'>
/** What the model proposes for the tools from now on; a decision does it to the session of the phone. */
function proposesTimer(asked: Timer) {
  const { api, functions } = serviceOf(a.id)
  const change: ProposedTimer = {
    ...{ kind: 'timer', tool: 'pomodoro', session: session()?.id ?? null },
    ...{ task: null, title: null, project: null, owner: null, plan: null, ...asked },
  }
  functions.decisions.clear()
  functions.readings.set('propose_timer', ({ call }) => ({
    ...{ kind: 'proposed', change, state: functions.decisions.get(call) ?? waiting },
  }))
  const { decide } = functions.api
  api.decide = async (call, decision) => {
    const answer = await decide(call, decision)
    const does = { pause: 'pause', resume: 'resume' } as const
    if (decision.kind === 'apply') {
      if (change.action === 'start')
        await space().startSession({
          ...{ tool: change.tool, occurrence: change.task && 'occurrence-0' },
        })
      else await space()[`${change.action}Session`](change.session!)
    }
    if (decision.kind === 'undo' && change.action !== 'start' && change.action !== 'stop')
      await space()[`${does[change.action === 'pause' ? 'resume' : 'pause']}Session`](
        change.session!,
      )
    return answer
  }
}
async function askFor(name: string, asked: Timer) {
  proposesTimer(asked)
  await ask(recording(name).asked)
  await play(name, 1)
}
const card = () => within(screen.getAllByTestId('proposal').at(-1)!)
const decide = async (id: 'apply-proposal' | 'undo-proposal') => {
  await act(async () => void fireEvent.press(card().getByTestId(id)))
  await settled()
}
const indicator = () => screen.queryByTestId('session-indicator')
const told = () => indicator()?.props.accessibilityLabel as string | undefined
const onTask = { task: 'task-0', title: 'Подготовить экран', project: 'Студия' }

test('«Начать» starts the pomodoro of the card on this phone and leaves the user in the chat', async () => {
  await openChat()
  expect(indicator()).toBeNull()
  await askFor('timer-start', { action: 'start', ...onTask, plan: defaultPlan })
  expect(card().getByRole('header', { name: 'Помодоро' })).toBeOnTheScreen()
  expect(card().getByText('Подготовить экран')).toBeOnTheScreen()
  expect(card().getByText('4 × 25 мин · отдых 5 / 15 мин')).toBeOnTheScreen()
  expect(card().getByText('Студия')).toBeOnTheScreen()
  expect(card().getByTestId('apply-proposal')).toHaveAccessibleName('Начать')

  await decide('apply-proposal')
  expect(card().getByText('Запущено')).toBeOnTheScreen()
  expect(card().queryByTestId('undo-proposal')).toBeNull()
  expect(chatIsOpen()).toBe(true)
  expect(screen.queryByTestId('full-focus')).toBeNull()
  expect(told()).toBe('Помодоро · Интервал 1 из 4, 25:00, идёт')

  // It goes on as one of «Фокус»: the system tells of its end, also after it has unloaded the app.
  await pass(minute)
  const end = new Date(2026, 11, 22, 10, 25).getTime()
  expect(phone.scheduled).toMatchObject([{ title: 'Интервал закончен', at: end }])
  await act(async () => goTo('background'))
  await restartApp()
  await settled()
  await tap('nav-assistant')
  expect(told()).toBe('Помодоро · Интервал 1 из 4, 24:00, идёт')
})

test('the session in the header opens «Фокус»: a pomodoro of a task over the chat, any other its module', async () => {
  await openChat()
  await start('pomodoro', 'occurrence-0')
  await tap('session-indicator')
  expect(screen.getByTestId('full-focus')).toBeOnTheScreen()
  await tap('close-focus')
  expect(chatIsOpen()).toBe(true)

  await act(async () => space().pauseSession(session()!.id))
  expect(told()).toMatch(/на паузе$/)
  await act(async () => space().stopSession(session()!.id))
  expect(indicator()).toBeNull()

  await start('stopwatch', null)
  expect(told()).toBe('Секундомер, 00:00, идёт')
  await tap('session-indicator')
  await settled()
  expect(chatIsOpen()).toBe(false)
  expect(screen.getByTestId('focus-dial')).toBeOnTheScreen()
})

test('the header saves a session that could not be kept', async () => {
  await openChat()
  await start('stopwatch', null)
  device.failWrites = true
  await act(
    async () =>
      void (await space()
        .pauseSession(session()!.id)
        .catch(() => {})),
  )
  expect(told()).toMatch(/^Не удалось сохранить сессию/)
  device.failWrites = false
  await tap('session-indicator')
  await settled()
  expect(chatIsOpen()).toBe(true)
  expect(told()).toMatch(/на паузе$/)
})

test('«Настройки» and the details under the chat give way to the module of the session', async () => {
  await openChat()
  await tap('close-assistant')
  await tap('nav-more')
  await tap('nav-settings')
  await tap('nav-assistant')
  await start('stopwatch', 'occurrence-0')
  await tap('session-indicator')
  await settled()
  expect(screen.queryByRole('header', { name: 'Настройки' })).toBeNull()
  expect(screen.getByTestId('focus-dial')).toBeOnTheScreen()
})

test('a second session does not begin, and the card leads to the task of the first', async () => {
  await openChat()
  await start('pomodoro', 'occurrence-0')
  await askFor('timer-free', { action: 'start', tool: 'stopwatch' })
  expect(card().getByRole('header', { name: 'Секундомер' })).toBeOnTheScreen()
  expect(card().getByText('Без задачи')).toBeOnTheScreen()
  const busy = 'Уже идёт помодоро «Подготовить экран». Остановите эту сессию, чтобы начать новую.'
  expect(card().getByText(busy)).toBeOnTheScreen()
  expect(card().queryByTestId('apply-proposal')).toBeNull()

  await press('К текущей задаче')
  await settled()
  expect(screen.getByTestId('details-title').props.value).toBe('Подготовить экран')
  await pressBack()
  expect(chatIsOpen()).toBe(true)
  expect(card().getByText(busy)).toBeOnTheScreen()

  // Over, it is in the way no more.
  await act(async () => space().stopSession(session()!.id))
  expect(card().queryByText(busy)).toBeNull()
  expect(card().getByTestId('apply-proposal')).toBeEnabled()
})

test('a session without a task has none to go to', async () => {
  await openChat()
  await start('stopwatch', null)
  await askFor('timer-free', { action: 'start', tool: 'stopwatch' })
  expect(
    card().getByText('Уже идёт секундомер без задачи. Остановите эту сессию, чтобы начать новую.'),
  ).toBeOnTheScreen()
  expect(card().getAllByRole('button')).toHaveLength(1)
  expect(card().getByRole('button', { name: 'Не надо' })).toBeOnTheScreen()
})

test('a pause and a resume are taken back while the session is as they left it', async () => {
  await openChat()
  await start('stopwatch', 'occurrence-0')
  await askFor('timer-pause', { action: 'pause', tool: 'stopwatch', ...onTask })
  const answer = serviceOf(a.id).last().reply
  await decide('apply-proposal')
  expect(card().getByText('На паузе')).toBeOnTheScreen()
  expect(told()).toMatch(/на паузе$/)
  await decide('undo-proposal')
  expect(told()).toMatch(/идёт$/)
  expect(card().getByTestId('apply-proposal')).toHaveAccessibleName('Поставить на паузу')

  await decide('apply-proposal')
  // Gone on with elsewhere, there is nothing to take back.
  await act(async () => space().resumeSession(session()!.id))
  expect(card().getByText('На паузе')).toBeOnTheScreen()
  expect(card().queryByTestId('undo-proposal')).toBeNull()

  await act(async () => space().pauseSession(session()!.id))
  await play('decided', 1, Infinity, answer)
  await askFor('timer-resume', { action: 'resume', tool: 'stopwatch', ...onTask })
  await decide('apply-proposal')
  expect(card().getByText('Продолжено')).toBeOnTheScreen()
  expect(card().getByTestId('undo-proposal')).toBeOnTheScreen()
})

test('a card is of its own session: over, it leaves the card nothing to do, not even «Обновить»', async () => {
  await openChat()
  await start('stopwatch', 'occurrence-0')
  await pass(minute)
  await askFor('timer-pause', { action: 'pause', tool: 'stopwatch', ...onTask })
  await act(async () => space().pauseSession(session()!.id))
  expect(card().getByText('Сессия уже на паузе')).toBeOnTheScreen()
  expect(card().queryByRole('button')).toBeNull()
  await act(async () => space().stopSession(session()!.id))
  await start('stopwatch', null)
  expect(card().getByText('Эта сессия уже закончилась')).toBeOnTheScreen()
  expect(card().queryByRole('button')).toBeNull()
})

test('a decision that comes too late leaves the card out of date, not with its button', async () => {
  await openChat()
  await start('stopwatch', 'occurrence-0')
  await askFor('timer-pause', { action: 'pause', tool: 'stopwatch', ...onTask })
  // The session has ended while the app was away, and the screen hears of that before the answer.
  serviceOf(a.id).api.decide = async () => {
    await space().stopSession(session()!.id)
    await Promise.resolve()
    return { problem: 'Эта сессия уже закончилась' }
  }
  await decide('apply-proposal')
  expect(card().getAllByText('Эта сессия уже закончилась')).toHaveLength(1)
  expect(card().queryByRole('button')).toBeNull()
})

test('«Остановить» keeps the time and has no way back', async () => {
  await openChat()
  await start('stopwatch', 'occurrence-0')
  await pass(12 * minute)
  await askFor('timer-stop', { action: 'stop', tool: 'stopwatch', ...onTask })
  expect(card().getByText('Время сохранится в отчёте')).toBeOnTheScreen()
  await decide('apply-proposal')
  expect(card().getByText('Остановлено')).toBeOnTheScreen()
  expect(card().queryByRole('button')).toBeNull()
  expect(indicator()).toBeNull()
  expect(device.results.get(file)).toMatchObject([{ activeSeconds: 720 }])
})

test('the settings of the card are told as they were and as they will be', async () => {
  const change: ProposedSettings = {
    kind: 'settings',
    values: { profile_name: 'Анна', theme: 'dark', work: 50, short_break: 10 },
    before: { profile_name: null, theme: 'light', work: 25, short_break: 5 },
  }
  const { functions } = serviceOf(a.id)
  functions.readings.set('propose_settings', ({ call }) => ({
    ...{ kind: 'proposed', change, state: functions.decisions.get(call) ?? waiting },
  }))
  await openChat()
  await ask(recording('settings').asked)
  await play('settings', 1)
  expect(card().getByRole('header', { name: 'Настройки' })).toBeOnTheScreen()
  const rows = () =>
    card()
      .getAllByTestId('changed-row')
      .map((row) => row.props.accessibilityLabel as string)
  expect(rows()).toEqual([
    'Имя профиля: Не указано, станет Анна',
    'Тема: Светлая, станет Тёмная',
    'Рабочий интервал: 25 мин, станет 50 мин',
    'Короткий отдых: 5 мин, станет 10 мин',
  ])
  await decide('apply-proposal')
  expect(card().getByText('Изменено')).toBeOnTheScreen()
  expect(rows()).toHaveLength(4)
  expect(card().getByTestId('undo-proposal')).toBeOnTheScreen()
})

describe('the theme of this phone', () => {
  /** The port that the space of the account got. */
  const port = () => mockOpened.at(-1)!.theme as Parameters<typeof openThemeChange>[0]
  beforeEach(async () => {
    themeChoice.choose('light')
    setScheme.mockClear()
    await openChat()
  })
  afterEach(() => themeChoice.choose('system'))

  test('changes for the card at once and for the next start', async () => {
    expect(port()!.read()).toBe('light')
    await port()!.choose('dark')
    expect(setScheme.mock.calls).toEqual([['dark']])
    expect(port()!.read()).toBe('dark')
    themeChoice.restore()
    expect(themeChoice.chosen).toBe('dark')
  })

  test('stays as it was when it cannot be kept', async () => {
    phone.full = true
    await expect(port()!.choose('dark')).rejects.toThrow('disk is full')
    expect(port()!.read()).toBe('light')
    expect(setScheme).not.toHaveBeenCalled()
    phone.full = false
  })

  test('goes back at the next start when the app was ended before the decision was kept', async () => {
    let noted: string | null = null
    const tx = {
      async execute(sql: string, [value]: unknown[]) {
        noted = sql.includes('= NULL') ? null : (value as string)
      },
    }
    let isEnded = false
    const write = async (command: (tx: never) => Promise<unknown>) => {
      const before = noted
      const answer = await command(tx as never)
      if (themeChoice.chosen !== 'dark' || isEnded) return answer
      // The system ends the app here: nothing of the transaction is kept, and nothing goes on.
      noted = before
      isEnded = true
      return new Promise(() => {})
    }
    const done = async () => ({ isDone: true, answer: null })
    void openThemeChange(port(), write as never).write('proposal', 'dark', done)
    await settled()
    expect(isEnded).toBe(true)

    themeChoice.restore()
    expect(themeChoice.chosen).toBe('dark')
    const next = openThemeChange(port(), write as never)
    await next.recover(async () => (noted ? [{ id: 'proposal', theme: noted }] : []))
    themeChoice.restore()
    expect(themeChoice.chosen).toBe('light')
    expect(noted).toBeNull()
  })
})
