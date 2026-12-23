import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

import type { ActiveSession, PomodoroPlan, PomodoroSettings, TaskSpace } from './index.ts'
import {
  effectivePlan,
  hasBreaks,
  planInput,
  planNumberProblem,
  readPlan,
  readPlanInput,
  storedPlan,
} from './model/pomodoro.ts'
import { newDraft } from './model/task-draft.ts'
import { defaultPlan } from './model/time-session.ts'
import { databases, device, fakeFocus, sync } from './tooling/test-devices.ts'
import { accountA, testSpaces } from './tooling/test-spaces.ts'
import { detailsOf, when } from './tooling/watches.ts'

// The settings of a pomodoro (#176, #177): general, for one run, of a task and of a subtask.

const today = '2026-12-24'
const spaces = testSpaces()
const plan = (changes: Partial<PomodoroPlan> = {}): PomodoroPlan => ({ ...defaultPlan, ...changes })
const long = plan({ work: 50, shortBreak: 10, intervals: 2 })
const short = plan({ work: 10, intervals: 1 })

const settingsOf = (tasks: TaskSpace) =>
  when<PomodoroSettings>((...on) => tasks.watchPomodoroSettings(...on))
const planOfSession = async (tasks: TaskSpace) =>
  (await when<ActiveSession | null>((...on) => tasks.watchSession(...on)))?.pomodoro?.plan
/** The plan a pomodoro of the occurrence begins with. */
async function begun(tasks: TaskSpace, occurrence: string | null, more = {}) {
  await tasks.startSession({ tool: 'pomodoro', occurrence, ...more })
  const session = (await when<ActiveSession | null>((...on) => tasks.watchSession(...on)))!
  await tasks.stopSession(session.id)
  return session.pomodoro!.plan
}
const plansOf = async (tasks: TaskSpace, occurrence: string) => {
  const { pomodoroPlan, parentPlan } = (await detailsOf(tasks, occurrence))!
  return [pomodoroPlan, parentPlan]
}

test.each<{ about: string; text: string; valid: boolean }>(
  JSON.parse(
    readFileSync(
      new URL('../../../contracts/examples/pomodoro-plans.json', import.meta.url),
      'utf8',
    ),
  ),
)('Focus and the clients agree on $about', ({ text, valid }) => {
  const read = readPlan(text)
  // What Focus refuses is nothing a client writes; the settings of a later version are left out.
  expect(read !== null && storedPlan(read) === text).toBe(valid)
})

test('a plan nobody can read is none', () => {
  expect(['', '{', 'null', null, undefined, 5].map(readPlan)).toEqual(Array(6).fill(null))
})

test('a task goes by its own plan, then by the one of its parent, then by the general one', () => {
  const of = (pomodoroPlan: PomodoroPlan | null, parentPlan: PomodoroPlan | null = null) =>
    effectivePlan({ pomodoroPlan, parentPlan }, defaultPlan)
  expect(of(long)).toEqual(long)
  expect(of(null)).toEqual(defaultPlan)
  expect(of(short, long)).toEqual(short)
  expect(of(null, long)).toEqual(long)
  expect(of(null, null)).toEqual(defaultPlan)
})

test('the form takes whole numbers within their limits', () => {
  const typed = (changes: Partial<ReturnType<typeof planInput>>) =>
    readPlanInput({ ...planInput(long), ...changes }, long)
  expect(typed({})).toEqual(long)
  expect(typed({ work: ' 180 ', autoNext: true })).toEqual({ ...long, work: 180, autoNext: true })
  for (const work of ['', '0', '181', '2.5', '1e2', '-5', 'час'])
    expect([work, typed({ work })]).toEqual([work, null])
  expect(planNumberProblem('longBreakAfter', '13')).toBe('Целое число от 1 до 12')
  expect(planNumberProblem('longBreakAfter', '12')).toBeNull()
})

test('one interval hides the breaks, and they come back as they were', () => {
  const input = { ...planInput(long), intervals: '1', shortBreak: '7' }
  expect(hasBreaks(input)).toBe(false)
  const single = readPlanInput(input, long)!
  expect(single).toEqual({ ...long, intervals: 1, shortBreak: 7 })
  expect(hasBreaks(planInput({ ...single, intervals: 2 }))).toBe(true)
  // What is wrong and out of sight does not stop the user.
  expect(readPlanInput({ ...input, shortBreak: '' }, long)).toEqual({ ...long, intervals: 1 })
  expect(readPlanInput({ ...input, intervals: '2', shortBreak: '' }, long)).toBeNull()
})

test.each(['guest', accountA])('the plans of %s stay over a restart', async (owner) => {
  let tasks = spaces.open(owner)
  const task = await tasks.createTask({ title: 'Отчёт', day: today })
  await tasks.savePomodoroPlan(long)
  await tasks.setPomodoroPlan(task.taskId, short)
  // The count goes on, whatever the plan is.
  await tasks.startSession({ tool: 'pomodoro', occurrence: null })
  await tasks.close()
  tasks = spaces.open(owner)
  expect(await settingsOf(tasks)).toEqual({ plan: long, cycle: 0 })
  expect(await planOfSession(tasks)).toEqual(long)
  expect(await plansOf(tasks, task.id)).toEqual([short, null])
  await expect(tasks.savePomodoroPlan(plan({ work: 0 }))).rejects.toThrow('пределов')
  await expect(tasks.setPomodoroPlan(task.taskId, plan({ work: 181 }))).rejects.toThrow('пределов')
  expect((await settingsOf(tasks)).plan).toEqual(long)
})

test('a run has settings of its own, which only «Запомнить» gives to the task', async () => {
  const tasks = spaces.open('guest')
  const task = await tasks.createTask({ title: 'Отчёт', day: today })
  expect(await begun(tasks, task.id)).toEqual(defaultPlan)
  expect(await begun(tasks, task.id, { plan: long })).toEqual(long)
  expect(await plansOf(tasks, task.id)).toEqual([null, null])
  expect(await begun(tasks, null, { plan: short })).toEqual(short)
  expect((await settingsOf(tasks)).plan).toEqual(defaultPlan)

  // Both or neither: the session that does not start remembers nothing.
  const database = spaces.databaseOf(tasks)
  await database.execute(
    `CREATE TRIGGER full BEFORE INSERT ON ps_data_local__time_session
     BEGIN SELECT RAISE(ABORT, 'disk is full'); END`,
  )
  const remembered = { tool: 'pomodoro', occurrence: task.id, plan: long, remember: true } as const
  await expect(tasks.startSession(remembered)).rejects.toThrow('disk is full')
  expect(await plansOf(tasks, task.id)).toEqual([null, null])
  await database.execute('DROP TRIGGER full')
  await tasks.startSession(remembered)
  expect(await planOfSession(tasks)).toEqual(long)
  expect(await plansOf(tasks, task.id)).toEqual([long, null])
})

test('a change of the settings is for the next pomodoro, not for the one that goes on', async () => {
  const tasks = spaces.open('guest')
  const task = await tasks.createTask({ title: 'Отчёт', day: today })
  const child = await tasks.addChild(task.taskId, { title: 'Черновик' })
  await tasks.setPomodoroPlan(task.taskId, long)
  await tasks.startSession({ tool: 'pomodoro', occurrence: child.id })
  expect(await planOfSession(tasks)).toEqual(long)
  await tasks.setPomodoroPlan(task.taskId, short)
  await tasks.savePomodoroPlan(plan({ work: 45 }))
  expect(await planOfSession(tasks)).toEqual(long)
  const { id } = (await when<ActiveSession | null>((...on) => tasks.watchSession(...on)))!
  await tasks.stopSession(id)
  expect(await begun(tasks, child.id)).toEqual(short)
  expect(await plansOf(tasks, child.id)).toEqual([null, short])

  // Its own, and back to the parent, whose way back leads to the general one.
  await tasks.setPomodoroPlan(child.taskId, plan({ work: 5 }))
  expect((await begun(tasks, child.id)).work).toBe(5)
  await tasks.setPomodoroPlan(child.taskId, null)
  expect(await begun(tasks, child.id)).toEqual(short)
  await tasks.setPomodoroPlan(task.taskId, null)
  expect((await begun(tasks, child.id)).work).toBe(45)
  // Neither its note nor anything else of the child changed.
  expect(await detailsOf(tasks, child.id)).toMatchObject({ title: 'Черновик', note: null })
})

test('a subtask of a day of a series has the plan of the series', async () => {
  const tasks = spaces.open('guest')
  await tasks.saveDraft({
    ...newDraft('today', today),
    title: 'Прогулка',
    repeat: { kind: 'daily' },
    pomodoroPlan: long,
    children: [
      { id: randomUUID(), title: 'Разминка', note: null, labels: [] },
      { id: randomUUID(), title: 'Бег', note: null, labels: [], pomodoroPlan: short },
    ],
  })
  const series = await tasks.createTaskFromDraft()
  const [first, second] = (await detailsOf(tasks, series.id))!.children
  expect(await plansOf(tasks, series.id)).toEqual([long, null])
  expect(await plansOf(tasks, first!.id)).toEqual([null, long])
  expect(await plansOf(tasks, second!.id)).toEqual([short, long])
  expect(await begun(tasks, first!.id)).toEqual(long)
  expect(await begun(tasks, second!.id)).toEqual(short)
})

test('the draft keeps the plans of the task and its subtasks, and creates all or nothing', async () => {
  let tasks = spaces.open('guest')
  const draft = {
    ...newDraft('today', today),
    title: 'Отчёт',
    pomodoroPlan: long,
    children: [
      { id: randomUUID(), title: 'Черновик', note: null, labels: [], pomodoroPlan: short },
    ],
  }
  await tasks.saveDraft(draft)
  await tasks.close()
  tasks = spaces.open('guest')
  expect(await tasks.readDraft()).toEqual(draft)
  await tasks.saveDraft({
    ...draft,
    children: [{ ...draft.children[0]!, pomodoroPlan: plan({ work: 0 }) }],
  })
  await expect(tasks.createTaskFromDraft()).rejects.toThrow('пределов')
  expect(await tasks.readDraft()).not.toBeNull()
  await tasks.saveDraft(draft)
  const task = await tasks.createTaskFromDraft()
  expect(await plansOf(tasks, task.id)).toEqual([long, null])
  expect(await plansOf(tasks, task.children![0]!.id)).toEqual([short, long])
})

test('«Запомнить» over a change of another device is a conflict, and the pomodoro starts', async () => {
  const focus = fakeFocus()
  const mac = device('mac', focus)
  const phone = device('phone', focus)
  const task = await mac.createTask({ title: 'Отчёт', day: today })
  await sync(mac, focus)
  await sync(phone, focus)
  // The settings are open on the phone while the ones of the Mac come.
  const basedOn = (await detailsOf(phone, task.id))!.revisions.pomodoroPlan
  await mac.setPomodoroPlan(task.taskId, long)
  await sync(mac, focus)
  await sync(phone, focus)
  await phone.startSession({
    tool: 'pomodoro',
    occurrence: task.id,
    plan: short,
    remember: true,
    basedOn,
  })
  expect(await planOfSession(phone)).toEqual(short)
  await sync(phone, focus)
  await sync(mac, focus)
  const kept = (await detailsOf(phone, task.id))!
  expect(kept.pomodoroPlan).toEqual(short)
  expect(kept.deliveries.pomodoro_plan).toMatchObject({ state: 'conflict' })
  expect(await planOfSession(phone)).toEqual(short)
  expect(await plansOf(mac, task.id)).toEqual([long, null])
})

test('the plan of a task goes to another device, and two at once are a conflict of it alone', async () => {
  const focus = fakeFocus()
  const mac = device('mac', focus)
  const phone = device('phone', focus)
  const task = await mac.createTask({ title: 'Отчёт', day: today })
  await mac.setPomodoroPlan(task.taskId, long)
  await sync(mac, focus)
  await sync(phone, focus)
  expect(await plansOf(phone, task.id)).toEqual([long, null])

  await phone.setPomodoroPlan(task.taskId, short)
  await mac.setPomodoroPlan(task.taskId, plan({ work: 45 }))
  await mac.renameTask(task.taskId, 'Отчёт за год')
  await sync(phone, focus)
  await sync(mac, focus)
  const kept = (await detailsOf(mac, task.id))!
  expect(kept.pomodoroPlan?.work).toBe(45)
  expect(kept.deliveries).toMatchObject({
    pomodoro_plan: { state: 'conflict', group: 'pomodoro_plan' },
    title: { state: 'confirmed' },
  })
  // The next pomodoro here goes by what the user sees here.
  expect((await begun(mac, task.id)).work).toBe(45)
  expect(databases.get(mac)).toBeDefined()
  await sync(phone, focus)
  expect(await plansOf(phone, task.id)).toEqual([short, null])
})
