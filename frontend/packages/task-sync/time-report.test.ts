import { randomUUID } from 'node:crypto'
import { expect, test } from 'vitest'

import type {
  FinishedSession,
  ReportRequest,
  ReportSession,
  TaskSpace,
  TimeReport,
  TimeResult,
} from './index.ts'
import { addDays } from './model/calendar-day.ts'
import { focusDay } from './model/focus-day.ts'
import {
  byToolLabel,
  durationLabel,
  emptyReport,
  markLabel,
  reportDays,
  reportDaysTitle,
  reportRangeLabel,
  sessionLabel,
  sessionRestLabel,
  shiftReport,
  timeReport,
  projectWeek,
  projectWeekLabel,
  reportProjectLabel,
  workingReport,
  type ReportSource,
  type ReportTask,
} from './model/time-report.ts'
import { activeSecondsOf } from './model/time-results.ts'
import { insertRow } from './service/task-space.ts'
import { insertResult } from './service/time-results.ts'
import { device, fakeFocus, sync } from './tooling/test-devices.ts'
import { testSpaces } from './tooling/test-spaces.ts'
import { addSeries, when } from './tooling/watches.ts'

const almaty = 'Asia/Almaty'
const newYork = 'America/New_York'
type Part = [kind: 'work' | 'break', from: string, minutes: number]

/** A result of parts that begin at UTC moments. */
function result(parts: Part[], changes: Partial<TimeResult> = {}): TimeResult {
  const segments = parts.map(([kind, from, minutes]) => ({
    kind,
    startedAt: new Date(from).toISOString(),
    endedAt: new Date(Date.parse(from) + minutes * 60_000).toISOString(),
  }))
  const id = randomUUID()
  return {
    ...{ id, session: id, tool: 'stopwatch', owner: null, title: null, timeZone: almaty },
    ...{ fullPomodoros: 0, endReason: 'stopped', plan: null, refused: null },
    delivery: { state: 'local' },
    startedAt: segments[0]!.startedAt,
    endedAt: segments.at(-1)!.endedAt,
    segments,
    activeSeconds: activeSecondsOf(segments),
    ...changes,
  }
}

const projects = new Map([
  ['studio', { name: 'Студия', color: 'studio', archived: false }],
  ['home', { name: 'Дом', color: null, archived: true }],
] as const)
const task = (title: string, more: Partial<ReportTask> = {}): ReportTask => ({
  ...{ title, parent: null, project: null, labels: [] },
  ...more,
})

const source = (results: TimeResult[], more: Partial<ReportSource> = {}): ReportSource => ({
  results,
  marks: [],
  tasks: new Map(),
  projects,
  labels: new Set(['study', 'morning', 'home']),
  hasHistory: results.length > 0,
  timeZone: almaty,
  ...more,
})
const reportOf = (
  results: TimeResult[],
  request: Partial<ReportRequest> = {},
  more?: Partial<ReportSource>,
) =>
  timeReport({ period: 'week', day: '2026-12-24', tool: null, ...request }, source(results, more))
const of = (task: string) => ({ owner: { task, occurrence: null } })
const sessions = ({ timeline }: TimeReport) =>
  timeline.filter((entry): entry is ReportSession => entry.kind === 'session')

/** 23:50–00:10 in Almaty. */
const overMidnight = () => result([['work', '2026-12-24T18:50:00Z', 20]])

test('the work over midnight is of both days and once in the week', () => {
  const all = [overMidnight()]
  const day = (day: string) => reportOf(all, { period: 'day', day })
  expect(day('2026-12-24').seconds).toBe(600)
  expect(day('2026-12-25').seconds).toBe(600)
  expect(day('2026-12-26')).toMatchObject({ seconds: 0, timeline: [] })
  expect(reportOf(all).seconds).toBe(1200)
  // Its part in the day, with the whole beside it.
  const [entry] = sessions(day('2026-12-25'))
  expect(entry).toMatchObject({ seconds: 600, activeSeconds: 1200 })
  expect(sessionRestLabel(entry!)).toBe('всего 20 мин')
  expect(sessionLabel(entry!, '2026-12-25')).toBe('24 дек. · 23:50 — 25 дек., 00:10 · Секундомер')
})

test('two runs of a task make one row, and the pauses and breaks are apart', () => {
  const first = result(
    [
      ['work', '2026-12-24T05:00:00Z', 6],
      ['break', '2026-12-24T05:06:00Z', 5],
      ['work', '2026-12-24T05:13:00Z', 4],
    ],
    { ...of('a'), tool: 'pomodoro', fullPomodoros: 1 },
  )
  const second = result([['work', '2026-12-24T06:00:00Z', 15]], of('a'))
  const report = reportOf([second, first], {}, { tasks: new Map([['a', task('Макет')]]) })
  expect(report).toMatchObject({ seconds: 1500, fullPomodoros: 1 })
  expect(report.groups.tasks).toEqual([
    {
      ...{ key: 'task a', title: 'Макет', project: null, seconds: 1500, share: 1, children: [] },
      byTool: [
        { tool: 'pomodoro', seconds: 600 },
        { tool: 'stopwatch', seconds: 900 },
      ],
    },
  ])
  expect(byToolLabel(report.groups.tasks[0]!.byTool)).toBe('Помодоро 10 мин · Секундомер 15 мин')
  const [entry] = sessions(report)
  expect(entry).toMatchObject({ breakSeconds: 300, pauseSeconds: 120, activeSeconds: 600 })
  expect(sessionRestLabel(entry!)).toBe('Отдых 5 мин · пауза 2 мин')
  expect(sessionLabel(entry!, '2026-12-24')).toBe('24 дек. · 10:00 — 10:17 · Помодоро')
})

test('a run without a task, one of a task gone and the earlier timer are in the total', () => {
  const tasks = new Map([['b', task('Черновик', { parent: { task: 'a', title: 'Макет' } })]])
  const report = reportOf(
    [
      result([['work', '2026-12-24T05:00:00Z', 10]]),
      result([['work', '2026-12-24T06:00:00Z', 20]], { ...of('gone'), title: 'Старое имя' }),
      result([['work', '2026-12-24T07:00:00Z', 30]], { ...of('gone'), title: 'Последнее имя' }),
      result([['work', '2026-12-24T08:00:00Z', 40]], { ...of('b'), title: 'Был', tool: 'timer' }),
    ],
    {},
    { tasks },
  )
  expect(report.seconds).toBe(6000)
  expect(rowsOf(report, 'tasks')).toEqual([
    ['Последнее имя', 50],
    ['Макет', 40, ['Черновик', 40]],
    ['Без задачи', 10],
  ])
  expect(byToolLabel(report.groups.tasks[1]!.byTool)).toBe('Таймер 40 мин')
  // A task undone on another device leaves its result with the title alone.
  const undone = result([['work', '2026-12-24T09:00:00Z', 5]], { title: 'Отменённое дело' })
  const withUndone = reportOf([result([['work', '2026-12-24T05:00:00Z', 10]]), undone])
  expect(rowsOf(withUndone, 'tasks')).toEqual([
    ['Без задачи', 10],
    ['Отменённое дело', 5],
  ])
  expect(report.groups.tasks.reduce((sum, { share }) => sum + share, 0)).toBeCloseTo(1)
})

test('a mark has its moment and no time, and shows only without a tool chosen', () => {
  const mark = {
    ...{ id: 'mark', title: 'Письмо', parent: null, completedAt: '2026-12-24T05:30:00Z' },
    ...{ timeZone: null, project: null, labels: [] },
  }
  const work = [
    result([['work', '2026-12-24T05:00:00Z', 10]]),
    result([['work', '2026-12-24T06:00:00Z', 10]]),
  ]
  const report = reportOf(work, {}, { marks: [mark] })
  expect(report.seconds).toBe(1200)
  expect(report.timeline.map(({ kind }) => kind)).toEqual(['session', 'mark', 'session'])
  const shown = report.timeline[1]!
  expect(shown.kind === 'mark' && markLabel(shown, '2026-12-24')).toBe(
    '24 дек. · 10:30 · выполнено',
  )
  expect(reportOf(work, { tool: 'stopwatch' }, { marks: [mark] }).timeline).toHaveLength(2)
  // A mark at 23:30 there is of that day, whatever day it is here.
  const there = { ...mark, completedAt: '2026-12-25T04:30:00Z', timeZone: newYork }
  const on = (day: string) => reportOf([], { period: 'day', day }, { marks: [there] }).timeline
  expect([on('2026-12-24').length, on('2026-12-25').length]).toEqual([1, 0])
  const [far] = on('2026-12-24')
  expect(far!.kind === 'mark' && markLabel(far!, '2026-12-24')).toBe(
    '24 дек. · 23:30, UTC−5 · выполнено',
  )
})

test('a session by another clock than the one of the device tells its zone', () => {
  const there = (timeZone: string, from = '2026-12-24T09:00:00Z') => {
    const [entry] = sessions(reportOf([result([['work', from, 5]], { timeZone })]))
    return sessionLabel(entry!, '2026-12-24')
  }
  expect(there(almaty)).toBe('24 дек. · 14:00 — 14:05 · Секундомер')
  expect(there(newYork)).toBe('24 дек. · 04:00 — 04:05, UTC−5 · Секундомер')
  expect(there('Asia/Kolkata')).toBe('24 дек. · 14:30 — 14:35, UTC+5:30 · Секундомер')
  // A zone this device does not know shows by UTC and says so.
  expect(there('Mars/Olympus')).toBe('24 дек. · 09:00 — 09:05, UTC · Секундомер')
  // Another name for the same clock.
  expect(there('+05:00')).toBe('24 дек. · 14:00 — 14:05 · Секундомер')
  expect(there('Asia/Tashkent')).toBe('24 дек. · 14:00 — 14:05 · Секундомер')
})

test('the days make the week and the month after a move, a change of the clock and nights', () => {
  // Almaty until the 28th of October, then New York, where the clock goes back on the 1st of November.
  // Sessions of 7 hours, 13 minutes and a part of a second, one after another, and none is lost.
  const results: TimeResult[] = []
  let at = Date.parse('2026-10-01T02:00:00Z')
  const end = Date.parse('2026-12-01T12:00:00Z')
  while (at < end) {
    const from = new Date(at).toISOString()
    results.push(
      result(
        [
          ['work', from, 433.123],
          ['work', new Date(at + 440 * 60_000).toISOString(), 10.4567],
        ],
        {
          timeZone: from < '2026-10-28' ? almaty : newYork,
          tool: results.length % 2 ? 'pomodoro' : 'stopwatch',
          fullPomodoros: results.length % 2,
        },
      ),
    )
    at += 455 * 60_000
  }
  const total = (period: ReportRequest['period'], day: string) => {
    const { seconds, fullPomodoros, groups } = reportOf(results, { period, day })
    expect(groups.tasks.reduce((sum, row) => sum + row.seconds, 0)).toBe(seconds)
    return [seconds, fullPomodoros]
  }
  const add = (all: number[][]) =>
    all.reduce((sum, each) => sum.map((part, index) => part + each[index]!), [0, 0])
  const daysOf = (from: string, through: string) => {
    const days = []
    for (let day = from; day <= through; day = addDays(day, 1)) days.push(day)
    return days
  }
  for (const [period, day] of [
    ['week', '2026-10-28'],
    ['week', '2026-11-01'],
    ['month', '2026-10-15'],
    ['month', '2026-11-15'],
  ] as const) {
    const { from, through } = reportDays(period, day)
    const days = daysOf(from, through)
    expect(add(days.map((each) => total('day', each)))).toEqual(total(period, day))
    for (const each of days) {
      const { seconds, fullPomodoros } = focusDay(results, each)
      expect([seconds, fullPomodoros]).toEqual(total('day', each))
    }
  }
  // Everything is in some month, once.
  const months = ['2026-09-30', '2026-10-01', '2026-11-01', '2026-12-01']
  expect(add(months.map((month) => total('month', month)))).toEqual([
    results.reduce((sum, { activeSeconds }) => sum + activeSeconds, 0),
    results.reduce((sum, { fullPomodoros }) => sum + fullPomodoros, 0),
  ])
})

test('the periods follow the calendar', () => {
  expect(reportDays('week', '2026-12-24')).toEqual({ from: '2026-12-21', through: '2026-12-27' })
  expect(reportDays('month', '2027-02-10')).toEqual({ from: '2027-02-01', through: '2027-02-28' })
  expect(shiftReport('day', '2027-01-01', -1)).toBe('2026-12-31')
  expect(shiftReport('week', '2026-12-24', 1)).toBe('2026-12-28')
  expect(shiftReport('month', '2026-12-31', -1)).toBe('2026-11-01')
  const label = (period: ReportRequest['period']) =>
    reportRangeLabel(period, '2026-12-30', '2026-12-24')
  expect([label('day'), label('week'), label('month')]).toEqual([
    '30 дек.',
    '28 дек. — 3 янв. 2027',
    '1 дек. — 31 дек.',
  ])
  expect([0, 40, 3000, 7200, 8400].map(durationLabel)).toEqual([
    '0 мин',
    'Меньше минуты',
    '50 мин',
    '2 ч',
    '2 ч 20 мин',
  ])
})

test('a view with nothing in it tells why', () => {
  const work = [result([['work', '2026-12-24T05:00:00Z', 10]])]
  const why = (report: TimeReport) => [
    emptyReport(report, 'summary'),
    emptyReport(report, 'timeline'),
  ]
  expect(why(reportOf([]))).toEqual(['history', 'history'])
  expect(why(reportOf(work, { day: '2026-12-01' }))).toEqual(['period', 'period'])
  expect(why(reportOf(work, { tool: 'pomodoro' }))).toEqual(['filter', 'filter'])
  expect(why(reportOf(work))).toEqual([null, null])
  const mark = { id: 'm', title: 'Письмо', parent: null, timeZone: null, project: null, labels: [] }
  const marks = [{ ...mark, completedAt: '2026-12-24T05:30:00Z' }]
  expect(why(reportOf([], {}, { marks }))).toEqual(['history', null])
  // The marks are what the tool hides here.
  expect(why(reportOf([], { tool: 'pomodoro' }, { marks, hasHistory: true }))).toEqual([
    'period',
    'filter',
  ])
  // A pomodoro worked before midnight ends after it: the day has no time of it, whatever the tool.
  const ending = result(
    [
      ['work', '2026-12-24T18:30:00Z', 25],
      ['break', '2026-12-24T18:55:00Z', 10],
    ],
    { tool: 'pomodoro', fullPomodoros: 1 },
  )
  const next = { period: 'day', day: '2026-12-25' } as const
  expect(why(reportOf([ending], next))).toEqual(['period', null])
  expect(why(reportOf([ending], { ...next, tool: 'stopwatch' }))).toEqual(['period', 'filter'])
})

/** The rows of a group: the title, the minutes and the ones of the subtasks. */
const rowsOf = ({ groups }: TimeReport, group: keyof TimeReport['groups']) =>
  groups[group].map(({ title, seconds, children }) => [
    ...[title, seconds / 60],
    ...children.map((child) => [child.title, child.seconds / 60]),
  ])

const minutes = (count: number, task: string | null, changes: Partial<TimeResult> = {}) =>
  result([['work', '2026-12-24T05:00:00Z', count]], { ...(task ? of(task) : {}), ...changes })
const parent = { task: 'layout', title: 'Макет' }
const known = {
  tasks: new Map([
    ['layout', task('Макет', { project: 'studio', labels: ['study', 'morning'] })],
    ['draft', task('Черновик', { parent, project: 'studio', labels: ['study'] })],
    ['clean', task('Уборка', { project: 'home', labels: ['home'] })],
    ['letter', task('Письмо')],
    ['lost', task('Пришла раньше проекта', { project: 'unknown' })],
  ]),
}

test('the time of a subtask is once in its parent, its project and the whole', () => {
  const work = [minutes(10, 'layout'), minutes(15, 'draft', { tool: 'pomodoro' })]
  const report = reportOf(work, {}, known)
  expect(report.seconds).toBe(25 * 60)
  expect(rowsOf(report, 'tasks')).toEqual([['Макет', 25, ['Черновик', 15]]])
  expect(byToolLabel(report.groups.tasks[0]!.byTool)).toBe('Помодоро 15 мин · Секундомер 10 мин')
  expect(report.groups.tasks[0]).toMatchObject({ share: 1, children: [{ share: 0.6 }] })
  expect(rowsOf(report, 'projects')).toEqual([['Студия', 25]])
  // The parent has a row for a subtask alone, and a subtask whose parent is not here stands by itself.
  expect(rowsOf(reportOf([work[1]!], {}, known), 'tasks')).toEqual([
    ['Макет', 15, ['Черновик', 15]],
  ])
  const alone = { tasks: new Map([['draft', task('Черновик')]]) }
  expect(rowsOf(reportOf(work, {}, alone), 'tasks')).toEqual([
    ['Черновик', 15],
    ['Без задачи', 10],
  ])
})

test('the groups are different sums of the same time', () => {
  const work = [
    ...[minutes(10, 'layout'), minutes(20, 'clean', { tool: 'pomodoro', fullPomodoros: 1 })],
    ...[minutes(30, 'letter', { tool: 'timer' }), minutes(5, null), minutes(4, 'lost')],
    ...[minutes(3, 'gone', { title: 'Нет на Mac' }), minutes(2, null, { title: 'Отменённое' })],
  ]
  const report = reportOf(work, {}, known)
  expect(report.seconds).toBe(74 * 60)
  for (const rows of Object.values(report.groups)) {
    expect(rows.reduce((sum, { seconds }) => sum + seconds, 0)).toBe(report.seconds)
    expect(new Set(rows.map(({ key }) => key)).size).toBe(rows.length)
  }
  expect(rowsOf(report, 'projects')).toEqual([
    ['Входящие', 34],
    ['Дом', 20],
    ['Без задачи', 10],
    ['Студия', 10],
  ])
  expect(report.groups.projects.map(({ project }) => project?.archived)).toEqual([
    ...[undefined, true, undefined, false],
  ])
  expect(rowsOf(report, 'tools')).toEqual([
    ['Таймер', 30],
    ['Секундомер', 24],
    ['Помодоро', 20],
  ])
  expect(rowsOf(report, 'tasks').map(([title]) => title)).toContain('Отменённое')
})

test('a project and labels narrow the report, and count a task with several of them once', () => {
  const work = [minutes(10, 'layout'), minutes(15, 'draft'), minutes(20, 'clean')]
  const all = [...work, minutes(30, 'letter'), minutes(5, null)]
  const total = (filter: Partial<ReportRequest>) => reportOf(all, filter, known).seconds / 60
  expect(total({ project: 'studio' })).toBe(25)
  expect(total({ project: 'home' })).toBe(20)
  // A session without a task is of no project, and not of «Входящие» either.
  expect(total({ project: 'inbox' })).toBe(30)
  const labels = ['study', 'morning']
  expect(total({ labels, match: 'any' })).toBe(25)
  // The labels are the ones of the subtask itself.
  expect(total({ labels, match: 'all' })).toBe(10)
  expect(total({ labels: ['home'], project: 'studio' })).toBe(0)
  const empty = reportOf(all, { labels: ['home'], project: 'studio' }, known)
  expect(emptyReport(empty, 'summary')).toBe('filter')
  // What the space does not have narrows nothing.
  expect(total({ labels: ['deleted'], project: 'nowhere' })).toBe(80)
  // The week of a project that is not here yet is empty, and not the one of all of them.
  const unknown = reportOf(all, projectWeek('nowhere', '2026-12-24'), known)
  expect(projectWeekLabel(unknown)).toBe('За неделю записей нет')
  expect(reportOf(all, projectWeek('studio', '2026-12-24'), known).seconds).toBe(25 * 60)
  const filter = { project: 'nowhere', labels: ['deleted', 'study'] }
  expect(workingReport(filter, [], [{ id: 'study' }])).toEqual({ project: null, labels: ['study'] })
  const mark = {
    id: 'm',
    title: 'Уборка',
    parent: null,
    timeZone: null,
    project: 'home',
    labels: [],
  }
  const marks = [{ ...mark, completedAt: '2026-12-24T05:30:00Z' }]
  const marked = (project: string) =>
    reportOf([], { project }, { ...known, marks }).timeline.map(({ kind }) => kind)
  expect([marked('home'), marked('studio')]).toEqual([['mark'], []])
})

test('the choice of a project and the week of one have their words', () => {
  const list = [...projects].map(([id, project]) => ({ id, ...project }))
  expect(
    [null, 'inbox', 'studio', 'home', 'gone'].map((id) => reportProjectLabel(id, list)),
  ).toEqual(['Все проекты', 'Входящие', 'Студия', 'Дом · в архиве', 'Все проекты'])
  const week = (seconds: number, fullPomodoros = 0) => projectWeekLabel({ seconds, fullPomodoros })
  expect([week(8100, 3), week(1500, 1), week(3000, 5), week(50), week(0)]).toEqual([
    'За неделю: 2 ч 15 мин · 3 полных помодоро',
    'За неделю: 25 мин · 1 полный помодоро',
    'За неделю: 50 мин · 5 полных помодоро',
    'За неделю: меньше минуты',
    'За неделю записей нет',
  ])
})

const spaces = testSpaces()
const today = '2026-12-24'
const watched = (
  tasks: TaskSpace,
  request: Partial<ReportRequest> = {},
  expected?: (report: TimeReport) => boolean,
) =>
  when<TimeReport>(
    (...on) => tasks.watchReport({ period: 'day', day: today, tool: null, ...request }, ...on),
    expected,
  )
const finished = (parts: Part[], changes: Partial<TimeResult> = {}): FinishedSession => {
  const {
    id: _id,
    activeSeconds: _seconds,
    refused: _refused,
    delivery: _delivery,
    ...session
  } = result(parts, changes)
  return session
}

test('a space gives the report with the marks and the titles there are now', async () => {
  let moment = Date.parse('2026-12-24T05:00:00Z')
  const guest = spaces.open('guest', { now: () => new Date((moment += 1)), timeZone: () => almaty })
  const add = (session: FinishedSession) =>
    spaces
      .databaseOf(guest)
      .writeTransaction((tx) => insertResult(tx, { insert: insertRow }, null, session))
  expect(await watched(guest)).toMatchObject({ seconds: 0, timeline: [], hasHistory: false })

  const layout = await guest.createTask({ title: 'Макет', day: today })
  const draft = await guest.addChild(layout.taskId, { title: 'Черновик' })
  const daily = await addSeries(guest, 'Чтение', { day: today, repeat: { kind: 'daily' } })
  await add(finished([['work', '2026-12-24T06:00:00Z', 10]], { ...of(draft.taskId), title: 'Был' }))
  // At the edge of the day there: 22:00 in New York, and already the next day here.
  await add(finished([['work', '2026-12-25T03:00:00Z', 5]], { timeZone: newYork }))
  await guest.setCompleted(daily.id, true)
  await guest.setCompleted(draft.id, true)
  await guest.deleteTask(layout.taskId)
  const report = await watched(guest)
  expect(rowsOf(report, 'tasks')).toEqual([
    ['Макет', 10, ['Черновик', 10]],
    ['Без задачи', 5],
  ])
  expect(report.timeline.map((entry) => [entry.kind, entry.parent, entry.title])).toEqual([
    ['mark', null, 'Чтение'],
    ['mark', 'Макет', 'Черновик'],
    ['session', 'Макет', 'Черновик'],
    ['session', null, null],
  ])
  expect(await watched(guest, { day: '2026-12-25' })).toMatchObject({
    ...{ seconds: 0, hasHistory: true, timeline: [] },
  })
})

test('a task moved to another project takes its whole history, also into an open report', async () => {
  let moment = Date.parse('2026-12-24T05:00:00Z')
  const guest = spaces.open('guest', { now: () => new Date((moment += 1)), timeZone: () => almaty })
  const [studio, home] = [
    await guest.createProject({ name: 'Студия' }),
    await guest.createProject({ name: 'Дом' }),
  ]
  const label = await guest.createLabel({ name: 'учёба' })
  const layout = await guest.createTask({ title: 'Макет', day: today, project: studio.id })
  const draft = await guest.addChild(layout.taskId, { title: 'Черновик' })
  await spaces.databaseOf(guest).writeTransaction(async (tx) => {
    for (const [task, at] of [
      [layout.taskId, '2026-12-24T06:00:00Z'],
      [draft.taskId, '2026-12-22T06:00:00Z'],
    ] as const)
      await insertResult(
        tx,
        { insert: insertRow },
        null,
        finished([['work', at, 10]], { ...of(task), title: 'Был' }),
      )
  })
  const seen: TimeReport[] = []
  const stop = guest.watchReport({ ...projectWeek(studio.id, today) }, (report) => {
    seen.push(report)
  })
  await expect.poll(() => seen.at(-1)?.seconds).toBe(1200)
  await guest.setCompleted(layout.id, true)
  await expect.poll(() => seen.at(-1)?.timeline.length).toBe(3)
  await guest.setTaskProject(layout.taskId, home.id)
  await expect.poll(() => seen.at(-1)?.seconds).toBe(0)
  expect(emptyReport(seen.at(-1)!, 'timeline')).toBe('filter')
  stop()
  await guest.archiveProject(home.id)
  const week = await watched(guest, { ...projectWeek(home.id, today) })
  expect(week.seconds).toBe(1200)
  expect(week.groups.projects).toMatchObject([
    { title: 'Дом', project: { archived: true }, children: [] },
  ])
  expect(rowsOf(week, 'tasks')).toEqual([['Макет', 20, ['Черновик', 10]]])
  await guest.restoreProject(home.id)
  await guest.setTaskLabel(draft.taskId, label.id, true)
  const labelled = await watched(guest, { period: 'week', labels: [label.id] })
  expect(rowsOf(labelled, 'tasks')).toEqual([['Макет', 10, ['Черновик', 10]]])
  // The Assistant reads the same report.
  const asked = { period: 'week', day: today, tool: null, labels: [label.id] } as const
  expect(await guest.readReport(asked)).toEqual(labelled)
})

test('an open report follows new results and marks, and not the seconds of a session', async () => {
  let moment = Date.parse('2026-12-24T05:00:00Z')
  const beats: (() => void)[] = []
  const guest = spaces.open('guest', {
    now: () => new Date(moment),
    timeZone: () => almaty,
    after: (_ms, run) => {
      beats.push(run)
      return () => beats.splice(beats.indexOf(run), 1)
    },
  })
  const task = await guest.createTask({ title: 'Макет', day: today })
  const seen: TimeReport[] = []
  const stop = guest.watchReport({ period: 'week', day: today, tool: null }, (report) =>
    seen.push(report),
  )
  await guest.startSession({ tool: 'stopwatch', occurrence: task.id })
  await expect.poll(() => seen.length).toBeGreaterThan(0)
  /** A second goes by, with its checkpoint in the file. */
  const second = async () => {
    // The next checkpoint is asked for a moment after the last one is in the file.
    await expect.poll(() => beats.length).toBeGreaterThan(0)
    moment += 1000
    for (const beat of beats.splice(0)) beat()
    const at = new Date(moment).toISOString()
    await expect
      .poll(() => spaces.databaseOf(guest).getAll('SELECT checkpoint_at FROM time_session'))
      .toEqual([{ checkpoint_at: at }])
  }
  await second()
  const before = seen.length
  for (let count = 0; count < 4; count += 1) await second()
  expect(seen).toHaveLength(before)
  await guest.setCompleted(task.id, true)
  await expect.poll(() => seen.at(-1)?.seconds).toBe(5)
  expect(seen.at(-1)!.timeline.map(({ kind }) => kind)).toEqual(['session', 'mark'])
  // Nothing came late of the seconds either.
  expect(seen.filter(({ timeline }) => timeline.length === 0)).toHaveLength(before)
  stop()
})

test('a result of another device whose task is not here keeps its last title', async () => {
  const focus = fakeFocus()
  const mac = device('mac', focus)
  const task = await mac.createTask({ title: 'Макет', day: today })
  await sync(mac, focus)
  const id = randomUUID()
  focus.apply({
    ...{ id: randomUUID(), table: 'time_tool_results', op: 'put', row_id: id },
    data: {
      ...{ session_id: id, tool: 'stopwatch', task_id: task.taskId, occurrence_id: task.id },
      ...{ task_title: 'Макет', started_at: '2026-12-24T06:00:00.000Z' },
      ...{ ended_at: '2026-12-24T06:10:00.000Z', time_zone: almaty, active_seconds: 600 },
      ...{ full_pomodoros: 0, end_reason: 'stopped' },
      segments: JSON.stringify([
        {
          kind: 'work',
          started_at: '2026-12-24T06:00:00.000Z',
          ended_at: '2026-12-24T06:10:00.000Z',
        },
      ]),
    },
  })
  const phone = device('phone', focus)
  await sync(phone, focus)
  // The creation undone on the Mac takes the task from Focus, and its result stays.
  await mac.undoCreation(task.taskId)
  await sync(mac, focus)
  await sync(phone, focus)
  for (const tasks of [mac, phone]) {
    const { groups } = await watched(tasks)
    expect(groups.tasks).toMatchObject([{ title: 'Макет', seconds: 600 }])
  }
})

test('a title names the days of a report once', () => {
  const title = (from: string, through: string) => reportDaysTitle(from, through, '2026-11-20')
  expect(title('2026-11-16', '2026-11-20')).toBe('16–20 ноября')
  expect(title('2026-11-20', '2026-11-20')).toBe('20 ноября')
  expect(title('2026-11-30', '2026-12-06')).toBe('30 ноября – 6 декабря')
  expect(title('2026-12-28', '2027-01-03')).toBe('28 декабря – 3 января 2027')
  expect(title('2025-11-03', '2025-11-09')).toBe('3–9 ноября 2025')
  expect(title('2025-09-29', '2025-10-05')).toBe('29 сентября – 5 октября 2025')
})
