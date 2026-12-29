import { afterEach, describe, expect, test, vi } from 'vitest'

import type {
  ActiveSession,
  AskedChange,
  PomodoroSettings,
  Profile,
  ProposalAnswer,
  ProposalResult,
  ProposedTimer,
  SettingsValues,
  TaskSpace,
  Theme,
  TimerAction,
  TimeResult,
} from '@steady/task-sync'
import {
  canUndoTimer,
  proposalId,
  proposalStatus,
  settingsRows,
  timerProblem,
} from '@steady/task-sync/proposal'
import { defaultPlan, sessionBusyProblem } from '@steady/task-sync/time-session'
import type * as DerivedId from './model/derived-id.ts'
import { accountA, testSpaces } from './tooling/test-spaces.ts'
import { addSeries, when } from './tooling/watches.ts'

// The Proposals of the time tools and of the settings: a decision and its change are one transaction.

// After a restart nothing tells the places of the ids this process has made, as in `time-tools.test.ts`.
const madeIds = vi.hoisted(() => new Set<string>())
vi.mock('./model/derived-id.ts', async (original) => {
  const real = await original<typeof DerivedId>()
  const made = (id: string) => (madeIds.add(id), id)
  return {
    ...real,
    occurrenceId: (...of: Parameters<typeof real.occurrenceId>) => made(real.occurrenceId(...of)),
    childOccurrenceId: (...of: Parameters<typeof real.childOccurrenceId>) =>
      made(real.childOccurrenceId(...of)),
    occurrencePlace: (id: string) => (madeIds.has(id) ? real.occurrencePlace(id) : null),
    childPlace: (id: string) => (madeIds.has(id) ? real.childPlace(id) : null),
  }
})

const today = '2026-12-24'
const minute = 60_000
const message = '7d3f0c52-9d43-4c0e-8a55-0f6f1a2b3c4d'
const [first, second] = [proposalId(message, 'call-1'), proposalId(message, 'call-2')]
const { open: openSpace, closeAll, databaseOf } = testSpaces()

let moment = 0
const pass = (minutes: number) => (moment += minutes * minute)
/** The theme of the device outlives the space, and may not be kept. */
let theme: Theme = 'light'
let isDiskFull = false
afterEach(() => {
  ;[moment, theme, isDiskFull] = [0, 'light', false]
})
const open = () =>
  openSpace(accountA, {
    now: () => new Date(Date.parse(`${today}T09:00:00.000Z`) + moment),
    monotonic: () => moment,
    theme: {
      read: () => theme,
      async choose(next) {
        if (isDiskFull) throw new Error('disk')
        theme = next
      },
    },
  })
async function restart() {
  await closeAll()
  madeIds.clear()
  return open()
}

const sessionOf = (tasks: TaskSpace) =>
  when<ActiveSession | null>((...on) => tasks.watchSession(...on))
const resultsOf = (tasks: TaskSpace) =>
  when<TimeResult[]>((...on) => tasks.watchTimeResults({}, ...on))
const planOf = async (tasks: TaskSpace) =>
  (await when<PomodoroSettings>((...on) => tasks.watchPomodoroSettings(...on))).plan
const nameOf = async (tasks: TaskSpace) =>
  (await when<Profile>((...on) => tasks.watchProfile(...on))).name

const timer = (
  action: TimerAction,
  more: { tool?: 'pomodoro' | 'stopwatch'; task?: string } = {},
) => ({ kind: 'timer', action, tool: null, task: null, ...more }) as const
/** What the card of a call shows; throws what the model is told if there is no card. */
async function show(tasks: TaskSpace, proposal: string, change: AskedChange) {
  const problems = await tasks.checkChange(proposal, change)
  if (problems.length > 0) throw new Error(problems.join('\n'))
  return tasks.showChange(proposal, change, await tasks.readProposal(proposal, null))
}
const apply = (tasks: TaskSpace, proposal: string, kind: 'timer' | 'settings' = 'timer') =>
  tasks.applyProposal(proposal, { kind })
const resultOf = (answer: ProposalAnswer) => ('state' in answer ? answer.state.result : answer)

describe('a time tool', () => {
  test('starts for the task the model has named, with the plan the card shows', async () => {
    const tasks = open()
    const project = await tasks.createProject({ name: 'Студия' })
    const { taskId } = await tasks.createTask({ title: 'Макет', day: today, project: project.id })
    const own = { ...defaultPlan, work: 50 }
    await tasks.setPomodoroPlan(taskId, own)
    const asked = timer('start', { tool: 'pomodoro', task: taskId })
    expect(await show(tasks, first, asked)).toMatchObject({
      ...{ title: 'Макет', project: project.id, plan: own, session: null, task: taskId },
    })
    expect(await sessionOf(tasks)).toBeNull()
    // Changed since the card came: it starts as it says.
    await tasks.setPomodoroPlan(taskId, null)
    expect(resultOf(await apply(tasks, first))).toEqual({
      status: 'applied',
      timer: {
        ...{ action: 'start', tool: 'pomodoro', task: taskId },
        ...{ title: 'Макет', project: project.id },
        plan: {
          ...{ work: 50, short_break: 5, long_break: 15, intervals: 4, long_break_after: 4 },
          ...{ auto_break: false, auto_next: false },
        },
      },
    })
    expect(await sessionOf(tasks)).toMatchObject({
      ...{ tool: 'pomodoro', title: 'Макет', running: true, pomodoro: { plan: own } },
    })
  })

  test('is a pomodoro unless the model names another one', async () => {
    const tasks = open()
    expect(await show(tasks, first, timer('start'))).toMatchObject({
      ...{ tool: 'pomodoro', title: null, plan: defaultPlan },
    })
  })

  test('starts without a task', async () => {
    const tasks = open()
    const shown = await show(tasks, first, timer('start', { tool: 'stopwatch' }))
    expect(shown).toMatchObject({ title: null, project: null, owner: null, plan: null })
    await apply(tasks, first)
    expect(await sessionOf(tasks)).toMatchObject({ tool: 'stopwatch', owner: null, running: true })
  })

  test('starts for the day of a series and for a subtask, also after a restart', async () => {
    const tasks = open()
    const gym = await addSeries(tasks, 'Зал', { day: today, repeat: { kind: 'daily' } })
    const child = await tasks.addChild(gym.taskId, { title: 'Разминка' })
    const tomorrow = { tool: 'stopwatch', task: gym.taskId + '@2026-12-25' } as const
    await show(tasks, first, timer('start', tomorrow))
    const shown = await show(tasks, second, timer('start', { ...tomorrow, task: child.taskId }))
    expect(shown).toMatchObject({ title: 'Зал › Разминка' })
    const again = await restart()
    await apply(again, first)
    const session = await sessionOf(again)
    expect(session).toMatchObject({ title: 'Зал', owner: { task: gym.taskId } })
    expect(session!.owner!.occurrence).not.toBe(gym.id)
    await again.stopSession(session!.id)
    await apply(again, second)
    expect(await sessionOf(again)).toMatchObject({ title: 'Разминка', parent: { title: 'Зал' } })
  })

  test('does not begin a second session, by another press or by another card', async () => {
    const tasks = open()
    await show(tasks, first, timer('start', { tool: 'stopwatch' }))
    await show(tasks, second, timer('start', { tool: 'pomodoro' }))
    const [one, two] = await Promise.all([apply(tasks, first), apply(tasks, first)])
    expect(two).toEqual(one)
    const session = await sessionOf(tasks)
    expect(await apply(tasks, second)).toEqual({ problem: sessionBusyProblem })
    expect(proposalStatus(await tasks.readProposal(second, null))).toBe('pending')
    const again = await restart()
    expect(await apply(again, first)).toEqual(one)
    expect((await sessionOf(again))!.id).toBe(session!.id)
    // Over, it is not in the way, and the first card still begins nothing.
    await again.stopSession(session!.id)
    expect(await apply(again, first)).toEqual(one)
    expect(await sessionOf(again)).toBeNull()
    await apply(again, second)
    expect(await sessionOf(again)).toMatchObject({ tool: 'pomodoro' })
  })

  test('pauses, goes on and stops, and the time is kept as by its buttons', async () => {
    const tasks = open()
    const { id, taskId } = await tasks.createTask({ title: 'Макет', day: today })
    await tasks.startSession({ tool: 'stopwatch', occurrence: id })
    const session = (await sessionOf(tasks))!.id
    pass(10)
    expect(await show(tasks, first, timer('pause'))).toMatchObject({
      ...{ session, tool: 'stopwatch', title: 'Макет', task: taskId, plan: null },
    })
    await apply(tasks, first)
    expect(await sessionOf(tasks)).toMatchObject({ running: false, activeMs: 10 * minute })
    pass(5)
    await show(tasks, second, timer('resume'))
    await apply(tasks, second)
    pass(3)
    const third = proposalId(message, 'call-3')
    await show(tasks, third, timer('stop'))
    expect(resultOf(await apply(tasks, third))).toMatchObject({ timer: { action: 'stop' } })
    expect(await sessionOf(tasks)).toBeNull()
    expect(await resultsOf(tasks)).toMatchObject([
      { title: 'Макет', activeSeconds: 13 * 60, endReason: 'stopped' },
    ])
    for (const proposal of [first, second]) {
      const answer = await tasks.undoProposal(proposal, null)
      expect(answer).toEqual({ problem: 'Эта сессия уже закончилась.' })
    }
    expect(await tasks.undoProposal(third, null)).toEqual({
      problem: 'Запуск и остановку отменить нельзя.',
    })
  })

  test('acts on the session its card was shown for, not on the next one', async () => {
    const tasks = open()
    await tasks.startSession({ tool: 'stopwatch', occurrence: null })
    const before = (await sessionOf(tasks))!
    await show(tasks, first, timer('stop'))
    const again = await restart()
    pass(1)
    await again.stopSession(before.id)
    await again.startSession({ tool: 'pomodoro', occurrence: null })
    const next = await sessionOf(again)
    // Opened anew, the card is still of the first one.
    const shown = (await show(again, first, timer('stop'))) as ProposedTimer
    expect(shown).toMatchObject({ session: before.id, tool: 'stopwatch' })
    expect(timerProblem(shown, next)).toBe('Эта сессия уже закончилась')
    expect(await apply(again, first)).toEqual({ problem: 'Эта сессия уже закончилась' })
    expect(await sessionOf(again)).toEqual(next)
  })

  test('a pause and a resume are taken back while the session is as they left it', async () => {
    const tasks = open()
    await tasks.startSession({ tool: 'stopwatch', occurrence: null })
    const shown = (await show(tasks, first, timer('pause'))) as ProposedTimer
    await apply(tasks, first)
    expect(canUndoTimer(shown, await sessionOf(tasks))).toBe(true)
    const undone = await tasks.undoProposal(first, null)
    expect(resultOf(undone)).toBeNull()
    expect(await sessionOf(tasks)).toMatchObject({ running: true })
    expect(await tasks.undoProposal(first, null)).toEqual(undone)
    expect(await sessionOf(tasks)).toMatchObject({ running: true })
    await apply(tasks, first)
    // The user has gone on with it.
    await tasks.resumeSession(shown.session!)
    expect(canUndoTimer(shown, await sessionOf(tasks))).toBe(false)
    expect(await tasks.undoProposal(first, null)).toEqual({ problem: 'Сессия уже идёт.' })
    expect(proposalStatus(await tasks.readProposal(first, null))).toBe('applied')
  })

  test('a stage that waits has its own button', async () => {
    const tasks = open()
    await tasks.startSession({ tool: 'pomodoro', occurrence: null })
    const shown = (await show(tasks, first, timer('pause'))) as ProposedTimer
    pass(26)
    await tasks.checkpointSession()
    expect(timerProblem(shown, await sessionOf(tasks))).toBe('Сессия ждёт кнопку «Начать отдых»')
    expect(await apply(tasks, first)).toEqual({ problem: 'Сессия ждёт кнопку «Начать отдых»' })
    expect(await tasks.checkChange(second, timer('resume'))).toEqual([
      'Сессия ждёт кнопку «Начать отдых».',
    ])
  })

  test('has no card when there is nothing to do, and the model is told why', async () => {
    const tasks = open()
    const check = (change: AskedChange) => tasks.checkChange(first, change)
    for (const action of ['pause', 'resume', 'stop'] as const)
      expect(await check(timer(action))).toEqual(['Сейчас ничего не запущено.'])
    const done = await tasks.createTask({ title: 'Письмо', day: today })
    await tasks.setCompleted(done.id, true)
    const start = (task: string) => check(timer('start', { tool: 'stopwatch', task }))
    expect(await start(done.taskId)).toEqual(['task: Задача уже выполнена или пропущена.'])
    expect(await start(message)).toEqual([expect.stringMatching(/^task: Задачи .* нет/)])
    expect(await start('Письмо')).toEqual([expect.stringMatching(/^task: Задачи Письмо нет/)])
    await tasks.startSession({ tool: 'stopwatch', occurrence: null })
    expect(await check(timer('resume'))).toEqual(['Сессия уже идёт.'])
  })

  test('starts only for a day the series has', async () => {
    const tasks = open()
    const gym = await addSeries(tasks, 'Зал', { day: today, repeat: { kind: 'days', days: [4] } })
    const check = (at: string) =>
      tasks.checkChange(first, timer('start', { tool: 'stopwatch', task: gym.taskId + at }))
    for (const none of ['@2026-12-25', '@2020-01-02', '@week-2026-12-21'])
      expect(await check(none)).toEqual([expect.stringMatching(/^task: Задачи .* нет/)])
    expect(await check('@2026-12-31')).toEqual([])
  })

  test('tells the model how its task is called now', async () => {
    const tasks = open()
    const { taskId } = await tasks.createTask({ title: 'Старое', day: today })
    await show(tasks, first, timer('start', { tool: 'stopwatch', task: taskId }))
    await tasks.renameTask(taskId, 'Новое')
    expect(resultOf(await apply(tasks, first))).toMatchObject({ timer: { title: 'Новое' } })
    await show(tasks, second, timer('stop'))
    await tasks.renameTask(taskId, 'Ещё новее')
    expect(resultOf(await apply(tasks, second))).toMatchObject({ timer: { title: 'Ещё новее' } })
  })

  test('that another device has used is only shown, also where its card waited', async () => {
    const tasks = open()
    await tasks.startSession({ tool: 'stopwatch', occurrence: null })
    await show(tasks, first, timer('pause'))
    const { id } = (await sessionOf(tasks))!
    await tasks.pauseSession(id)
    const applied = { action: 'pause', tool: 'stopwatch', task: null, title: null, project: null }
    const heard = { status: 'applied', timer: { ...applied, plan: null } } as ProposalResult
    const state = await tasks.readProposal(first, heard)
    const shown = (await tasks.showChange(first, timer('pause'), state)) as ProposedTimer
    expect(shown.session).toBeNull()
    expect(canUndoTimer(shown, await sessionOf(tasks))).toBe(false)
    expect(await tasks.undoProposal(first, heard)).toHaveProperty('problem')
    expect(await sessionOf(tasks)).toMatchObject({ running: false })
  })

  test('that another device has used is only shown', async () => {
    const tasks = open()
    await tasks.startSession({ tool: 'stopwatch', occurrence: null })
    const heard: ProposalResult = {
      status: 'applied',
      timer: {
        ...{ action: 'pause', tool: 'pomodoro', task: null, title: null, project: null },
        plan: null,
      },
    }
    const state = await tasks.readProposal(first, heard)
    const shown = (await tasks.showChange(first, timer('pause'), state)) as ProposedTimer
    expect(shown).toMatchObject({ tool: 'pomodoro', session: null })
    expect(canUndoTimer(shown, await sessionOf(tasks))).toBe(false)
    expect(await tasks.undoProposal(first, heard)).toHaveProperty('problem')
    expect(await sessionOf(tasks)).toMatchObject({ running: true })
    const declined: ProposalResult = { status: 'cancelled', closed_by_message: false }
    const nothing = await tasks.readProposal(first, declined)
    expect(await tasks.showChange(first, timer('pause'), nothing)).toBeNull()
  })

  test('that cannot be kept changes nothing but stops the session, as its button does', async () => {
    const tasks = open()
    await tasks.startSession({ tool: 'stopwatch', occurrence: null })
    await show(tasks, first, timer('stop'))
    pass(2)
    const broken = vi
      .spyOn(databaseOf(tasks), 'writeTransaction')
      .mockRejectedValue(new Error('disk'))
    await expect(apply(tasks, first)).rejects.toThrow('disk')
    broken.mockRestore()
    expect(await sessionOf(tasks)).toMatchObject({ unsaved: true, activeMs: 2 * minute })
    expect(proposalStatus(await tasks.readProposal(first, null))).toBe('pending')
    await apply(tasks, first)
    expect(await sessionOf(tasks)).toBeNull()
    expect(await resultsOf(tasks)).toMatchObject([{ activeSeconds: 120 }])
  })
})

describe('the settings', () => {
  const settings = (values: SettingsValues) => ({ kind: 'settings', values }) as const
  const asked = settings({ profile_name: ' Анна ', theme: 'dark', work: 50, short_break: 10 })
  const now = async (tasks: TaskSpace) => {
    const { work, shortBreak } = await planOf(tasks)
    return [await nameOf(tasks), theme, work, shortBreak]
  }

  test('change together, and «Отменить» puts back what was', async () => {
    const tasks = open()
    await tasks.savePomodoroPlan({ ...defaultPlan, intervals: 2 })
    const shown = await show(tasks, first, asked)
    if (shown?.kind !== 'settings') throw new Error('no settings')
    expect(settingsRows(shown)).toEqual([
      { label: 'Имя профиля', before: 'Не указано', after: 'Анна' },
      { label: 'Тема', before: 'Светлая', after: 'Тёмная' },
      { label: 'Рабочий интервал', before: '25 мин', after: '50 мин' },
      { label: 'Короткий отдых', before: '5 мин', after: '10 мин' },
    ])
    expect(await now(tasks)).toEqual([null, 'light', 25, 5])
    const [one, two] = await Promise.all([
      apply(tasks, first, 'settings'),
      apply(tasks, first, 'settings'),
    ])
    expect(two).toEqual(one)
    expect(resultOf(one)).toEqual({
      ...{ status: 'applied' },
      settings: { profile_name: 'Анна', theme: 'dark', work: 50, short_break: 10 },
    })
    expect(await now(tasks)).toEqual(['Анна', 'dark', 50, 10])
    expect((await planOf(tasks)).intervals).toBe(2)
    // After a restart it still knows what was.
    const again = await restart()
    expect(await show(again, first, asked)).toEqual(shown)
    expect(resultOf(await again.undoProposal(first, null))).toBeNull()
    expect(await now(again)).toEqual([null, 'light', 25, 5])
    expect((await planOf(again)).intervals).toBe(2)
    expect(await apply(again, first, 'settings')).toMatchObject({ state: { version: 3 } })
    expect(await now(again)).toEqual(['Анна', 'dark', 50, 10])
  })

  test('that have changed since are read anew before they are applied', async () => {
    const tasks = open()
    await show(tasks, first, asked)
    await tasks.savePomodoroPlan({ ...defaultPlan, work: 30 })
    expect(await apply(tasks, first, 'settings')).toEqual({ stale: 'Настройки уже изменились' })
    expect(await now(tasks)).toEqual([null, 'light', 30, 5])
    expect(await show(tasks, first, asked)).toMatchObject({ before: { work: 30 } })
    await apply(tasks, first, 'settings')
    expect(await now(tasks)).toEqual(['Анна', 'dark', 50, 10])
    // «Отменить» does not write over what was chosen since, and goes back as a whole.
    await tasks.setProfileName('Аня')
    expect(await tasks.undoProposal(first, null)).toEqual({
      problem: 'Эти настройки уже изменили. Отменить нельзя.',
    })
    expect(await now(tasks)).toEqual(['Аня', 'dark', 50, 10])
  })

  test('read late do not take what was before with them', async () => {
    const tasks = open()
    await show(tasks, first, asked)
    const waiting = await tasks.readProposal(first, null)
    await apply(tasks, first, 'settings')
    expect(await tasks.showChange(first, asked, waiting)).toMatchObject({ before: { work: 25 } })
    await tasks.undoProposal(first, null)
    expect(await now(tasks)).toEqual([null, 'light', 25, 5])
  })

  test('stay as they were when the theme cannot be kept', async () => {
    const tasks = open()
    await show(tasks, first, asked)
    isDiskFull = true
    await expect(apply(tasks, first, 'settings')).rejects.toThrow('disk')
    expect(await now(tasks)).toEqual([null, 'light', 25, 5])
    isDiskFull = false
    await apply(tasks, first, 'settings')
    expect(await now(tasks)).toEqual(['Анна', 'dark', 50, 10])
    isDiskFull = true
    await expect(tasks.undoProposal(first, null)).rejects.toThrow('disk')
    expect(await now(tasks)).toEqual(['Анна', 'dark', 50, 10])
    expect(proposalStatus(await tasks.readProposal(first, null))).toBe('applied')
  })

  test('go back to what they were after a crash between the theme and the decision', async () => {
    const tasks = open()
    await show(tasks, first, asked)
    // The theme is written, and Steady is gone before the transaction ends.
    const database = databaseOf(tasks)
    const write = database.writeTransaction.bind(database)
    vi.spyOn(database, 'writeTransaction').mockImplementation(async (command) => {
      await write(async (tx) => {
        const answer = await command(tx)
        if (theme === 'light') return answer
        // Nothing is written after that, not even to take it back.
        isDiskFull = true
        throw new Error('crash')
      })
      return undefined as never
    })
    await expect(apply(tasks, first, 'settings')).rejects.toThrow('crash')
    expect(theme).toBe('dark')
    vi.restoreAllMocks()
    isDiskFull = false
    const again = await restart()
    expect(await now(again)).toEqual([null, 'light', 25, 5])
    expect(proposalStatus(await again.readProposal(first, null))).toBe('pending')
    // Once only: the theme the user chooses then stays.
    theme = 'dark'
    expect((await now(await restart()))[1]).toBe('dark')
  })

  test('out of their bounds or as they are already are not proposed', async () => {
    const tasks = open()
    const check = (values: SettingsValues) => tasks.checkChange(first, settings(values))
    const wrong = { work: 181, intervals: 0, long_break: 2.5, long_break_after: 13 }
    expect(await check(wrong)).toEqual([
      'work: Целое число от 1 до 180',
      'long_break: Целое число от 1 до 120',
      'intervals: Целое число от 1 до 99',
      'long_break_after: Целое число от 1 до 12',
    ])
    expect(await check({ profile_name: 'Я'.repeat(49) })).toEqual([
      'profile_name: Сократите имя до 48 символов. Сейчас 49.',
    ])
    expect(await check({})).toEqual(['Назови хотя бы одну настройку.'])
    expect(await check({ theme: 'light', work: 25 })).toEqual(['Настройки уже такие.'])
  })

  test('of another device are shown without what they were', async () => {
    const tasks = open()
    const heard: ProposalResult = { status: 'applied', settings: { theme: 'dark' } }
    const state = await tasks.readProposal(first, heard)
    const shown = await tasks.showChange(first, settings({ theme: 'dark' }), state)
    expect(shown).toEqual({ kind: 'settings', values: { theme: 'dark' }, before: null })
    expect(await tasks.undoProposal(first, heard)).toHaveProperty('problem')
    expect(theme).toBe('light')
  })
})
