import { afterEach, describe, expect, test } from 'vitest'

import type { ListContext, Repeat, TaskSchedule, TaskSpace } from '@steady/task-sync'
import { localDay } from '@steady/task-sync/task-list'
import { deliveryNote } from '@steady/task-sync/delivery-note'
import { scheduleChipLabel, seriesPlaceLabel, taskRowMeta } from '@steady/task-sync/task-row'
import {
  seriesDayProblem,
  skipProblem,
  taskDeletedProblem,
  weekDayProblem,
} from '@steady/task-sync/task-refusal'
import {
  chooseDay,
  chooseRepeat,
  chooseTime,
  openSchedule,
  readDay,
  seriesNotes,
  typeDay,
} from './model/task-schedule.ts'
import { newRule } from './model/recurrence.ts'
import { plannedFor } from './model/series.ts'
import { device, fakeFocus, sync } from './tooling/test-devices.ts'
import { accountA, testSpaces } from './tooling/test-spaces.ts'
import { addSeries, countsOf, daysOf, detailsOf, itemsOf, periodOf } from './tooling/watches.ts'

const { open, closeAll, databaseOf } = testSpaces()
const [monday, wednesday, thursday, sunday] = [21, 23, 24, 27].map((date) => `2026-12-${date}`) as [
  string,
  string,
  string,
  string,
]
const nextMonday = '2026-12-28'
const now = () => new Date(2026, 11, 23, 9)
const weekly = { kind: 'weekly' } as const
const daily = { kind: 'daily' } as const

const itemsIn = (tasks: TaskSpace, list: ListContext, day = wednesday) => itemsOf(tasks, day, list)
const daysIn = async (tasks: TaskSpace, list: ListContext, day = wednesday) =>
  daysOf(await itemsIn(tasks, list, day))
/** What the items are of: `week/2026-12-21`. */
const sourcesIn = async (tasks: TaskSpace, list: ListContext, day = wednesday) =>
  (await itemsIn(tasks, list, day)).map(({ series }) => `${series!.period}/${series!.on}`)
const plan = (
  day: string | null,
  repeat: Repeat | null = weekly,
  plannedTime = null as null | number,
) => ({ day, plannedTime, repeat }) satisfies TaskSchedule
const rowsOf = (tasks: TaskSpace) =>
  databaseOf(tasks).getAll<Record<string, unknown>>(
    'SELECT * FROM task_occurrences ORDER BY source_on, period',
  )
const thisWeek = `week/${monday}`
const nextWeek = `week/${nextMonday}`

describe.each(['guest', accountA])('a series of %s once a week', (owner) => {
  test('has this week without a day in Today until its Sunday, and one row in «Все задачи»', async () => {
    const tasks = open(owner, { now })
    // The start only tells the first week (Q10 (#136)).
    const created = await addSeries(tasks, 'Итоги', { day: thursday, repeat: weekly })
    expect(created).toMatchObject({ scheduledOn: null, series: { period: 'week', on: monday } })
    for (const day of [monday, wednesday, sunday]) {
      expect(await itemsIn(tasks, 'today', day)).toMatchObject([
        { id: created.id, scheduledOn: null, group: { kind: 'project', project: null } },
      ])
      expect(await sourcesIn(tasks, 'all', day)).toEqual([thisWeek])
      expect((await countsOf(tasks, day)).today).toBe(1)
    }
    // Monday has a week of its own, and the missed one is no debt.
    const [next] = await itemsIn(tasks, 'today', nextMonday)
    expect(next!.id).not.toBe(created.id)
    expect(next).toMatchObject({ series: { on: nextMonday }, group: { kind: 'project' } })
    expect(await sourcesIn(tasks, 'today', nextMonday)).toEqual([nextWeek])
    for (const list of ['tomorrow', 'next7', 'completed', 'deleted'] as const)
      expect(await itemsIn(tasks, list)).toEqual([])
    expect(daysOf(await periodOf(tasks, monday, '2027-01-31'))).toEqual([])
    // It is a task of its days: «Без даты» has it not.
    const undated = { period: 'undated', labels: [], match: 'any' } as const
    const inPeriod = async (tasks: TaskSpace) =>
      itemsOf(tasks, wednesday, { project: (await project).id }, undated)
    const project = tasks.createProject({ name: 'Студия' })
    await tasks.setTaskProject(created.taskId, (await project).id)
    expect(await inPeriod(tasks)).toEqual([])
    expect(await rowsOf(tasks)).toEqual([])
  })

  test('begins with the week of its first day, in the past or in the future', async () => {
    const tasks = open(owner, { now })
    await addSeries(tasks, 'Давно', { day: '2026-11-04', repeat: weekly })
    expect(await sourcesIn(tasks, 'today')).toEqual([thisWeek])
    const later = await addSeries(tasks, 'Потом', { day: '2027-01-07', repeat: weekly })
    expect(later.series).toMatchObject({ on: '2027-01-04' })
    expect(await sourcesIn(tasks, 'all')).toEqual([thisWeek, 'week/2027-01-04'])
    expect(await sourcesIn(tasks, 'today')).toEqual([thisWeek])
  })

  test('done, it is in Today that day alone, and the next week stands for the series', async () => {
    const tasks = open(owner, { now })
    const { id } = await addSeries(tasks, 'Итоги', { day: monday, repeat: weekly })
    await tasks.setCompleted(id, true)
    await tasks.setCompleted(id, true)
    expect(await daysIn(tasks, 'today')).toEqual(['null ✓'])
    expect(await itemsIn(tasks, 'today', thursday)).toEqual([])
    expect(await sourcesIn(tasks, 'all')).toEqual([nextWeek])
    expect((await itemsIn(tasks, 'completed')).map((item) => item.id)).toEqual([id])
    await closeAll()
    const reopened = open(owner, { now })
    expect(await daysIn(reopened, 'today')).toEqual(['null ✓'])
    expect(await rowsOf(reopened)).toMatchObject([
      { id, period: 'week', source_on: monday, scheduled_on: null, completed: 1 },
    ])
    await reopened.setCompleted(id, false)
    expect(await sourcesIn(reopened, 'today', thursday)).toEqual([thisWeek])
  })

  test('is in Today after its chosen day passed, until the Sunday of its week', async () => {
    const tasks = open(owner, { now })
    const { id } = await addSeries(tasks, 'Итоги', { day: monday, repeat: weekly })
    await tasks.setSchedule(id, plan(monday))
    for (const day of [monday, wednesday, sunday]) {
      expect(await itemsIn(tasks, 'today', day)).toMatchObject([
        { id, scheduledOn: monday, group: { kind: 'project', project: null } },
      ])
      expect((await countsOf(tasks, day)).today).toBe(1)
    }
    expect(await daysIn(tasks, 'next7')).toEqual([])
    expect(await sourcesIn(tasks, 'today', nextMonday)).toEqual([nextWeek])
    // Skipped it stays to be taken back, and done it is there that day alone.
    await tasks.setSkipped(id, true)
    expect((await countsOf(tasks, wednesday)).today).toBe(0)
    expect(await itemsIn(tasks, 'today')).toMatchObject([{ id, skipped: true }])
    await tasks.setSkipped(id, false)
    await tasks.setCompleted(id, true)
    expect(await daysIn(tasks, 'today')).toEqual([`${monday} ✓`])
    expect(await itemsIn(tasks, 'today', thursday)).toEqual([])
    await tasks.setCompleted(id, false)
    // A day still to come takes it out of Today again.
    await tasks.setSchedule(id, plan(thursday))
    expect(await itemsIn(tasks, 'today')).toEqual([])
    expect(await daysIn(tasks, 'today', thursday)).toEqual([thursday])
    expect(await daysIn(tasks, 'today', sunday)).toEqual([thursday])
  })

  test('takes a day of its week, and gives it up', async () => {
    const tasks = open(owner, { now })
    const { id } = await addSeries(tasks, 'Итоги', { day: monday, repeat: weekly })
    expect(await tasks.setSchedule(id, plan(thursday))).toBeNull()
    expect(await daysIn(tasks, 'today')).toEqual([])
    expect(await daysIn(tasks, 'tomorrow')).toEqual([thursday])
    expect(await daysIn(tasks, 'next7')).toEqual([thursday])
    expect(daysOf(await periodOf(tasks, monday, sunday))).toEqual([thursday])
    // Its day is over, and it can still be done this week: no debt, and not lost.
    expect(await sourcesIn(tasks, 'today', sunday)).toEqual([thisWeek])
    expect(await sourcesIn(tasks, 'all', sunday)).toEqual([thisWeek])
    for (const day of ['2026-12-20', nextMonday])
      await expect(tasks.setSchedule(id, plan(day))).rejects.toThrow(weekDayProblem)
    expect(await detailsOf(tasks, id)).toMatchObject({ id, scheduledOn: thursday })
    await tasks.setCompleted(id, true)
    // «Убрать день» and its undo.
    await tasks.setSchedule(id, plan(null))
    expect(await itemsIn(tasks, 'today')).toMatchObject([
      { id, scheduledOn: null, completed: true },
    ])
    await tasks.undoMove({ occurrence: id, from: thursday, to: null })
    expect(await detailsOf(tasks, id)).toMatchObject({ scheduledOn: thursday, completed: true })
    expect(await rowsOf(tasks)).toHaveLength(1)
  })

  test('is skipped apart from being done, and taken back', async () => {
    const tasks = open(owner, { now })
    const { id, taskId } = await addSeries(tasks, 'Итоги', { day: monday, repeat: weekly })
    await tasks.setSkipped(id, true)
    for (const day of [wednesday, sunday])
      expect(await itemsIn(tasks, 'today', day)).toMatchObject([
        { id, skipped: true, completed: false },
      ])
    expect((await countsOf(tasks, wednesday)).today).toBe(0)
    expect(await sourcesIn(tasks, 'all')).toEqual([nextWeek])
    expect(await itemsIn(tasks, 'completed')).toEqual([])
    expect(await sourcesIn(tasks, 'today', nextMonday)).toEqual([nextWeek])
    // A mark takes the place of the skip, and the other way round.
    await tasks.setCompleted(id, true)
    expect(await detailsOf(tasks, id)).toMatchObject({ completed: true, skipped: false })
    await tasks.setSkipped(id, true)
    expect(await detailsOf(tasks, id)).toMatchObject({
      completed: false,
      completedAt: null,
      skipped: true,
    })
    await tasks.setSkipped(id, false)
    expect(await sourcesIn(tasks, 'all')).toEqual([thisWeek])
    expect(await rowsOf(tasks)).toHaveLength(1)
    await tasks.deleteTask(taskId)
    await expect(tasks.setSkipped(id, true)).rejects.toThrow(taskDeletedProblem)
    const day = await addSeries(tasks, 'Прогулка', { day: monday, repeat: daily })
    await expect(tasks.setSkipped(day.id, true)).rejects.toThrow(skipProblem)
  })

  test('has its time before its day', async () => {
    const tasks = open(owner, { now })
    const { id } = await addSeries(tasks, 'Итоги', {
      day: monday,
      repeat: weekly,
      plannedTime: 540,
    })
    expect(await detailsOf(tasks, id)).toMatchObject({ scheduledOn: null, plannedTime: 540 })
    await tasks.setSchedule(id, plan(null, weekly, 600))
    expect(await detailsOf(tasks, id)).toMatchObject({ scheduledOn: null, plannedTime: 600 })
  })

  test('begins with a one-off task, whose day only tells the week', async () => {
    const tasks = open(owner, { now })
    const { id } = await tasks.createTask({ title: 'Итоги', day: thursday })
    expect(await tasks.setSchedule(id, plan(thursday))).toBeNull()
    expect(await itemsIn(tasks, 'today')).toMatchObject([{ id, scheduledOn: null }])
    await tasks.setSkipped(id, true)
    expect(await itemsIn(tasks, 'today')).toMatchObject([{ id, skipped: true }])
    // One of a week that is over goes on with this one.
    const late = await tasks.createTask({ title: 'Отчёт', day: '2026-12-10' })
    expect(await tasks.setSchedule(late.id, plan('2026-12-10'))).toMatchObject({
      series: { on: monday },
    })
  })
})

describe('a change between days and weeks', () => {
  test('in the middle of a week keeps its days, and gives the week too', async () => {
    const tasks = open('guest', { now })
    const first = await addSeries(tasks, 'Итоги', { day: monday, repeat: daily })
    const [today] = await itemsIn(tasks, 'today')
    const [done] = await periodOf(tasks, monday, monday)
    await tasks.setCompleted(done!.id, true)
    await expect(tasks.setSchedule(first.id, plan(null))).rejects.toThrow(seriesDayProblem)
    const next = await tasks.setSchedule(today!.id, plan(wednesday))
    // The week of a Monday is not the day of it.
    expect(next).toMatchObject({ scheduledOn: null, series: { period: 'week', on: monday } })
    expect(next!.id).not.toBe(done!.id)
    expect(daysOf(await periodOf(tasks, monday, sunday))).toEqual([monday + ' ✓', '2026-12-22'])
    expect(await sourcesIn(tasks, 'today')).toEqual([thisWeek])
    // Back from the week: from the day it was asked for on.
    const day = await tasks.setSchedule(next!.id, plan(null, daily))
    expect(day).toMatchObject({ id: today!.id, scheduledOn: wednesday })
    expect(await sourcesIn(tasks, 'today')).toEqual(['day/' + wednesday])
    expect(await databaseOf(tasks).get('SELECT recurrence FROM tasks')).toEqual({
      recurrence: `[{"from":"${monday}","kind":"daily"}]`,
    })
  })

  test('keeps a week with a day, done or skipped', async () => {
    const tasks = open('guest', { now })
    const { id } = await addSeries(tasks, 'Итоги', { day: monday, repeat: weekly })
    await tasks.setSkipped(id, true)
    const following = await tasks.setSchedule(id, plan(null, { kind: 'days', days: [4] }))
    expect(following).toBeNull()
    expect(await sourcesIn(tasks, 'today')).toEqual([thisWeek])
    expect(await sourcesIn(tasks, 'all')).toEqual(['day/' + thursday])
    // Taken back, it follows the rule, which has no weeks.
    await tasks.setSkipped(id, false)
    expect(await itemsIn(tasks, 'today')).toEqual([])
  })

  test('from the first one, which the task had before, leaves no day chosen for the week', async () => {
    const tasks = open('guest', { now })
    const { id } = await tasks.createTask({ title: 'Итоги', day: wednesday })
    await tasks.setSchedule(id, plan(wednesday, daily))
    expect(await tasks.setSchedule(id, plan(wednesday))).toBeNull()
    expect(await itemsIn(tasks, 'today')).toMatchObject([
      { id, scheduledOn: null, series: { period: 'week' } },
    ])
  })

  test('ended, the week is a one-off task with or without a day', async () => {
    const tasks = open('guest', { now })
    const { id } = await addSeries(tasks, 'Итоги', { day: monday, repeat: weekly })
    await tasks.setSkipped(id, true)
    await tasks.setSchedule(id, plan(null, null))
    expect(await detailsOf(tasks, id)).toMatchObject({
      scheduledOn: null,
      skipped: false,
      series: null,
    })
    expect(await itemsIn(tasks, 'today')).toEqual([])
    for (const day of [wednesday, '2027-03-01'])
      expect((await itemsIn(tasks, 'all', day)).map((item) => item.id)).toEqual([id])
    // It is not of its week any more.
    await tasks.setSchedule(id, plan('2027-01-15', null))
    expect(await daysIn(tasks, 'today', '2027-02-01')).toEqual(['2027-01-15'])
    // Once a week again from there.
    expect(await tasks.setSchedule(id, plan('2027-01-15'))).toMatchObject({
      series: { on: '2027-01-11' },
    })
    expect(await sourcesIn(tasks, 'all')).toEqual(['week/2027-01-11'])
  })
})

test('a skip of the first week means nothing once it is the first day', async () => {
  for (const owner of ['guest', accountA]) {
    const tasks = open(owner, { now })
    const { id } = await tasks.createTask({ title: 'Итоги', day: wednesday })
    await tasks.setSchedule(id, plan(wednesday))
    await tasks.setSkipped(id, true)
    await tasks.setSchedule(id, plan(null, daily))
    expect(await itemsIn(tasks, 'today')).toMatchObject([{ id, skipped: false }])
    await tasks.setCompleted(id, true)
    expect(await rowsOf(tasks)).toMatchObject([{ id, completed: 1, skipped: 0 }])
    await closeAll()
  }
})

test('the list of the next days has the nearest of them beside a week without one', async () => {
  const tasks = open('guest', { now })
  await addSeries(tasks, 'Итоги', { day: monday, repeat: weekly })
  const [next] = await itemsIn(tasks, 'today', nextMonday)
  await tasks.setSchedule(next!.id, plan(null, daily))
  expect(await sourcesIn(tasks, 'all')).toEqual([thisWeek])
  expect(await daysIn(tasks, 'next7')).toEqual([nextMonday])
})

describe('the clock of the device', () => {
  const zone = process.env.TZ
  afterEach(() => {
    if (zone === undefined) delete process.env.TZ
    else process.env.TZ = zone
  })
  const sundayNight = () => new Date(2026, 11, 27, 23, 59)

  test('Sunday 23:59 is of one week and Monday 00:00 of the next', async () => {
    let at = sundayNight()
    const tasks = open('guest', { now: () => at })
    expect(localDay(at)).toBe(sunday)
    const { id } = await addSeries(tasks, 'Итоги', { day: localDay(at), repeat: weekly })
    expect(await sourcesIn(tasks, 'today', localDay(at))).toEqual([thisWeek])
    at = new Date(at.getTime() + 60_000)
    expect(localDay(at)).toBe(nextMonday)
    expect(await sourcesIn(tasks, 'today', localDay(at))).toEqual([nextWeek])
    // «Расписание» of the week before was open over midnight: it goes on with the one of now.
    const goesOn = await tasks.setSchedule(id, plan(null, { kind: 'days', days: [2] }))
    expect(goesOn).toMatchObject({ scheduledOn: '2026-12-29' })
    const fresh = await addSeries(tasks, 'Отчёт', { day: localDay(at), repeat: weekly })
    expect(fresh.series).toMatchObject({ on: nextMonday })
  })

  test('one moment is of two weeks in two zones, and a done week leaves Today by the zone', async () => {
    process.env.TZ = 'Asia/Almaty'
    const at = sundayNight()
    const tasks = open('guest', { now: () => at })
    const { id } = await addSeries(tasks, 'Итоги', { day: localDay(at), repeat: weekly })
    await tasks.setCompleted(id, true)
    expect(await daysIn(tasks, 'today', localDay(at))).toEqual(['null ✓'])
    // The device flew to the east: it is Monday there already.
    process.env.TZ = 'Asia/Tokyo'
    expect(localDay(at)).toBe(nextMonday)
    expect(await sourcesIn(tasks, 'today', localDay(at))).toEqual([nextWeek])
    process.env.TZ = 'Europe/Berlin'
    expect(localDay(at)).toBe(sunday)
    expect(await sourcesIn(tasks, 'today', localDay(at))).toEqual([thisWeek])
  })
})

test('the selected week is known after a restart', async () => {
  const tasks = open('guest', { now })
  const { id } = await addSeries(tasks, 'Итоги', { day: monday, repeat: weekly })
  await tasks.saveViewState({ occurrence: id })
  expect(await databaseOf(tasks).get('SELECT occurrence_period FROM view_state')).toEqual({
    occurrence_period: 'week',
  })
})

async function twoDevices() {
  const focus = fakeFocus()
  const mac = device('mac', focus)
  const phone = device('phone', focus)
  const both = async () => {
    focus.online = true
    await sync(mac, focus)
    await sync(phone, focus)
    await sync(mac, focus)
  }
  const { id } = await addSeries(mac, 'Итоги', { day: wednesday, repeat: weekly })
  await both()
  expect((await itemsIn(phone, 'today')).map((item) => item.id)).toEqual([id])
  return { focus, mac, phone, both, id }
}

test('a week done here and skipped there conflicts, and the same choice is one', async () => {
  const { focus, mac, phone, both, id } = await twoDevices()
  await mac.setSkipped(id, true)
  await sync(mac, focus)
  // The phone does not know of it.
  await phone.setCompleted(id, true)
  await both()
  const shown = (await detailsOf(phone, id))!
  expect(shown).toMatchObject({ completed: true, skipped: false })
  expect(shown.delivery).toEqual({ state: 'conflict', confirmed: false, skipped: true })
  expect(deliveryNote(shown.delivery)).toBe('Конфликт: на сервере неделя пропущена')
  expect(await detailsOf(mac, id)).toMatchObject({
    skipped: true,
    delivery: { state: 'confirmed' },
  })
  // The Mac does it after all: nothing is left to choose.
  await mac.setCompleted(id, true)
  await both()
  for (const tasks of [mac, phone])
    expect(await detailsOf(tasks, id)).toMatchObject({
      completed: true,
      skipped: false,
      delivery: { state: 'confirmed' },
    })
  expect([...focus.rows.values()].filter(({ table }) => table === 'task_occurrences')).toHaveLength(
    1,
  )
})

test('one week skipped on both devices offline is skipped once, with the day of one of them', async () => {
  const { focus, mac, phone, both, id } = await twoDevices()
  focus.online = false
  await mac.setSkipped(id, true)
  await phone.setSkipped(id, true)
  await phone.setSchedule(id, plan(thursday))
  await both()
  for (const tasks of [mac, phone])
    expect(await detailsOf(tasks, id)).toMatchObject({
      skipped: true,
      scheduledOn: thursday,
      delivery: { state: 'confirmed' },
    })
})

test('a day given up here is given up there', async () => {
  const { mac, phone, both, id } = await twoDevices()
  await mac.setSchedule(id, plan(thursday))
  await both()
  expect(await daysIn(phone, 'tomorrow')).toEqual([thursday])
  await mac.setSchedule(id, plan(null))
  await both()
  expect(await itemsIn(phone, 'today')).toMatchObject([
    { id, scheduledOn: null, delivery: { state: 'confirmed' } },
  ])
})

describe('«Расписание» of a week', () => {
  const series = { period: 'week', on: monday, rule: newRule(monday, weekly, 540) } as const
  const opened = plan(null, weekly, 540)
  const draft = openSchedule(opened, wednesday, series)

  test('takes the days of its week and tells why not another one', () => {
    const chosen = chooseDay(draft, sunday)
    expect(chosen).toMatchObject({ schedule: plan(sunday, weekly, 540), problem: null })
    const outside = chooseDay(chosen, nextMonday)
    expect(outside).toMatchObject({
      schedule: { day: sunday },
      typed: '27.12.2026',
      problem: weekDayProblem,
    })
    expect(readDay(typeDay(chosen, '28.12.2026'), wednesday)).toMatchObject({
      typed: '28.12.2026',
      problem: weekDayProblem,
      schedule: { day: sunday },
    })
    expect(chooseDay(outside, null)).toMatchObject({ schedule: opened, problem: null })
    // The day chosen before stays, and «Готово» applies it; the next choice takes the reason away.
    expect(readDay(outside, wednesday)).toMatchObject({ schedule: { day: sunday }, problem: null })
    for (const day of [monday, thursday, sunday])
      expect(chooseDay(outside, day)).toMatchObject({ schedule: { day }, problem: null })
  })

  test('chooses no day by itself', () => {
    expect(chooseTime(draft, 600, wednesday).schedule).toEqual(plan(null, weekly, 600))
    expect(chooseRepeat(draft, 'daily', wednesday).schedule).toEqual(plan(null, daily, 540))
    expect(chooseRepeat(draft, null, wednesday).schedule).toEqual(plan(null, null, 540))
    // A new one begins today.
    const fresh = openSchedule(plan(null, null), wednesday)
    expect(chooseRepeat(fresh, 'weekly', wednesday).schedule).toEqual(plan(wednesday))
  })

  test('tells what a change does', () => {
    const notes = (chosen: TaskSchedule, problem: string | null = null) =>
      seriesNotes({ series, problem }, chosen, opened, wednesday)
    expect(notes(opened)).toEqual({
      day: {
        text: 'День не выбран: дело видно в «Сегодня» всю неделю. Доступны дни 21–27 дек.',
        state: 'told',
      },
      rule: { text: 'Повтор и время изменятся с 21 дек.', state: 'told' },
    })
    expect(notes(plan(thursday, weekly, 540)).day).toEqual({
      text: 'День выбран внутри недели. Доступны дни 21–27 дек.',
      state: 'chosen',
    })
    expect(notes(opened, weekDayProblem).day).toEqual({ text: weekDayProblem, state: 'wrong' })
    expect(notes(plan(null, null, 540)).rule).toEqual({
      text: 'Серия закончится перед 21 дек., это выполнение станет разовым',
      state: 'chosen',
    })
    const day = { ...series, period: 'day', on: wednesday } as const
    expect(
      seriesNotes(
        { series: day, problem: null },
        plan(thursday, daily),
        plan(wednesday),
        wednesday,
      ),
    ).toEqual({
      day: { text: 'Перенесёт только это выполнение', state: 'chosen' },
      rule: { text: 'Повтор и время изменятся с 23 дек.', state: 'chosen' },
    })
  })
})

test('a week reads as one, with its day once it has one', () => {
  const rule = newRule(monday, weekly, 540)
  const week = (on: string, day: string | null = null) => ({
    series: { period: 'week', on, rule } as const,
    scheduledOn: day,
  })
  const label = (on: string, day?: string) => seriesPlaceLabel(week(on, day), wednesday)
  expect(label(monday)).toBe('Эта неделя · день не выбран')
  expect(label(monday, thursday)).toBe('Эта неделя')
  expect(label('2026-12-14')).toBe('Неделя 14–20 дек. · день не выбран')
  expect(label(nextMonday)).toBe('Неделя 28 дек. – 3 янв. 2027 · день не выбран')
  const { series } = week(monday)
  const row = { today: wednesday, completed: false, series }
  expect(taskRowMeta({ ...row, day: null, minutes: 540 })).toMatchObject({
    schedule: 'Эта неделя · день не выбран, 09:00',
    overdue: false,
  })
  expect(taskRowMeta({ ...row, day: '2026-12-22' })).toMatchObject({
    schedule: '22 дек.',
    overdue: false,
  })
  expect(scheduleChipLabel(540, { day: null, today: wednesday, series })).toBe('Эта неделя · 09:00')
  expect(scheduleChipLabel(null, { day: thursday, today: wednesday, series })).toBe('Завтра')
  // The chip of a new task tells the week of its day.
  const chip = (day: string | null, repeat: Repeat | null) =>
    scheduleChipLabel(540, { ...plannedFor(plan(day, repeat, 540)), today: wednesday })
  expect(chip(thursday, weekly)).toBe('Эта неделя · 09:00')
  expect(chip('2027-01-07', weekly)).toBe('Неделя 4–10 янв. 2027 · 09:00')
  expect(chip(thursday, daily)).toBe('Завтра · 09:00')
})
