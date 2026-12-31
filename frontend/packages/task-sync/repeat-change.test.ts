import { describe, expect, test } from 'vitest'

import type { ListContext, Repeat, TaskSchedule, TaskSpace } from '@steady/task-sync'
import { isGiven } from './model/series.ts'
import { device, fakeFocus, sync } from './tooling/test-devices.ts'
import { accountA, testSpaces } from './tooling/test-spaces.ts'
import { addSeries, countsOf, daysOf, detailsOf, itemsOf, periodOf } from './tooling/watches.ts'

const { open, closeAll, databaseOf } = testSpaces()
// 21 December 2026 is a Monday.
const [monday, tuesday, wednesday, thursday, friday] = [21, 22, 23, 24, 25].map(
  (date) => `2026-12-${date}`,
) as [string, string, string, string, string]
const nextWednesday = '2026-12-30'
const now = () => new Date(2026, 11, 23, 9)
const daily = { kind: 'daily' } as const
const weekdays = { kind: 'weekdays' } as const
const mondayAndWednesday = { kind: 'days', days: [1, 3] } as const

const daysIn = async (tasks: TaskSpace, list: ListContext, day = wednesday) =>
  daysOf(await itemsOf(tasks, day, list))
const between = async (tasks: TaskSpace, from = monday, through = '2027-01-01') =>
  daysOf(await periodOf(tasks, from, through))
const at = async (tasks: TaskSpace, day: string) => (await periodOf(tasks, day, day))[0]!
const plan = (day: string | null, repeat: Repeat | null, plannedTime: number | null = null) =>
  ({ day, plannedTime, repeat }) satisfies TaskSchedule
const ruleOf = (tasks: TaskSpace) =>
  databaseOf(tasks)
    .get<{ recurrence: string }>('SELECT recurrence FROM tasks')
    .then(({ recurrence }) => JSON.parse(recurrence) as unknown)

describe.each(['guest', accountA])('a series of %s changed from an occurrence on', (owner) => {
  test('keeps the days before by the old rule, and the ids of the ones both give', async () => {
    const tasks = open(owner, { now })
    await addSeries(tasks, 'Прогулка', { day: monday, repeat: weekdays })
    const kept = await at(tasks, nextWednesday)
    await tasks.setCompleted(kept.id, true)
    const changed = await at(tasks, wednesday)
    expect(await tasks.setSchedule(changed.id, plan(wednesday, mondayAndWednesday))).toBeNull()
    const expected = [monday, tuesday, wednesday, '2026-12-28', nextWednesday + ' ✓']
    expect(await between(tasks)).toEqual(expected)
    expect((await at(tasks, nextWednesday)).id).toBe(kept.id)
    expect((await at(tasks, wednesday)).id).toBe(changed.id)
    await closeAll()
    expect(await between(open(owner, { now }))).toEqual(expected)
  })

  test('goes on after its end from a day moved before, and the day it ended with stays', async () => {
    const tasks = open(owner, { now })
    await addSeries(tasks, 'Прогулка', { day: monday, repeat: weekdays })
    const moved = await at(tasks, '2026-12-28')
    await tasks.setSchedule(moved.id, plan('2026-12-31', weekdays))
    await tasks.setSchedule((await at(tasks, thursday)).id, plan(thursday, null))
    expect(await between(tasks)).toEqual([monday, tuesday, wednesday, thursday, '2026-12-31'])
    await tasks.setSchedule(moved.id, plan('2026-12-31', daily))
    // Thursday was still to do: it does not go because the series goes on.
    expect((await between(tasks)).slice(0, 5)).toEqual([
      ...[monday, tuesday, wednesday, thursday, '2026-12-29'],
    ])
    const rule = (await ruleOf(tasks)) as { last?: string }[]
    expect(rule.slice(0, -1).filter(({ last }) => last)).toEqual([])
  })

  test('keeps the done and the moved ones where the new rule gives no day', async () => {
    const tasks = open(owner, { now })
    await addSeries(tasks, 'Прогулка', { day: monday, repeat: daily })
    const done = await at(tasks, thursday)
    await tasks.setCompleted(done.id, true)
    const moved = await at(tasks, friday)
    await tasks.setSchedule(moved.id, plan('2026-12-29', daily))
    const { id } = await at(tasks, wednesday)
    await tasks.setSchedule(id, plan(wednesday, mondayAndWednesday))
    const both = [
      monday,
      tuesday,
      wednesday,
      thursday + ' ✓',
      '2026-12-28',
      '2026-12-29',
      nextWednesday,
    ]
    expect(await between(tasks)).toEqual(both)
    // Without its mark and on its own day they follow the rule again.
    await tasks.setCompleted(done.id, false)
    await tasks.undoMove({ occurrence: moved.id, from: friday, to: '2026-12-29' })
    expect(await between(tasks)).toEqual([monday, tuesday, wednesday, '2026-12-28', nextWednesday])
  })

  test('has another time from the occurrence on', async () => {
    const tasks = open(owner, { now })
    await addSeries(tasks, 'Прогулка', { day: monday, repeat: daily, plannedTime: 540 })
    const { id } = await at(tasks, wednesday)
    await tasks.setSchedule(id, plan(wednesday, daily, 600))
    const times = (await periodOf(tasks, monday, thursday)).map(({ plannedTime }) => plannedTime)
    expect(times).toEqual([540, 540, 600, 600])
    // A client that says nothing of the repeat changes the time alone too.
    await tasks.setSchedule(id, { day: wednesday, plannedTime: null })
    expect((await at(tasks, thursday)).plannedTime).toBeNull()
    expect((await at(tasks, tuesday)).plannedTime).toBe(540)
  })

  test('from the same occurrence again has one change, and none once it is as before', async () => {
    const tasks = open(owner, { now })
    await addSeries(tasks, 'Прогулка', { day: monday, repeat: weekdays })
    const { id } = await at(tasks, wednesday)
    const first = { from: monday, kind: 'weekdays' }
    for (const repeat of [daily, mondayAndWednesday])
      await tasks.setSchedule(id, plan(wednesday, repeat))
    expect(await ruleOf(tasks)).toEqual([first, { from: wednesday, ...mondayAndWednesday }])
    await tasks.setSchedule(id, plan(wednesday, weekdays))
    expect(await ruleOf(tasks)).toEqual([first])
    // From an earlier one it takes the place of the later changes.
    await tasks.setSchedule(id, plan(wednesday, daily))
    await tasks.setSchedule((await at(tasks, tuesday)).id, plan(tuesday, mondayAndWednesday))
    expect(await ruleOf(tasks)).toEqual([first, { from: tuesday, ...mondayAndWednesday }])
  })

  test('goes on with the next day when the new rule does not give this one', async () => {
    const tasks = open(owner, { now })
    await addSeries(tasks, 'Прогулка', { day: monday, repeat: daily })
    const { id } = await at(tasks, wednesday)
    const next = await tasks.setSchedule(id, plan(wednesday, { kind: 'days', days: [5] }))
    expect(next).toMatchObject({ scheduledOn: friday })
    expect(next!.id).toBe((await at(tasks, friday)).id)
    expect(await daysIn(tasks, 'today')).toEqual([])
    // Another day moves this one too, so it stays.
    const moved = await tasks.setSchedule(next!.id, plan(thursday, mondayAndWednesday))
    expect(moved).toBeNull()
    expect(await between(tasks)).toEqual([monday, tuesday, thursday, '2026-12-28', nextWednesday])
  })

  test('and moved at once, its undo goes on with the next day when the rule gives this one no more', async () => {
    const tasks = open(owner, { now })
    await addSeries(tasks, 'Прогулка', { day: monday, repeat: daily })
    const { id } = await at(tasks, wednesday)
    const fridays = { kind: 'days', days: [5] } as const
    await tasks.setSchedule(id, plan(thursday, fridays))
    const next = await tasks.undoMove({ occurrence: id, from: wednesday, to: thursday })
    expect(next).toMatchObject({ scheduledOn: friday })
    expect(await daysIn(tasks, 'all')).toEqual([friday])
    // A day of the rule stays the one to show.
    await tasks.setSchedule(next!.id, plan('2026-12-26', fridays))
    const moved = { occurrence: next!.id, from: friday, to: '2026-12-26' }
    expect(await tasks.undoMove(moved)).toBeNull()
  })

  test('also from the first one, which the task had before it repeated', async () => {
    const tasks = open(owner, { now })
    const { id } = await tasks.createTask({ title: 'Прогулка', day: wednesday })
    await tasks.setSchedule(id, plan(wednesday, daily))
    await tasks.setSchedule(id, plan(wednesday, weekdays, 540))
    expect(await ruleOf(tasks)).toEqual([{ from: wednesday, kind: 'weekdays', time: 540 }])
    expect(await itemsOf(tasks, wednesday, 'today')).toMatchObject([{ id, plannedTime: 540 }])
  })
})

describe.each(['guest', accountA])('a series of %s ended with an occurrence', (owner) => {
  async function ended() {
    const tasks = open(owner, { now })
    await addSeries(tasks, 'Прогулка', { day: monday, repeat: daily, plannedTime: 540 })
    await tasks.setCompleted((await at(tasks, monday)).id, true)
    await tasks.setCompleted((await at(tasks, friday)).id, true)
    const { id, taskId } = await at(tasks, wednesday)
    expect(await tasks.setSchedule(id, plan(wednesday, null, 540))).toBeNull()
    return { tasks, id, taskId }
  }

  test('gives none from then on, and that one is a one-off task', async () => {
    const { tasks, id } = await ended()
    const lists = async (from: TaskSpace) => ({
      period: await between(from),
      today: await daysIn(from, 'today'),
      all: await daysIn(from, 'all'),
      tomorrow: await daysIn(from, 'tomorrow'),
      completed: (await daysIn(from, 'completed')).sort(),
      counts: await countsOf(from, wednesday),
    })
    const expected = {
      // The missed Tuesday stays as it was, and so does what is done.
      period: [monday + ' ✓', tuesday, wednesday, friday + ' ✓'],
      today: [wednesday],
      all: [wednesday],
      tomorrow: [],
      completed: [monday + ' ✓', friday + ' ✓'],
      counts: { all: 1, today: 1, tomorrow: 0, next7: 1, inbox: 1 },
    }
    expect(await lists(tasks)).toEqual(expected)
    expect(await itemsOf(tasks, wednesday, 'today')).toMatchObject([
      { id, plannedTime: 540, series: null, ended: { period: 'day', on: wednesday } },
    ])
    expect(await detailsOf(tasks, id)).toMatchObject({ series: null, plannedTime: 540 })
    await closeAll()
    expect(await lists(open(owner, { now }))).toEqual(expected)
  })

  test('that one is overdue after its day, however late, and is found once', async () => {
    const { tasks, id } = await ended()
    for (const day of ['2026-12-28', '2027-03-01'])
      expect(await itemsOf(tasks, day, 'today')).toMatchObject([
        { id, group: { kind: 'overdue' }, scheduledOn: wednesday },
      ])
    const search = {
      query: 'прогулка',
      list: 'all',
      filter: { period: 'all', labels: [], match: 'any' },
      today: '2027-03-01',
      everywhere: true,
    } as const
    expect((await tasks.searchTasks(search)).results).toMatchObject([{ item: { id } }])
    await tasks.setCompleted(id, true)
    expect(await daysIn(tasks, 'today', '2027-03-01')).toEqual([])
    expect(await daysIn(tasks, 'completed', '2027-03-01')).toHaveLength(3)
  })

  test('that one takes a day, a time and no date as a one-off task', async () => {
    const { tasks, id } = await ended()
    await tasks.setSchedule(id, plan('2027-01-15', null, 600))
    expect(await detailsOf(tasks, id)).toMatchObject({
      scheduledOn: '2027-01-15',
      plannedTime: 600,
    })
    expect(await daysIn(tasks, 'today')).toEqual([])
    await tasks.setSchedule(id, plan(null, null))
    expect(await detailsOf(tasks, id)).toMatchObject({ scheduledOn: null, plannedTime: null })
    expect(await daysIn(tasks, 'all')).toEqual(['null'])
    // The time it had does not come back by itself.
    await tasks.setSchedule(id, plan(thursday, null))
    expect(await detailsOf(tasks, id)).toMatchObject({ scheduledOn: thursday, plannedTime: null })
    expect((await tasks.searchTasks(everywhere('прогулка'))).total).toBe(1)
  })

  test('that one takes subtasks, which repeat with it from then on', async () => {
    const { tasks, id, taskId } = await ended()
    const child = await tasks.addChild(taskId, { title: 'Взять воду' })
    expect(child.parent).toMatchObject({ id })
    expect(await itemsOf(tasks, wednesday, 'today')).toMatchObject([
      { id, children: [{ title: 'Взять воду' }] },
    ])
    await tasks.setSchedule(id, plan(wednesday, daily))
    expect((await at(tasks, thursday)).children).toMatchObject([{ title: 'Взять воду' }])
    expect((await at(tasks, tuesday)).children).toEqual([])
  })

  test('repeats again from the day it has, with nothing in between', async () => {
    const { tasks, id } = await ended()
    expect(await tasks.setSchedule(id, plan(wednesday, daily, 540))).toBeNull()
    expect(await ruleOf(tasks)).toEqual([{ from: monday, kind: 'daily', time: 540 }])
    expect(await between(tasks, wednesday, friday)).toEqual([wednesday, thursday, friday + ' ✓'])
    // Ended again, it goes to the next week and repeats from there: the first one is not there twice.
    await tasks.setSchedule(id, plan(wednesday, null))
    await tasks.setSchedule(id, plan(nextWednesday, null))
    const next = await tasks.setSchedule(id, plan(nextWednesday, weekdays))
    expect(next).toMatchObject({ scheduledOn: nextWednesday })
    expect(await between(tasks)).toEqual([
      monday + ' ✓',
      tuesday,
      friday + ' ✓',
      nextWednesday,
      '2026-12-31',
      '2027-01-01',
    ])
  })

  test('is one row in «Удалённые» and comes back as it was', async () => {
    const { tasks, id, taskId } = await ended()
    await tasks.deleteTask(taskId)
    expect((await itemsOf(tasks, wednesday, 'deleted')).map((item) => item.id)).toEqual([id])
    expect(await daysIn(tasks, 'all')).toEqual([])
    await tasks.restoreTask(taskId)
    expect(await daysIn(tasks, 'today')).toEqual([wednesday])
  })
})

const everywhere = (query: string) =>
  ({
    query,
    list: 'all',
    filter: { period: 'all', labels: [], match: 'any' },
    today: wednesday,
    everywhere: true,
  }) as const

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
  await addSeries(mac, 'Прогулка', { day: monday, repeat: daily })
  await both()
  const { id, taskId } = await at(mac, wednesday)
  await at(phone, wednesday)
  return { focus, mac, phone, both, id, taskId }
}

test('a day marked offline stays when another device changes the series over it', async () => {
  const { focus, mac, phone, both, id } = await twoDevices()
  focus.online = false
  await phone.setCompleted((await at(phone, thursday)).id, true)
  await mac.setSchedule(id, plan(wednesday, mondayAndWednesday))
  await both()
  for (const tasks of [mac, phone])
    expect(await between(tasks, wednesday)).toEqual([
      wednesday,
      thursday + ' ✓',
      '2026-12-28',
      nextWednesday,
    ])
})

test('two changes of one series conflict, and marks go on', async () => {
  const { focus, mac, phone, both, id } = await twoDevices()
  await mac.setSchedule(id, plan(wednesday, null))
  await sync(mac, focus)
  await phone.setSchedule(id, plan(wednesday, weekdays, 540))
  await both()
  expect(await detailsOf(phone, id)).toMatchObject({
    plannedTime: 540,
    deliveries: { recurrence: { state: 'conflict', group: 'recurrence' } },
  })
  expect(await between(phone, wednesday, friday)).toEqual([wednesday, thursday, friday])
  expect(await between(mac, wednesday, friday)).toEqual([wednesday])
  await phone.setCompleted((await at(phone, friday)).id, true)
  await both()
  expect(await between(mac, wednesday, friday)).toEqual([wednesday, friday + ' ✓'])
})

test('the time of one device and the repeat of another opened before it are both kept', async () => {
  const { focus, mac, phone, both, id } = await twoDevices()
  const { revisions } = (await detailsOf(phone, id))!
  await mac.setSchedule(id, plan(wednesday, daily, 540))
  await both()
  // «Расписание» of the phone was open meanwhile: see `scheduleToApply`.
  await phone.setSchedule(id, plan(wednesday, weekdays, 540), { schedule: revisions.schedule })
  await both()
  for (const tasks of [mac, phone])
    expect(await detailsOf(tasks, id)).toMatchObject({
      plannedTime: 540,
      deliveries: { recurrence: { state: 'confirmed' } },
      series: { rule: [{ from: monday }, { from: wednesday, repeat: weekdays, time: 540 }] },
    })
  // A repeat both changed is based on the one it was opened on.
  await mac.setSchedule(id, plan(wednesday, daily, 540))
  await sync(mac, focus)
  await sync(phone, focus)
  await phone.setSchedule(id, plan(wednesday, mondayAndWednesday, 540), revisions)
  await both()
  expect(await detailsOf(phone, id)).toMatchObject({
    deliveries: { recurrence: { state: 'conflict' } },
  })
})

test('a series ended on one device and marked on the other keeps the mark', async () => {
  const { focus, mac, phone, both, id } = await twoDevices()
  focus.online = false
  await mac.setSchedule(id, plan(friday, null))
  await phone.setCompleted(id, true)
  await both()
  for (const tasks of [mac, phone]) {
    expect(await detailsOf(tasks, id)).toMatchObject({
      completed: true,
      scheduledOn: friday,
      series: null,
      delivery: { state: 'confirmed' },
    })
    expect(await daysIn(tasks, 'all')).toEqual([])
  }
})

test('the month marks the days as the series will be', async () => {
  const tasks = open('guest', { now })
  await addSeries(tasks, 'Прогулка', { day: monday, repeat: daily })
  const shown = await at(tasks, wednesday)
  const marked = (repeat: Repeat | null | undefined) =>
    [monday, tuesday, wednesday, thursday, friday].filter((day) =>
      isGiven(day, shown, { day: wednesday, ...(repeat === undefined ? {} : { repeat }) }),
    )
  expect(marked(undefined)).toHaveLength(5)
  expect(marked(mondayAndWednesday)).toEqual([monday, tuesday, wednesday])
  expect(marked(null)).toEqual([monday, tuesday])
})

/** What `focus/task_changes/recurrence.py` asks of a rule. */
function isValid(rule: { from: string; kind: string; time?: number; last?: string }[]) {
  return rule.every(({ from, kind, time, last }, index) => {
    const next = rule[index + 1]
    if (next && (from >= next.from || last)) return false
    return kind === 'none' ? last !== undefined || time === undefined : last === undefined
  })
}

test('whatever is changed in a series, Focus takes its rule and no task to do is lost', async () => {
  const repeats = [daily, weekdays, mondayAndWednesday, { kind: 'weekly' }, null, null] as const
  /** The same numbers each time. */
  const random = (seed: number) => () => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
    return seed / 2_147_483_648
  }
  let resumed = 0
  for (let seed = 1; seed <= 25; seed += 1) {
    const next = random(seed)
    const pick = <T>(from: readonly T[]) => from[Math.floor(next() * from.length)]!
    const tasks = open('guest', { now })
    const { taskId } = await addSeries(tasks, 'Прогулка', {
      day: wednesday,
      repeat: pick(repeats.slice(0, 4))!,
    })
    for (let step = 0; step < 5; step += 1) {
      const all = [
        ...(await periodOf(tasks, wednesday, '2027-01-08')),
        ...(await itemsOf(tasks, wednesday, 'all')),
      ].filter((item) => item.taskId === taskId)
      if (all.length === 0) break
      const item = pick(all)
      const ended = all.filter((each) => each.ended && !each.completed && each.id !== item.id)
      const change = plan(`2026-12-${23 + Math.floor(next() * 8)}`, pick(repeats))
      const refusal = await tasks.setSchedule(item.id, change).then(
        () => null,
        (error: Error) => error,
      )
      const rule = (await ruleOf(tasks)) as Parameters<typeof isValid>[0]
      expect([seed, step, isValid(rule), rule]).toEqual([seed, step, true, rule])
      if (refusal || !change.repeat) continue
      for (const { id } of ended) {
        resumed += 1
        expect([seed, step, (await detailsOf(tasks, id)) !== null]).toEqual([seed, step, true])
      }
    }
    await tasks.deleteTask(taskId)
    await databaseOf(tasks).execute('DELETE FROM tasks')
    await databaseOf(tasks).execute('DELETE FROM task_occurrences')
    await closeAll()
  }
  expect(resumed).toBeGreaterThan(0)
}, 60_000)
