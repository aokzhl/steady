import { describe, expect, test } from 'vitest'

import type { Repeat, TaskSchedule, TaskSpace } from '@steady/task-sync'
import { endedSeriesProblem } from '@steady/task-sync/task-refusal'
import { repeatOf } from './model/series.ts'
import { scheduleToApply } from './model/task-schedule.ts'
import { device, fakeFocus, sync } from './tooling/test-devices.ts'
import { accountA, testSpaces } from './tooling/test-spaces.ts'
import { addSeries, daysOf, detailsOf, itemsOf, periodOf } from './tooling/watches.ts'

// A rule changed together with what an occurrence keeps, on one device and on two: nothing gets lost
// without a word, and nothing stays locked.

const { open } = testSpaces()
const [monday, tuesday, wednesday, friday] = [21, 22, 23, 25].map((date) => `2026-12-${date}`) as [
  string,
  string,
  string,
  string,
]
const january = '2027-01-15'
const now = () => new Date(2026, 11, 23, 9)
const daily = { kind: 'daily' } as const
const weekly = { kind: 'weekly' } as const
const plan = (day: string | null, repeat: Repeat | null, plannedTime: number | null = null) =>
  ({ day, plannedTime, repeat }) satisfies TaskSchedule
const at = async (tasks: TaskSpace, day: string) => (await periodOf(tasks, day, day))[0]!

/** A task of Wednesday at 9:00 that became a series with it. */
async function withTime(tasks: TaskSpace, repeat: Repeat = daily) {
  const { id } = await tasks.createTask({ title: 'Прогулка', day: wednesday })
  await tasks.setSchedule(id, plan(wednesday, null, 540))
  await tasks.setSchedule(id, plan(wednesday, repeat, 540))
  return id
}

function devices() {
  const focus = fakeFocus()
  const mac = device('mac', focus)
  const phone = device('phone', focus)
  const both = async () => {
    await sync(mac, focus)
    await sync(phone, focus)
    await sync(mac, focus)
  }
  const isSettled = async (tasks: TaskSpace, id: string) =>
    expect((await detailsOf(tasks, id))!.delivery).toEqual({ state: 'confirmed' })
  return { focus, mac, phone, both, isSettled }
}

describe.each(['guest', accountA])('the time a task of %s had before it repeated', (owner) => {
  test('goes away with the one of the series', async () => {
    const tasks = open(owner, { now })
    const id = await withTime(tasks)
    await tasks.setSchedule(id, plan(wednesday, daily))
    expect(await detailsOf(tasks, id)).toMatchObject({ plannedTime: null })
    await tasks.setSchedule(id, plan(wednesday, daily, 600))
    await tasks.setSchedule(id, plan(wednesday, null, 600))
    await tasks.setSchedule(id, plan(wednesday, null))
    expect(await detailsOf(tasks, id)).toMatchObject({ plannedTime: null, series: null })
  })

  test('comes back with the date an undo returns', async () => {
    const tasks = open(owner, { now })
    await addSeries(tasks, 'Прогулка', { day: monday, repeat: daily, plannedTime: 540 })
    const { id } = await at(tasks, wednesday)
    await tasks.setSchedule(id, plan(wednesday, null, 540))
    await tasks.setSchedule(id, plan(null, null))
    expect(await detailsOf(tasks, id)).toMatchObject({ scheduledOn: null, plannedTime: null })
    await tasks.undoMove({ occurrence: id, from: wednesday, to: null })
    expect(await detailsOf(tasks, id)).toMatchObject({ scheduledOn: wednesday, plannedTime: 540 })
  })
})

test('Focus takes a week and no date of a task that had a time', async () => {
  const { mac, phone, both, isSettled } = devices()
  const week = await withTime(mac, daily)
  await both()
  await mac.setSchedule(week, plan(wednesday, weekly, 540))
  const plain = await withTime(mac, weekly)
  const undated = await withTime(mac, daily)
  await mac.setSchedule(undated, plan(wednesday, null, 540))
  await mac.setSchedule(undated, plan(null, null))
  await both()
  for (const tasks of [mac, phone]) {
    for (const id of [week, plain, undated]) await isSettled(tasks, id)
    for (const id of [week, plain])
      expect(await detailsOf(tasks, id)).toMatchObject({
        scheduledOn: null,
        plannedTime: 540,
        series: { period: 'week' },
      })
    expect(await detailsOf(tasks, undated)).toMatchObject({ scheduledOn: null, series: null })
  }
})

test('a rule in conflict takes no day with it from the other device', async () => {
  const { focus, mac, phone, both, isSettled } = devices()
  // One that ended, now a one-off task of January; one that repeats; and one that does not yet.
  await addSeries(mac, 'Прогулка', { day: monday, repeat: daily })
  const { id: ended } = await at(mac, wednesday)
  await mac.setSchedule(ended, plan(wednesday, null))
  await mac.setSchedule(ended, plan(january, null))
  const repeating = await withTime(mac)
  const { id: plain } = await mac.createTask({ title: 'Отчёт', day: wednesday })
  await both()
  await at(phone, wednesday)
  await mac.setSchedule(ended, plan(january, null, 600))
  await mac.setSchedule(repeating, plan(wednesday, null, 540))
  await mac.setSchedule(plain, plan(wednesday, daily))
  await sync(mac, focus)
  await phone.setSchedule(ended, plan(january, weekly))
  await phone.setSchedule(repeating, plan(wednesday, weekly, 540))
  await phone.setSchedule(plain, plan(wednesday, weekly))
  await both()
  for (const [id, day] of [
    [ended, january],
    [repeating, wednesday],
    [plain, wednesday],
  ] as const) {
    expect(await detailsOf(mac, id)).toMatchObject({ scheduledOn: day })
    await isSettled(mac, id)
    // The phone keeps its rule and tells; nothing waits for ever.
    const { deliveries } = (await detailsOf(phone, id))!
    expect(deliveries.recurrence).toMatchObject({ state: 'conflict' })
    expect(deliveries.schedule).toEqual({ state: 'confirmed' })
  }
  // The day still changes there, and arrives.
  await phone.setSchedule(plain, plan(friday, weekly))
  await both()
  expect(await detailsOf(mac, plain)).toMatchObject({ scheduledOn: friday })
})

test('a day changed again before Focus answered a rule in conflict still arrives', async () => {
  const { focus, mac, phone, both } = devices()
  const { id } = await mac.createTask({ title: 'Отчёт', day: wednesday })
  await both()
  await mac.setSchedule(id, plan(wednesday, daily))
  await sync(mac, focus)
  focus.online = false
  await phone.setSchedule(id, plan(wednesday, weekly))
  await phone.setSchedule(id, plan(friday, weekly))
  focus.online = true
  await both()
  expect(await detailsOf(mac, id)).toMatchObject({ scheduledOn: friday })
  expect((await detailsOf(phone, id))!.deliveries.schedule).toEqual({ state: 'confirmed' })
})

test.each([
  ['another time keeps the end', plan(wednesday, daily, 540), 'confirmed', [540, 540]],
  // It would begin the series again, which the user did not see.
  ['another repeat conflicts with it', plan(wednesday, weekly), 'conflict', [null, null]],
])('a series ended while «Расписание» of an earlier day was open: %s', async (...row) => {
  const [, chosen, state, times] = row
  const { mac, phone, both } = devices()
  await addSeries(mac, 'Прогулка', { day: monday, repeat: daily })
  await both()
  const { id } = await at(phone, wednesday)
  const { revisions, series } = (await detailsOf(phone, id))!
  const opened = { schedule: plan(wednesday, daily), revisions, series }
  await mac.setSchedule((await at(mac, friday)).id, plan(friday, null))
  await both()
  const now = (await detailsOf(phone, id))!
  const current = { schedule: plan(wednesday, daily), series: now.series, ended: now.ended }
  const { schedule, basedOn } = scheduleToApply(chosen, opened, current)
  await phone.setSchedule(id, schedule, basedOn)
  await both()
  expect((await detailsOf(phone, id))!.deliveries.recurrence).toMatchObject({ state })
  const kept = await periodOf(mac, wednesday, '2026-12-29')
  expect(daysOf(kept)).toEqual([wednesday, '2026-12-24', friday])
  expect(kept.slice(0, 2).map(({ plannedTime }) => plannedTime)).toEqual(times)
})

test('a week moved away while another device made it repeat again takes its mark', async () => {
  const { focus, mac, phone, both } = devices()
  const { id } = await addSeries(mac, 'Итоги', { day: monday, repeat: weekly })
  await mac.setSchedule(id, plan(null, null))
  await both()
  await phone.setSchedule(id, plan(wednesday, weekly))
  await sync(phone, focus)
  await mac.setSchedule(id, plan(january, null))
  await both()
  expect(await detailsOf(mac, id)).toMatchObject({
    scheduledOn: january,
    deliveries: { schedule: { state: 'conflict', group: 'schedule' } },
  })
  await mac.setCompleted(id, true)
  await both()
  expect(await detailsOf(phone, id)).toMatchObject({ completed: true, scheduledOn: null })
  // The day Focus holds ends the conflict.
  await mac.setSchedule(id, plan(null, weekly))
  await both()
  expect((await detailsOf(mac, id))!.delivery).toEqual({ state: 'confirmed' })
})

test('a time does not begin a series again that ended before the day', async () => {
  const tasks = open('guest', { now })
  await addSeries(tasks, 'Прогулка', { day: monday, repeat: daily })
  const { id: later } = await at(tasks, friday)
  await tasks.setCompleted(later, true)
  await tasks.setSchedule((await at(tasks, wednesday)).id, plan(wednesday, null))
  await expect(tasks.setSchedule(later, plan(friday, null, 540))).rejects.toThrow(
    endedSeriesProblem,
  )
  await tasks.setSchedule((await at(tasks, tuesday)).id, plan(tuesday, daily, 540))
  expect(daysOf(await periodOf(tasks, monday, '2026-12-29'))).toEqual([
    monday,
    tuesday,
    wednesday,
    friday + ' ✓',
  ])
  expect((await itemsOf(tasks, wednesday, 'today')).map(repeatOf)).toEqual([null])
  // Another repeat does.
  await tasks.setSchedule((await at(tasks, tuesday)).id, plan(tuesday, { kind: 'weekdays' }, 540))
  expect(daysOf(await periodOf(tasks, '2026-12-28', '2026-12-29'))).toHaveLength(2)
})
