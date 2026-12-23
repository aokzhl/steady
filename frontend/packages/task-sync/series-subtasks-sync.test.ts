import { randomUUID } from 'node:crypto'
import { expect, test } from 'vitest'

import type { Repeat, TaskSpace } from '@steady/task-sync'
import { awaitsChoice, deliveryNote } from '@steady/task-sync/delivery-note'
import { childOccurrenceId } from './model/derived-id.ts'
import { device, fakeFocus, sync } from './tooling/test-devices.ts'
import { addSeries, detailsOf, itemsOf, outline, periodOf } from './tooling/watches.ts'

// The current day of the devices is the one of their clock: subtasks are of the days from it on.
const day = (count: number) => {
  const at = new Date()
  at.setDate(at.getDate() + count)
  return at.toLocaleDateString('sv-SE')
}
const [today, tomorrow, later] = [day(0), day(1), day(3)] as [string, string, string]
const daily = { kind: 'daily' } as const
/** Every day of the week but the one of `except`. */
const allBut = (except: string) => {
  const own = new Date(except + 'T00:00:00Z').getUTCDay() || 7
  return { kind: 'days', days: [1, 2, 3, 4, 5, 6, 7].filter((each) => each !== own) } as const
}
const at = async (tasks: TaskSpace, on: string) => (await periodOf(tasks, on, on))[0]
const stepOf = async (tasks: TaskSpace, on: string, index = 0) =>
  (await at(tasks, on))!.children[index]!
const step = (title: string) => ({ id: randomUUID(), title, note: null, labels: [] })

/** Two devices with «Прогулка» of every day, which has the subtasks «Вода» and «Плед». */
async function twoDevices(repeat: Repeat = daily) {
  const focus = fakeFocus()
  const mac = device('mac', focus)
  const phone = device('phone', focus)
  const series = await addSeries(mac, 'Прогулка', {
    day: today,
    repeat,
    children: [step('Вода'), step('Плед')],
  })
  const both = async () => {
    focus.online = true
    await sync(mac, focus)
    await sync(phone, focus)
    await sync(mac, focus)
  }
  await both()
  const rowsOfStep = (task: string) =>
    [...focus.rows.entries()].filter(([, { values }]) => values.task_id === task)
  return { focus, mac, phone, series, both, rowsOfStep }
}

test('a subtask marked for one day on two devices offline is one occurrence', async () => {
  const { focus, mac, phone, both, rowsOfStep } = await twoDevices()
  focus.online = false
  const { id, taskId } = await stepOf(mac, tomorrow)
  expect((await stepOf(phone, tomorrow)).id).toBe(id)
  await mac.setCompleted(id, true)
  await phone.setCompleted(id, true)
  // Only this day waits, not the subtask with its other days.
  expect((await stepOf(mac, tomorrow)).delivery).toEqual({ state: 'pending' })
  expect((await stepOf(mac, later)).delivery).toEqual({ state: 'confirmed' })
  await both()
  for (const tasks of [mac, phone]) {
    expect(await stepOf(tasks, tomorrow)).toMatchObject({
      id,
      completed: true,
      delivery: { state: 'confirmed' },
    })
    expect(await stepOf(tasks, today)).toMatchObject({ completed: false })
  }
  const { id: parent } = (await at(mac, tomorrow))!
  expect(id).toBe(childOccurrenceId(taskId, parent))
  // Besides the one of the day it was added on.
  expect(rowsOfStep(taskId).map(([row]) => row)).toHaveLength(2)
})

test('opposite marks of a subtask for one day conflict, and the local one stays', async () => {
  const { focus, mac, phone, both } = await twoDevices()
  const { id } = await stepOf(mac, tomorrow)
  await mac.setCompleted(id, true)
  await mac.setCompleted(id, false)
  await sync(mac, focus)
  await phone.setCompleted(id, true)
  await both()
  expect(await stepOf(mac, tomorrow)).toMatchObject({ completed: false })
  expect(await stepOf(phone, tomorrow)).toMatchObject({
    completed: true,
    delivery: { state: 'conflict', confirmed: false },
  })
  expect((await stepOf(phone, later)).delivery).toEqual({ state: 'confirmed' })
})

test('marks of a subtask and of its day, and a move of the day, join in either order', async () => {
  const { focus, mac, phone, both } = await twoDevices()
  const [first, second] = [(await at(mac, tomorrow))!, (await at(mac, day(2)))!]
  focus.online = false
  await mac.setSchedule(first.id, { day: later, plannedTime: null })
  await phone.setCompleted(first.children[0]!.id, true)
  await mac.setCompleted(second.children[1]!.id, true)
  await phone.setCompleted(second.id, true)
  await both()
  for (const tasks of [mac, phone]) {
    expect(await detailsOf(tasks, first.id)).toMatchObject({
      scheduledOn: later,
      completed: false,
      delivery: { state: 'confirmed' },
      children: [{ completed: true, scheduledOn: later }, { completed: false }],
    })
    expect(await detailsOf(tasks, second.id)).toMatchObject({
      completed: true,
      children: [{ completed: false }, { completed: true }],
    })
  }
})

test('a mark made while another device changes the rule keeps its day', async () => {
  const { focus, mac, phone, both } = await twoDevices()
  const { id } = await stepOf(phone, tomorrow)
  focus.online = false
  const repeat = allBut(tomorrow)
  await mac.setSchedule((await at(mac, today))!.id, { day: today, plannedTime: null, repeat })
  expect(await at(mac, tomorrow)).toBeUndefined()
  await phone.setCompleted(id, true)
  await both()
  for (const tasks of [mac, phone])
    expect(await stepOf(tasks, tomorrow)).toMatchObject({ id, completed: true })
  // Taken back, it leaves the day to the rule.
  await phone.setCompleted(id, false)
  await both()
  expect(await at(mac, tomorrow)).toBeUndefined()
})

test('a subtask added or deleted while another device marks the day and the subtask', async () => {
  const { focus, mac, phone, series, both } = await twoDevices()
  const current = (await at(mac, today))!
  const [water, blanket] = [current.children[0]!, current.children[1]!]
  focus.online = false
  await phone.setCompleted(current.id, true)
  await phone.setCompleted(water.id, true)
  await mac.deleteTask(water.taskId)
  const added = await mac.addChild(series.taskId, { title: 'Мяч' })
  await both()
  for (const tasks of [mac, phone]) {
    // The Mac did not know that the day was done, and what it added there is not lost.
    expect(await at(tasks, today)).toMatchObject({
      completed: true,
      children: [{ id: blanket.id }, { id: added.id, completed: false }],
    })
    expect((await at(tasks, tomorrow))!.children.map(({ title }) => title)).toEqual(['Плед', 'Мяч'])
    expect(outline(await itemsOf(tasks, today, 'deleted'))).toEqual(['Прогулка › Вода'])
  }
  await phone.restoreTask(water.taskId)
  await both()
  expect(await stepOf(mac, today)).toMatchObject({ title: 'Вода', completed: true })
})

test('a deletion of the series brings back the marks another device made meanwhile', async () => {
  const { focus, mac, phone, series, both } = await twoDevices()
  const { id } = await stepOf(phone, tomorrow)
  focus.online = false
  await mac.deleteTask(series.taskId)
  await phone.setCompleted(id, true)
  await both()
  for (const tasks of [mac, phone]) {
    expect(await itemsOf(tasks, today, 'all')).toEqual([])
    expect(await itemsOf(tasks, today, 'deleted')).toHaveLength(1)
  }
  await phone.restoreTask(series.taskId)
  await both()
  for (const tasks of [mac, phone])
    expect(await stepOf(tasks, tomorrow)).toMatchObject({ id, completed: true })
})

test('an undone creation takes the marks of every device, and leaves what was typed there', async () => {
  const { focus, mac, phone, series, both } = await twoDevices()
  const { id } = await stepOf(phone, tomorrow)
  focus.online = false
  await mac.undoCreation(series.taskId)
  await phone.setCompleted(id, true)
  const late = await phone.addChild(series.taskId, { title: 'Мяч' })
  await phone.setNote(late.taskId, 'Синий')
  await both()
  expect(await itemsOf(mac, today, 'all')).toEqual([])
  expect(focus.rows.size).toBe(0)
  // The mark has nothing to be of any more. The subtask is as a task of its own, only here.
  const [left, ...others] = await itemsOf(phone, today, 'all')
  expect(others).toEqual([])
  expect(left).toMatchObject({ title: 'Мяч', parent: null, series: null })
  expect(deliveryNote(left!.delivery)).toContain('Не отправлено')
  const details = await detailsOf(phone, late.id)
  expect(details!.note).toBe('Синий')
  expect(awaitsChoice(details!.deliveries.deleted)).toBe(true)
  await phone.discardRefused(late.taskId)
  expect(await itemsOf(phone, today, 'all')).toEqual([])
})

test('subtasks marked while another device makes their task repeat stay with the first day', async () => {
  const focus = fakeFocus()
  const mac = device('mac', focus)
  const phone = device('phone', focus)
  const both = async () => {
    focus.online = true
    await sync(mac, focus)
    await sync(phone, focus)
    await sync(mac, focus)
  }
  const task = await mac.createTask({ title: 'Прогулка', day: today })
  const water = await mac.addChild(task.taskId, { title: 'Вода' })
  await both()
  focus.online = false
  await mac.setSchedule(task.id, { day: today, plannedTime: null, repeat: daily })
  await phone.setCompleted(water.id, true)
  await phone.addChild(task.taskId, { title: 'Плед' })
  await both()
  for (const tasks of [mac, phone]) {
    expect((await at(tasks, today))!.children).toMatchObject([
      { id: water.id, completed: true },
      { title: 'Плед', completed: false },
    ])
    expect((await at(tasks, tomorrow))!.children).toMatchObject([
      { title: 'Вода', completed: false },
      { title: 'Плед', completed: false },
    ])
  }
})

test('the marks for a day two devices began the series on differently are all there', async () => {
  const focus = fakeFocus()
  const mac = device('mac', focus)
  const phone = device('phone', focus)
  const task = await mac.createTask({ title: 'Прогулка', day: tomorrow })
  await mac.addChild(task.taskId, { title: 'Вода' })
  await mac.addChild(task.taskId, { title: 'Плед' })
  await sync(mac, focus)
  await sync(phone, focus)
  focus.online = false
  // On the Mac the day of the task is its first one; on the phone it is a later day of the series.
  await mac.setSchedule(task.id, { day: tomorrow, plannedTime: null, repeat: daily })
  await mac.setCompleted((await stepOf(mac, tomorrow)).id, true)
  await phone.setSchedule(task.id, { day: today, plannedTime: null, repeat: daily })
  await phone.setCompleted((await stepOf(phone, tomorrow, 1)).id, true)
  focus.online = true
  await sync(phone, focus)
  await sync(mac, focus)
  await sync(phone, focus)
  const marked = async (tasks: TaskSpace) =>
    (await periodOf(tasks, today, later))
      .flatMap(({ children }) => children)
      .filter(({ completed }) => completed)
      .map(({ title }) => title)
      .sort()
  expect(await marked(phone)).toEqual(['Вода', 'Плед'])
  expect(await marked(mac)).toEqual(['Вода', 'Плед'])
})

test('a subtask added on a device stays when another one ends the series with the done day', async () => {
  const { focus, mac, phone, series, both } = await twoDevices()
  const current = (await at(mac, today))!
  focus.online = false
  await mac.setCompleted(current.id, true)
  await mac.setSchedule(current.id, { day: today, plannedTime: null, repeat: null })
  // The phone knows of neither: for it the current day is the one that ended the series.
  await phone.setCompleted((await stepOf(phone, tomorrow)).id, true)
  await phone.setCompleted(current.id, true)
  await phone.addChild(series.taskId, { title: 'Мяч' })
  await both()
  for (const tasks of [mac, phone]) {
    const [last] = await itemsOf(tasks, today, 'all')
    expect(last).toMatchObject({ id: current.id, completed: true, keptForChildren: true })
    expect(last!.children.map(({ title }) => title)).toEqual(['Вода', 'Плед', 'Мяч'])
  }
})

test('a subtask of a week marked on two devices offline is one, and joins a skip and a day', async () => {
  const { focus, mac, phone, both, rowsOfStep } = await twoDevices({ kind: 'weekly' })
  const weekOf = async (tasks: TaskSpace, list: 'today' | 'all') =>
    (await itemsOf(tasks, today, list))[0]!
  const current = await weekOf(mac, 'today')
  const [water, blanket] = [current.children[0]!, current.children[1]!]
  focus.online = false
  await mac.setCompleted(water.id, true)
  await phone.setCompleted(water.id, true)
  await mac.setSchedule(current.id, { day: today, plannedTime: null })
  await both()
  for (const tasks of [mac, phone])
    expect(await weekOf(tasks, 'today')).toMatchObject({
      scheduledOn: today,
      children: [{ id: water.id, completed: true }, { completed: false }],
      delivery: { state: 'confirmed' },
    })
  expect(rowsOfStep(water.taskId)).toHaveLength(1)

  // Skipped on the Mac while the phone marks the other subtask: both stay, and the week can be taken back.
  focus.online = false
  await mac.setSkipped(current.id, true)
  await phone.setCompleted(blanket.id, true)
  await both()
  for (const tasks of [mac, phone]) {
    expect(await detailsOf(tasks, current.id)).toMatchObject({
      skipped: true,
      delivery: { state: 'confirmed' },
      children: [{ completed: true }, { completed: true }],
    })
    // The next week has them open.
    expect((await weekOf(tasks, 'all')).children.map(({ completed }) => completed)).toEqual([
      false,
      false,
    ])
  }
})
