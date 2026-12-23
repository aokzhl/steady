import { expect, test } from 'vitest'

import type { ListContext, Repeat, TaskSpace } from '@steady/task-sync'
import { awaitsChoice, deliveryNote } from '@steady/task-sync/delivery-note'
import { createSubtaskKeeper } from '@steady/task-sync/subtask-keeper'
import { seriesChildrenProblem } from '@steady/task-sync/task-refusal'
import { device, fakeFocus, sync } from './tooling/test-devices.ts'
import { addSeries, daysOf, detailsOf, itemsOf, outline } from './tooling/watches.ts'

const today = '2026-12-23'
const daily = { kind: 'daily' } as const
const weekdays = { kind: 'weekdays' } as const

const daysIn = async (tasks: TaskSpace, list: ListContext, day = today) =>
  daysOf(await itemsOf(tasks, day, list))
const only = async (tasks: TaskSpace, list: ListContext, day = today) => {
  const items = await itemsOf(tasks, day, list)
  expect(items).toHaveLength(1)
  return items[0]!
}
const repeated = (day: string, repeat: Repeat) => ({ day, plannedTime: null, repeat })

function devices(name = '') {
  const focus = fakeFocus()
  const mac = device('mac' + name, focus)
  const phone = device('phone' + name, focus)
  /** Both send what they have, the Mac first, and get what Focus holds. */
  const both = async () => {
    focus.online = true
    await sync(mac, focus)
    await sync(phone, focus)
    await sync(mac, focus)
  }
  const occurrences = () =>
    [...focus.rows.values()].filter(({ table }) => table === 'task_occurrences')
  return { focus, mac, phone, both, occurrences }
}

/** Two devices with the series «Прогулка» of every day. */
async function withSeries() {
  const all = devices()
  const series = await addSeries(all.mac, 'Прогулка', { day: today, repeat: daily })
  await all.both()
  return { ...all, series }
}

/** Two devices with the one-off task «Прогулка» of today. */
async function withTask(day = today, name = '') {
  const all = devices(name)
  const task = await all.mac.createTask({ title: 'Прогулка', day })
  await all.both()
  return { ...all, task }
}

test('a mark of a day reaches the same day on the other device', async () => {
  const { mac, phone, series, both, occurrences } = await withSeries()
  const shown = await only(phone, 'today')
  expect(shown).toMatchObject({ id: series.id, delivery: { state: 'confirmed' } })
  await phone.setCompleted(shown.id, true)
  await both()
  const done = await only(mac, 'completed')
  expect(done).toMatchObject({ id: series.id, scheduledOn: today })
  expect(done.delivery).toEqual({ state: 'confirmed' })
  await mac.setCompleted(done.id, false)
  await both()
  expect(await daysIn(phone, 'today')).toEqual([today])
  expect(occurrences()).toHaveLength(1)
})

test('one day marked on both devices offline is one occurrence without a conflict', async () => {
  const { focus, mac, phone, both, occurrences } = await withSeries()
  focus.online = false
  for (const tasks of [mac, phone]) {
    const { id } = await only(tasks, 'today')
    await tasks.setCompleted(id, true)
  }
  // Only the marked day waits.
  expect((await only(mac, 'today')).delivery).toEqual({ state: 'pending' })
  expect((await only(mac, 'tomorrow')).delivery).toEqual({ state: 'confirmed' })
  await both()
  expect(occurrences()).toHaveLength(1)
  for (const tasks of [mac, phone])
    expect(await only(tasks, 'completed')).toMatchObject({
      completed: true,
      delivery: { state: 'confirmed' },
    })
})

test('the first day of a task made repeating, marked on both devices offline, stays one', async () => {
  const { focus, mac, phone, task, both, occurrences } = await withTask()
  await mac.setSchedule(task.id, repeated(today, daily))
  await both()
  focus.online = false
  for (const tasks of [mac, phone]) await tasks.setCompleted((await only(tasks, 'today')).id, true)
  await both()
  expect(occurrences()).toHaveLength(1)
  for (const tasks of [mac, phone])
    expect(await only(tasks, 'today')).toMatchObject({
      completed: true,
      delivery: { state: 'confirmed' },
    })
})

test('a mark and its removal before the first answer are not a conflict with themselves', async () => {
  const { focus, mac, phone, series, both } = await withSeries()
  // Both would send as soon as the network is back: the mark of the phone has to come first.
  await phone.setCompleted(series.id, true)
  await sync(phone, focus)
  focus.online = false
  await mac.setCompleted(series.id, true)
  await mac.setCompleted(series.id, false)
  await both()
  for (const tasks of [mac, phone])
    expect(await only(tasks, 'today')).toMatchObject({
      completed: false,
      delivery: { state: 'confirmed' },
    })
})

test('opposite marks of a day are a conflict that keeps both', async () => {
  const { focus, mac, phone, series, both } = await withSeries()
  await mac.setCompleted(series.id, true)
  await mac.setCompleted(series.id, false)
  await sync(mac, focus)
  // The phone saw neither of them.
  await phone.setCompleted(series.id, true)
  await both()
  expect(await only(phone, 'today')).toMatchObject({
    completed: true,
    delivery: { state: 'conflict', confirmed: false },
  })
  expect(await only(mac, 'today')).toMatchObject({ completed: false })
  // The other days are still marked and sent.
  const { id } = await only(phone, 'tomorrow')
  await phone.setCompleted(id, true)
  await both()
  expect(await daysIn(mac, 'completed')).toEqual(['2026-12-24 ✓'])
})

test('a creation undone on one device takes the marks of the other', async () => {
  const { focus, mac, phone, series, both } = await withSeries()
  focus.online = false
  await phone.setCompleted(series.id, true)
  await mac.undoCreation(series.taskId)
  await both()
  for (const tasks of [mac, phone])
    for (const list of ['all', 'today', 'completed', 'deleted'] as const)
      expect(await daysIn(tasks, list)).toEqual([])
  expect(await detailsOf(phone, series.id)).toBeNull()
})

test('a series Focus refused stays on its device with its marks until it is given up', async () => {
  const focus = fakeFocus()
  focus.respond = () => 'invalid'
  const tasks = device('mac', focus)
  const { id, taskId } = await addSeries(tasks, 'Прогулка', { day: today, repeat: daily })
  await tasks.setNote(taskId, 'Взять воду')
  await tasks.setCompleted(id, true)
  await sync(tasks, focus)
  expect(await daysIn(tasks, 'completed')).toEqual([today + ' ✓'])
  const next = await only(tasks, 'tomorrow')
  expect(deliveryNote(next.delivery)).toContain('Не отправлено')
  const details = await detailsOf(tasks, next.id)
  expect(details).toMatchObject({ title: 'Прогулка', note: 'Взять воду' })
  expect(awaitsChoice(details!.deliveries.deleted)).toBe(true)
  await tasks.discardRefused(taskId)
  for (const list of ['all', 'completed'] as const) expect(await daysIn(tasks, list)).toEqual([])
})

test('two devices make one task repeat differently, and each keeps its own rule', async () => {
  const { focus, mac, phone, task, both } = await withTask()
  await mac.setSchedule(task.id, repeated(today, daily))
  await sync(mac, focus)
  // The phone does not know it yet.
  await phone.setSchedule(task.id, repeated(today, { kind: 'days', days: [1] }))
  await both()
  expect(await daysIn(mac, 'tomorrow')).toEqual(['2026-12-24'])
  expect(await daysIn(phone, 'all')).toEqual(['2026-12-28'])
  const details = await detailsOf(phone, task.id)
  expect(details!.deliveries.recurrence).toEqual({ state: 'conflict', group: 'recurrence' })
  expect(deliveryNote(details!.delivery)).toBe('Конфликт: на сервере другой повтор')
  // Marks go on meanwhile.
  const { id } = await only(phone, 'all')
  await phone.setCompleted(id, true)
  await both()
  expect(await daysIn(mac, 'completed')).toEqual(['2026-12-28 ✓'])
})

test('the time another device set stays with the first day of a rule without one', async () => {
  for (const time of [null, 600]) {
    const { focus, mac, phone, task, both } = await withTask(today, time === null ? 'a' : 'b')
    focus.online = false
    await phone.setSchedule(task.id, { day: today, plannedTime: 540 })
    await mac.setSchedule(task.id, { day: today, plannedTime: time, repeat: daily })
    focus.online = true
    await sync(phone, focus)
    await both()
    // The phone has no conflict to tell: the time of the rule is another field.
    expect(await only(phone, 'today')).toMatchObject({ plannedTime: time ?? 540 })
    expect(await only(phone, 'tomorrow')).toMatchObject({ plannedTime: time })
  }
})

test('two rules from different days leave one occurrence of a day, the one that is done', async () => {
  const friday = '2026-12-25'
  const { focus, mac, phone, task, both } = await withTask()
  await mac.setSchedule(task.id, repeated(friday, daily))
  await sync(mac, focus)
  // The phone, which does not know it, begins today and marks its Friday.
  await phone.setSchedule(task.id, repeated(today, daily))
  const [ofRule] = await itemsOf(phone, friday, 'today')
  await phone.setCompleted(ofRule!.id, true)
  await both()
  // For the Mac Friday is the first day, which has the former occurrence of the task as well.
  expect(await daysIn(mac, 'today', friday)).toEqual([friday + ' ✓'])
  expect(await daysIn(mac, 'all', friday)).toEqual(['2026-12-26'])
  // Unmarked it is the day of the rule again, still one.
  await mac.setCompleted(ofRule!.id, false)
  expect(await daysIn(mac, 'today', friday)).toEqual([friday])
  // Marked in its details, the former one takes its place: the mark is not lost.
  await mac.setCompleted(task.id, true)
  expect((await itemsOf(mac, friday, 'today')).map((item) => [item.id, item.completed])).toEqual([
    [task.id, true],
  ])
  // Something is done with both: both stay.
  await mac.setCompleted(ofRule!.id, true)
  expect(await daysIn(mac, 'today', friday)).toEqual([friday + ' ✓', friday + ' ✓'])
})

test('two devices make one task repeat the same way without a conflict', async () => {
  const { focus, mac, phone, task, both } = await withTask()
  focus.online = false
  for (const tasks of [mac, phone]) await tasks.setSchedule(task.id, repeated(today, weekdays))
  await both()
  for (const tasks of [mac, phone])
    expect(await only(tasks, 'today')).toMatchObject({
      id: task.id,
      delivery: { state: 'confirmed' },
    })
})

test.each(['mac', 'phone'] as const)(
  'a task done or moved while another device makes it repeat keeps both changes, the %s first',
  async (first) => {
    const all = devices()
    const { focus, mac, phone, both } = all
    const done = await mac.createTask({ title: 'Прогулка', day: today })
    const moved = await mac.createTask({ title: 'Отчёт', day: today })
    await both()
    focus.online = false
    await mac.setSchedule(done.id, repeated(today, daily))
    await mac.setSchedule(moved.id, repeated(today, daily))
    await phone.setCompleted(done.id, true)
    await phone.setSchedule(moved.id, { day: '2026-12-25', plannedTime: null })
    focus.online = true
    await sync(all[first], focus)
    await both()
    for (const tasks of [mac, phone]) {
      const titled = async (list: ListContext, day = today) =>
        (await itemsOf(tasks, day, list)).map(
          (item) => `${item.title} ${item.scheduledOn}${item.completed ? ' ✓' : ''}`,
        )
      expect(await titled('completed')).toEqual(['Прогулка 2026-12-23 ✓'])
      expect(await titled('tomorrow')).toEqual(['Прогулка 2026-12-24', 'Отчёт 2026-12-24'])
      // The moved day and the one the rule gives there are two.
      expect(await titled('today', '2026-12-25')).toEqual([
        'Прогулка 2026-12-25',
        'Отчёт 2026-12-25',
        'Отчёт 2026-12-25',
      ])
    }
  },
)

test('a task deleted while another device makes it repeat stays deleted as a series', async () => {
  const { focus, mac, phone, task, both } = await withTask()
  focus.online = false
  await mac.setSchedule(task.id, repeated(today, daily))
  await phone.deleteTask(task.taskId)
  await both()
  for (const tasks of [mac, phone]) {
    expect(await daysIn(tasks, 'all')).toEqual([])
    expect(await daysIn(tasks, 'deleted')).toEqual([today])
  }
  await phone.restoreTask(task.taskId)
  await both()
  expect(await daysIn(mac, 'tomorrow')).toEqual(['2026-12-24'])
})

test('a subtask added while another device makes the task repeat stays with its day', async () => {
  const { focus, mac, phone, task, both } = await withTask('2026-12-26')
  focus.online = false
  // The rule does not give the day of the task, which would leave its occurrence out.
  await mac.setSchedule(task.id, repeated('2026-12-26', weekdays))
  await phone.addChild(task.taskId, { title: 'Взять воду' })
  await both()
  for (const tasks of [mac, phone]) {
    expect(outline(await itemsOf(tasks, '2026-12-26', 'today'))).toEqual([
      'Прогулка',
      'Прогулка › Взять воду',
    ])
    const found = await tasks.searchTasks({
      query: 'воду',
      list: 'today',
      filter: { period: 'all', labels: [], match: 'any' },
      today: '2027-02-01',
      everywhere: true,
    })
    expect(found.total).toBe(1)
  }
})

test('the title typed for a subtask waits when another device makes the task repeat', async () => {
  const { mac, phone, task, both } = await withTask()
  const keeper = createSubtaskKeeper({
    add: (parent, title) => phone.addChild(parent, { title }).then(() => {}),
    hold: () => () => {},
  })
  keeper.change(task.taskId, 'Взять воду')
  await mac.setSchedule(task.id, repeated(today, daily))
  await both()
  await keeper.add(task.taskId).catch(() => {})
  expect(keeper.state(task.taskId)).toMatchObject({ text: 'Взять воду' })
  expect(JSON.stringify(keeper.state(task.taskId))).toContain(seriesChildrenProblem)
})
