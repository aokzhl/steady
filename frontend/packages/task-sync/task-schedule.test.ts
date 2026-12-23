import { describe, expect, test } from 'vitest'

import type { Recurrence, Repeat, TaskDetails, TaskSchedule, TaskSpace } from '@steady/task-sync'
import { newRule } from './model/recurrence.ts'
import {
  chooseDay,
  chooseRepeat,
  chooseTime,
  dayProblem,
  draftOver,
  enteredDay,
  monthDays,
  openedOver,
  openSchedule,
  readDay,
  sameSchedule,
  scheduleToApply,
  schedulePresets,
  toggleWeekDay,
  typeDay,
  typedDay,
  withDay,
  withRevisions,
  withTime,
  type OpenedSchedule,
  type ScheduleDraft,
} from './model/task-schedule.ts'
import { accountA, testSpaces } from './tooling/test-spaces.ts'

const today = '2026-12-22'
const { open, closeAll } = testSpaces()

test('a typed day is read as day, month and year, or as the copied date', () => {
  expect(enteredDay('24.12.2026', today)).toBe('2026-12-24')
  expect(enteredDay('  1.2.2027 ', today)).toBe('2027-02-01')
  expect(enteredDay('2026-12-24', today)).toBe('2026-12-24')
  // A past day is a day too: the task becomes overdue.
  expect(enteredDay('01.12.2026', today)).toBe('2026-12-01')
})

test('a day without a year is the nearest one from today on', () => {
  expect(enteredDay('24.12', today)).toBe('2026-12-24')
  expect(enteredDay('22.12', today)).toBe('2026-12-22')
  expect(enteredDay('21.12', today)).toBe('2027-12-21')
  expect(enteredDay('5.1', today)).toBe('2027-01-05')
  expect(enteredDay('29.02', today)).toBe('2028-02-29')
})

test.each([
  '',
  'завтра',
  '31.02.2026',
  '29.02.2027',
  '2026-02-30',
  '24.13.2026',
  '0.12.2026',
  '24.12.26',
  '24.12.0026',
  '24/12/2026',
  '24.12.2026 09:00',
  '32.01',
])('«%s» is not a day', (text) => {
  expect(enteredDay(text, today)).toBeNull()
})

test('a day reads in the field as it is typed', () => {
  expect(typedDay('2026-12-04')).toBe('04.12.2026')
  expect(typedDay(null)).toBe('')
})

test('the presets are today, tomorrow and a week from today', () => {
  expect(schedulePresets('2026-12-28')).toEqual([
    { label: 'Сегодня', day: '2026-12-28' },
    { label: 'Завтра', day: '2026-12-29' },
    { label: 'Через неделю', day: '2027-01-04' },
  ])
})

test('a month is six weeks from Monday', () => {
  const november = monthDays('2026-11-20')
  expect(november).toHaveLength(42)
  expect([november[0], november[6], november[41]]).toEqual([
    '2026-10-26',
    '2026-11-01',
    '2026-12-06',
  ])
  // A month that begins on Monday begins the grid.
  expect(monthDays('2027-02-01')[0]).toBe('2027-02-01')
})

test('a time needs a day: it takes today, and no date takes the time away', () => {
  expect(withTime({ day: null, plannedTime: null }, 540, today)).toEqual({
    day: today,
    plannedTime: 540,
  })
  const planned = { day: '2026-12-24', plannedTime: 540 }
  expect(withTime(planned, null, today)).toEqual({ day: '2026-12-24', plannedTime: null })
  expect(withTime({ day: null, plannedTime: null }, null, today).day).toBeNull()
  expect(withDay(planned, '2026-12-25')).toEqual({ day: '2026-12-25', plannedTime: 540 })
  expect(withDay(planned, null)).toEqual({ day: null, plannedTime: null })
})

test('«Расписание» opened before its revision is known takes it when it comes', () => {
  const schedule = { day: '2026-12-24', plannedTime: 540 }
  const opened = { schedule, revisions: undefined }
  expect(withRevisions(opened, schedule, undefined)).toBe(opened)
  const known = withRevisions(opened, { ...schedule }, { schedule: 4, recurrence: 2 })
  expect(known).toEqual({ schedule, revisions: { schedule: 4, recurrence: 2 } })
  // From then on what another device changes does not move it.
  const later = { schedule: 5, recurrence: 2 }
  expect(withRevisions(known, { day: null, plannedTime: null }, later)).toBe(known)
  // The task was moved before the revision came: the opened schedule is an earlier one.
  expect(withRevisions(opened, { day: today, plannedTime: 540 }, later)).toEqual({
    schedule,
    revisions: { schedule: 1, recurrence: 1 },
  })
  expect(sameSchedule(schedule, { ...schedule, plannedTime: null })).toBe(false)
})

describe('the draft of «Расписание»', () => {
  const undated = openSchedule({ day: null, plannedTime: null }, today)
  const planned = openSchedule({ day: '2026-12-24', plannedTime: 540 }, today)

  test('opens on the schedule of the task, without a date on this month', () => {
    expect(planned).toEqual({
      schedule: { day: '2026-12-24', plannedTime: 540 },
      typed: '24.12.2026',
      problem: null,
      month: '2026-12-24',
      series: null,
    })
    expect(undated).toMatchObject({ typed: '', month: today })
  })

  test('a chosen day fills the field and brings its month, no date takes the time away', () => {
    expect(chooseDay(planned, '2027-01-05')).toEqual({
      schedule: { day: '2027-01-05', plannedTime: 540 },
      typed: '05.01.2027',
      problem: null,
      month: '2027-01-05',
      series: null,
      chosen: { day: true },
    })
    // The month the user leafed to stays without a day to show.
    const leafed = { ...planned, month: '2027-03-01' }
    expect(chooseDay(leafed, null)).toEqual({
      schedule: { day: null, plannedTime: null },
      typed: '',
      problem: null,
      month: '2027-03-01',
      series: null,
      chosen: { day: true, plannedTime: true },
    })
    // The same day chosen again is in view again.
    expect(chooseDay(leafed, '2026-12-24').month).toBe('2026-12-24')
  })

  test('a typed day is taken once it is read', () => {
    const typed = typeDay(planned, '5.1')
    expect(typed.schedule.day).toBe('2026-12-24')
    expect(readDay(typed, today)).toEqual({
      schedule: { day: '2027-01-05', plannedTime: 540 },
      typed: '05.01.2027',
      problem: null,
      month: '2027-01-05',
      series: null,
      chosen: { day: true },
    })
  })

  test('a text that is not a day is told and stays until it is corrected or a day is chosen', () => {
    const wrong = readDay(typeDay(planned, '31.02.2027'), today)
    expect(wrong).toEqual({ ...planned, typed: '31.02.2027', problem: dayProblem })
    expect(typeDay(wrong, '28.02.2027').problem).toBeNull()
    expect(chooseDay(wrong, today)).toMatchObject({ typed: '22.12.2026', problem: null })
  })

  test('a time without a date takes today, or the day typed just now', () => {
    expect(chooseTime(undated, 780, today)).toMatchObject({
      schedule: { day: today, plannedTime: 780 },
      typed: '22.12.2026',
    })
    expect(chooseTime(typeDay(undated, '24.12'), 780, today).schedule).toEqual({
      day: '2026-12-24',
      plannedTime: 780,
    })
    expect(chooseTime(planned, null, today).schedule).toEqual({
      day: '2026-12-24',
      plannedTime: null,
    })
  })

  test('a time chosen beside a text that is not a day waits for the day', () => {
    const waiting = chooseTime(typeDay(undated, 'abc'), 540, today)
    expect(waiting).toMatchObject({ typed: 'abc', problem: dayProblem })
    expect(readDay(typeDay(waiting, '28.02.2027'), today).schedule).toEqual({
      day: '2027-02-28',
      plannedTime: 540,
    })
    // With the text erased the time takes today: there is no time without a day.
    expect(readDay(typeDay(waiting, ''), today).schedule).toEqual({ day: today, plannedTime: 540 })
  })

  test('a month in view stays while a time is chosen', () => {
    expect(chooseTime({ ...planned, month: '2027-03-01' }, 600, today).month).toBe('2027-03-01')
  })
})

function details(tasks: TaskSpace, occurrence: string) {
  return new Promise<TaskDetails>((resolve, reject) => {
    const stop = tasks.watchTask(
      occurrence,
      (shown) => {
        stop()
        if (shown) resolve(shown)
        else reject(new Error('No such task'))
      },
      reject,
    )
  })
}

function titles(tasks: TaskSpace, list: 'today' | 'tomorrow' | 'inbox' | 'completed') {
  return new Promise<[string, string][]>((resolve, reject) => {
    const stop = tasks.watchList(
      list,
      today,
      (items) => {
        stop()
        resolve(items.map(({ title, group }) => [title, group.kind]))
      },
      reject,
    )
  })
}

describe.each(['guest', accountA])('the schedule of a task of %s', (owner) => {
  test('moves it to the list of its day, also after reopening the file', async () => {
    const tasks = open(owner)
    const task = await tasks.createTask({ title: 'Позвонить врачу', day: today })
    await tasks.setSchedule(task.id, { day: '2026-12-23', plannedTime: 540 })
    expect(await titles(tasks, 'today')).toEqual([])
    expect(await titles(tasks, 'tomorrow')).toEqual([['Позвонить врачу', 'project']])
    await closeAll()
    const reopened = open(owner)
    expect(await details(reopened, task.id)).toMatchObject({
      id: task.id,
      taskId: task.taskId,
      scheduledOn: '2026-12-23',
      plannedTime: 540,
    })
    // An open task of a past day is overdue.
    await reopened.setSchedule(task.id, { day: '2026-12-01', plannedTime: null })
    expect(await titles(reopened, 'today')).toEqual([['Позвонить врачу', 'overdue']])
    await reopened.setSchedule(task.id, { day: null, plannedTime: null })
    expect(await titles(reopened, 'today')).toEqual([])
    expect(await details(reopened, task.id)).toMatchObject({ scheduledOn: null, plannedTime: null })
  })

  test('leaves the completion and its moment as they were', async () => {
    const tasks = open(owner)
    const task = await tasks.createTask({ title: 'Позвонить врачу', day: today })
    await tasks.setCompleted(task.id, true)
    const { completedAt } = await details(tasks, task.id)
    await tasks.setSchedule(task.id, { day: '2026-12-24', plannedTime: 600 })
    expect(await details(tasks, task.id)).toMatchObject({ completed: true, completedAt })
  })

  test('takes only a real day and a time with a day', async () => {
    const tasks = open(owner)
    const task = await tasks.createTask({ title: 'Позвонить врачу', day: today })
    for (const schedule of [
      { day: '24.12.2026', plannedTime: null },
      { day: '2026-02-31', plannedTime: null },
      { day: today, plannedTime: 1440 },
      { day: null, plannedTime: 540 },
    ])
      await expect(tasks.setSchedule(task.id, schedule)).rejects.toThrow()
    expect(await details(tasks, task.id)).toMatchObject({ scheduledOn: today, plannedTime: null })
    await tasks.deleteTask(task.taskId)
    await expect(tasks.setSchedule(task.id, { day: null, plannedTime: null })).rejects.toThrow(
      'Задача удалена.',
    )
  })
})

describe('the repeat of «Расписание»', () => {
  const one = (day: string | null) => openSchedule({ day, plannedTime: null, repeat: null }, today)
  // 24 December 2026 is a Thursday.
  const thursday = '2026-12-24'

  test('takes today without a date', () => {
    const draft = chooseRepeat(one(null), 'daily', today)
    expect(draft).toMatchObject({
      schedule: { day: today, repeat: { kind: 'daily' } },
      typed: '22.12.2026',
      month: today,
    })
    expect(chooseRepeat(draft, null, today).schedule).toEqual({
      day: today,
      plannedTime: null,
      repeat: null,
    })
  })

  test('the days of the week begin with the ones of the kind before', () => {
    const days = chooseRepeat(one(thursday), 'days', today)
    expect(days.schedule.repeat).toEqual({ kind: 'days', days: [4] })
    // Choosing the same kind again keeps what was switched on.
    const more = toggleWeekDay(days, 1)
    expect(chooseRepeat(more, 'days', today).schedule.repeat).toEqual({
      kind: 'days',
      days: [1, 4],
    })
    const weekdays = chooseRepeat(chooseRepeat(one(thursday), 'weekdays', today), 'days', today)
    expect(weekdays.schedule.repeat).toEqual({ kind: 'days', days: [1, 2, 3, 4, 5] })
  })

  test('at least one day of the week stays', () => {
    const days = toggleWeekDay(chooseRepeat(one(thursday), 'days', today), 7)
    expect(days.schedule.repeat).toEqual({ kind: 'days', days: [4, 7] })
    const last = toggleWeekDay(days, 4)
    expect(last.schedule.repeat).toEqual({ kind: 'days', days: [7] })
    expect(toggleWeekDay(last, 7)).toEqual(last)
  })

  test('goes away with the date and stays with a new one', () => {
    const daily = chooseTime(chooseRepeat(one(thursday), 'daily', today), 540, today)
    expect(chooseDay(daily, '2026-12-28').schedule).toEqual({
      day: '2026-12-28',
      plannedTime: 540,
      repeat: { kind: 'daily' },
    })
    const undated = chooseDay(daily, null)
    expect(undated.schedule).toEqual({ day: null, plannedTime: null, repeat: null })
  })

  test('waits beside a typed text that is not a day', () => {
    const typed = chooseRepeat(typeDay(one(null), 'завтра'), 'daily', today)
    expect(typed).toMatchObject({ problem: dayProblem, schedule: { repeat: { kind: 'daily' } } })
    const read = readDay(typeDay(typed, '25.12'), today)
    expect(read).toMatchObject({
      problem: null,
      schedule: { day: '2026-12-25', repeat: { kind: 'daily' } },
    })
  })

  test('what the user left as it was is no choice against a repeat of another device', () => {
    const before = { day: today, plannedTime: null, repeat: null }
    const revisions = { schedule: 3, recurrence: 1 }
    const opened = { schedule: before, revisions }
    const schedule = { day: today, plannedTime: 540, repeat: { kind: 'daily' } } as const
    const series = { period: 'day', on: today, rule: newRule(today, schedule.repeat, 540) } as const
    const current = { schedule, series }
    const applied = (chosen: Partial<TaskSchedule>) =>
      scheduleToApply({ ...before, ...chosen }, opened, current)
    expect(applied({ day: thursday })).toEqual({
      schedule: { ...schedule, day: thursday },
      basedOn: { schedule: 3, recurrence: undefined },
    })
    // What both changed is a conflict for Focus to find: it was made on what the user saw.
    const weekdays = { kind: 'weekdays' } as const
    expect(applied({ repeat: weekdays })).toEqual({
      schedule: { ...schedule, repeat: weekdays },
      basedOn: revisions,
    })
    expect(applied({ plannedTime: 600 })).toEqual({
      schedule: { ...schedule, plannedTime: 600 },
      basedOn: revisions,
    })
    // A one-off task takes what is chosen: a time of another device is a conflict of its schedule.
    const oneOff = { schedule: { ...before, plannedTime: 540 }, series: null }
    const chosen = { ...before, day: thursday }
    expect(scheduleToApply(chosen, opened, oneOff)).toEqual({
      schedule: chosen,
      basedOn: revisions,
    })
  })

  test('a choice of what it was opened with is one over another device', () => {
    const before = { day: today, plannedTime: null, repeat: null }
    const first = { schedule: 1, recurrence: 1 }
    const opened = { schedule: before, revisions: first }
    // The task was made to repeat and moved meanwhile.
    const schedule = { day: thursday, plannedTime: 540, repeat: { kind: 'daily' } } as const
    const series = { period: 'day', on: today, rule: newRule(today, schedule.repeat, 540) } as const
    const current = { schedule, series, revisions: { schedule: 3, recurrence: 2 } }
    const kept = openSchedule(before, today)
    const choose = (change: (draft: ScheduleDraft) => ScheduleDraft) => {
      const draft = change(draftOver(kept, opened, current))
      return { draft, over: openedOver(kept, opened, current) }
    }
    const ends = choose((draft) => chooseRepeat(draft, null, today))
    expect(draftOver(ends.draft, ends.over, current).schedule.repeat).toBeNull()
    expect(scheduleToApply(ends.draft.schedule, ends.over, current)).toEqual({
      schedule: { ...schedule, repeat: null },
      basedOn: { schedule: 3, recurrence: undefined },
    })
    const back = choose((draft) => chooseDay(draft, today))
    expect(scheduleToApply(back.draft.schedule, back.over, current)).toEqual({
      schedule: { ...schedule, day: today },
      basedOn: { schedule: 3, recurrence: undefined },
    })
    // What came after the choice is a conflict of it.
    const later = {
      ...current,
      schedule: { ...schedule, repeat: { kind: 'weekdays' } as const },
      revisions: { schedule: 3, recurrence: 5 },
    }
    const over = openedOver(ends.draft, ends.over, later)
    expect(scheduleToApply(ends.draft.schedule, over, later).basedOn).toEqual({
      schedule: 3,
      recurrence: 2,
    })
  })

  test('a choice taken back is still one: another device does not take its place', () => {
    const before = { day: today, plannedTime: null, repeat: { kind: 'daily' } } as const
    const seriesOf = (repeat: Repeat) =>
      ({ period: 'day', on: today, rule: newRule(today, repeat, null) }) as const
    const revisions = { schedule: 1, recurrence: 2 }
    const opened = { schedule: before, revisions, series: seriesOf(before.repeat) }
    const as = { schedule: before, series: seriesOf(before.repeat), revisions }
    let [draft, over]: [ScheduleDraft, OpenedSchedule] = [
      openSchedule(before, today, as.series),
      opened,
    ]
    for (const kind of ['weekdays', 'daily'] as const)
      [over, draft] = [
        openedOver(draft, over, as),
        chooseRepeat(draftOver(draft, over, as), kind, today),
      ]
    const weekly = { kind: 'weekly' } as const
    const now = {
      schedule: { ...before, repeat: weekly },
      series: seriesOf(weekly),
      revisions: { schedule: 1, recurrence: 3 },
    }
    const shown = draftOver(draft, over, now)
    expect(shown.schedule.repeat).toEqual(before.repeat)
    expect(scheduleToApply(shown.schedule, openedOver(draft, over, now), now)).toEqual({
      schedule: before,
      basedOn: { schedule: 1, recurrence: 2 },
    })
  })

  test('a later change of another device the user has not seen is not taken away', () => {
    const daily = { kind: 'daily' } as const
    const before = { day: today, plannedTime: null, repeat: daily }
    const place = (rule: Recurrence) => ({ period: 'day', on: today, rule }) as const
    const plain = newRule(today, daily, null)
    const revisions = { schedule: 1, recurrence: 2 }
    const changed: Recurrence = [
      ...plain,
      { from: thursday, repeat: { kind: 'weekly' }, time: null },
    ]
    const now = { schedule: before, series: place(changed) }
    const later = { ...before, plannedTime: 540 }
    const based = (seen: Recurrence) =>
      scheduleToApply(later, { schedule: before, revisions, series: place(seen) }, now).basedOn
    expect(based(plain)).toEqual({ schedule: 1, recurrence: 2 })
    expect(based(changed)).toEqual({ schedule: 1, recurrence: undefined })
    // An end stays with another time, so nothing goes away.
    const ended: Recurrence = [...plain, { from: thursday, repeat: null, time: null, last: 'day' }]
    const over = { schedule: before, series: place(ended) }
    const opened = { schedule: before, revisions, series: place(plain) }
    expect(scheduleToApply(later, opened, over).basedOn.recurrence).toBeUndefined()
    const weekdays = { ...before, repeat: { kind: 'weekdays' } as const }
    expect(scheduleToApply(weekdays, opened, over).basedOn.recurrence).toBe(2)
  })

  test('the draft of a series follows another device where the user chose nothing', () => {
    const before = { day: today, plannedTime: null, repeat: { kind: 'daily' } } as const
    const opened = { schedule: before, revisions: { schedule: 1, recurrence: 2 } }
    const series = { period: 'day', on: today, rule: newRule(today, before.repeat, 540) } as const
    const now = { ...before, day: thursday, plannedTime: 540 }
    const draft = openSchedule(before, today, series)
    const weekly = chooseRepeat(draft, 'weekly', today)
    expect(draftOver(weekly, opened, { schedule: now, series })).toMatchObject({
      schedule: { ...now, repeat: { kind: 'weekly' } },
      typed: '24.12.2026',
    })
    // What is typed stays, and the draft of a one-off task is as it was opened.
    const typed = typeDay(draft, '25.12')
    expect(draftOver(typed, opened, { schedule: now, series }).typed).toBe('25.12')
    expect(draftOver(draft, opened, { schedule: now, series: null })).toEqual({
      ...draft,
      series: null,
    })
    // The same choice on both devices is no conflict.
    const same = scheduleToApply({ ...before, plannedTime: 540 }, opened, { schedule: now, series })
    expect(same.basedOn).toEqual({ schedule: 1, recurrence: undefined })
  })

  test('a series takes the time and the repeat of two devices, each its own field', () => {
    const before = { day: today, plannedTime: null, repeat: { kind: 'daily' } } as const
    const opened = { schedule: before, revisions: { schedule: 1, recurrence: 2 } }
    const series = { period: 'day', on: today, rule: newRule(today, before.repeat, 540) } as const
    const current = { schedule: { ...before, day: thursday, plannedTime: 540 }, series }
    const weekly = { kind: 'weekly' } as const
    // The other device moved this one and set a time.
    expect(scheduleToApply({ ...before, repeat: weekly }, opened, current)).toEqual({
      schedule: { day: thursday, plannedTime: 540, repeat: weekly },
      basedOn: { schedule: 1, recurrence: undefined },
    })
    // It ended the series meanwhile: «Без даты» has no time.
    const ended = { schedule: { day: today, plannedTime: 540, repeat: null }, ended: series }
    expect(scheduleToApply({ ...before, day: null }, opened, ended).schedule).toEqual({
      day: null,
      plannedTime: null,
      repeat: null,
    })
  })

  test('two schedules differ by it', () => {
    const daily = { day: today, plannedTime: null, repeat: { kind: 'daily' } } as const
    const none = { day: today, plannedTime: null }
    expect(sameSchedule(none, { ...none, repeat: null })).toBe(true)
    expect(sameSchedule(none, daily)).toBe(false)
    const days = (...of: number[]) => ({ ...none, repeat: { kind: 'days' as const, days: of } })
    expect(sameSchedule(days(1, 4), days(4, 1))).toBe(true)
    expect(sameSchedule(days(1), days(4))).toBe(false)
  })
})
