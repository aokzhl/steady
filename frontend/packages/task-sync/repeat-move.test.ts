import { describe, expect, test } from 'vitest'

import type { ListContext, TaskSpace } from '@steady/task-sync'
import {
  movedElsewhereProblem,
  movedMeanwhileProblem,
  seriesDayProblem,
} from '@steady/task-sync/task-refusal'
import { device, fakeFocus, sync } from './tooling/test-devices.ts'
import { accountA, testSpaces } from './tooling/test-spaces.ts'
import { addSeries, daysOf, detailsOf, itemsOf, periodOf } from './tooling/watches.ts'

const { open, closeAll, databaseOf } = testSpaces()
// A Wednesday.
const today = '2026-12-23'
const tomorrow = '2026-12-24'
const friday = '2026-12-25'
const daily = { kind: 'daily' } as const

const daysIn = async (tasks: TaskSpace, list: ListContext, day = today) =>
  daysOf(await itemsOf(tasks, day, list))
const move = (tasks: TaskSpace, occurrence: string, day: string, plannedTime = null as null) =>
  tasks.setSchedule(occurrence, { day, plannedTime, repeat: daily })
const rowsOf = (tasks: TaskSpace) =>
  databaseOf(tasks).getAll<Record<string, unknown>>('SELECT * FROM task_occurrences')

describe.each(['guest', accountA])('a moved day of a series of %s', (owner) => {
  test('shows on its new day only, with its id, and the others stay', async () => {
    const tasks = open(owner)
    const { id } = await addSeries(tasks, 'Прогулка', { day: today, repeat: daily })
    await move(tasks, id, friday)
    const expected = {
      today: [],
      tomorrow: [tomorrow],
      // The nearest day, and the one the user moved here.
      next7: [tomorrow, friday],
      all: [tomorrow],
    }
    const lists = async (from: TaskSpace) =>
      Object.fromEntries(
        await Promise.all(
          Object.keys(expected).map(async (list) => [list, await daysIn(from, list as 'all')]),
        ),
      )
    expect(await lists(tasks)).toEqual(expected)
    await closeAll()
    const reopened = open(owner)
    expect(await lists(reopened)).toEqual(expected)
    expect(await rowsOf(reopened)).toMatchObject([
      { id, source_on: today, scheduled_on: friday, completed: 0 },
    ])
    expect(await detailsOf(reopened, id)).toMatchObject({
      scheduledOn: friday,
      series: { on: today },
    })
    // Moved to a day that is over, it is no debt either.
    expect(await daysIn(reopened, 'today', '2026-12-28')).toEqual(['2026-12-28'])
  })

  test('beside the one of the rule there are two, each with its mark', async () => {
    const tasks = open(owner)
    const { id } = await addSeries(tasks, 'Прогулка', { day: today, repeat: daily })
    await move(tasks, id, tomorrow)
    const both = await itemsOf(tasks, today, 'tomorrow')
    expect(both.map(({ series }) => series!.on)).toEqual(expect.arrayContaining([today, tomorrow]))
    await tasks.setCompleted(id, true)
    const marked = await itemsOf(tasks, today, 'tomorrow')
    expect(marked.find((item) => item.id === id)!.completed).toBe(true)
    expect(marked.find((item) => item.id !== id)!.completed).toBe(false)
    expect(await daysIn(tasks, 'completed')).toEqual([tomorrow + ' ✓'])
  })

  test('keeps the mark and its moment', async () => {
    const tasks = open(owner)
    const { id } = await addSeries(tasks, 'Прогулка', { day: today, repeat: daily })
    await tasks.setCompleted(id, true)
    const { completedAt } = (await detailsOf(tasks, id))!
    await move(tasks, id, friday)
    expect(await detailsOf(tasks, id)).toMatchObject({ completed: true, completedAt })
    expect(await daysIn(tasks, 'today')).toEqual([])
    expect(await rowsOf(tasks)).toHaveLength(1)
  })

  test('undone, follows the rule again', async () => {
    const tasks = open(owner)
    const { id } = await addSeries(tasks, 'Прогулка', { day: today, repeat: daily })
    await move(tasks, id, friday)
    const moved = { occurrence: id, from: today, to: friday }
    await tasks.undoMove(moved)
    expect(await daysIn(tasks, 'next7')).toEqual([today])
    expect(daysOf(await periodOf(tasks, today, friday))).toEqual([today, tomorrow, friday])
    // A missed day of the rule again: it is nowhere the next day.
    expect(await daysIn(tasks, 'all', tomorrow)).toEqual([tomorrow])
    // Pressed twice, or after the day was changed by other means, it changes nothing.
    await expect(tasks.undoMove(moved)).rejects.toThrow(movedElsewhereProblem)
    expect(await daysIn(tasks, 'today')).toEqual([today])
  })

  test('its undo returns it to the day it was moved from, not to the one of the rule', async () => {
    const tasks = open(owner)
    const { id } = await addSeries(tasks, 'Прогулка', { day: today, repeat: daily })
    await move(tasks, id, tomorrow)
    await move(tasks, id, friday)
    await tasks.undoMove({ occurrence: id, from: tomorrow, to: friday })
    expect(await detailsOf(tasks, id)).toMatchObject({ scheduledOn: tomorrow })
  })

  test('always has a day, and the same one is no change', async () => {
    const tasks = open(owner)
    const { id, taskId } = await addSeries(tasks, 'Прогулка', { day: today, repeat: daily })
    await expect(tasks.setSchedule(id, { day: null, plannedTime: null })).rejects.toThrow(
      seriesDayProblem,
    )
    await tasks.setSchedule(id, { day: today, plannedTime: null })
    expect(await rowsOf(tasks)).toEqual([])
    await tasks.deleteTask(taskId)
    await expect(move(tasks, id, friday)).rejects.toThrow('удалена')
  })

  test('also the first one, which the task had before it became a series', async () => {
    const tasks = open(owner)
    const { id } = await tasks.createTask({ title: 'Прогулка', day: today })
    await tasks.setSchedule(id, { day: today, plannedTime: null, repeat: daily })
    await move(tasks, id, friday)
    expect(await daysIn(tasks, 'today')).toEqual([])
    expect(daysOf(await periodOf(tasks, today, friday))).toEqual([tomorrow, friday, friday])
    await tasks.undoMove({ occurrence: id, from: today, to: friday })
    expect(await daysIn(tasks, 'today')).toEqual([today])
    expect(await rowsOf(tasks)).toHaveLength(1)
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
  const { id } = await addSeries(mac, 'Прогулка', { day: today, repeat: daily })
  await both()
  // The phone knows the day by its list.
  expect((await itemsOf(phone, today, 'today')).map((item) => item.id)).toEqual([id])
  return { focus, mac, phone, both, id }
}

test('a move and a mark of one day from two devices are both kept', async () => {
  const { focus, mac, phone, both, id } = await twoDevices()
  focus.online = false
  await mac.setSchedule(id, { day: friday, plannedTime: null })
  await phone.setCompleted(id, true)
  await both()
  for (const tasks of [mac, phone]) {
    expect(await detailsOf(tasks, id)).toMatchObject({
      scheduledOn: friday,
      completed: true,
      delivery: { state: 'confirmed' },
    })
    expect(await daysIn(tasks, 'today')).toEqual([])
  }
})

test('two moves of one day conflict, and the later device keeps its own', async () => {
  const { focus, mac, phone, both, id } = await twoDevices()
  await mac.setSchedule(id, { day: friday, plannedTime: null })
  await sync(mac, focus)
  // The phone does not know of it.
  await phone.setSchedule(id, { day: tomorrow, plannedTime: null })
  await both()
  expect(await detailsOf(mac, id)).toMatchObject({ scheduledOn: friday })
  expect(await detailsOf(phone, id)).toMatchObject({
    scheduledOn: tomorrow,
    delivery: { state: 'conflict', group: 'schedule' },
  })
  // It is still marked, and the mark arrives.
  await phone.setCompleted(id, true)
  await both()
  expect(await detailsOf(mac, id)).toMatchObject({ scheduledOn: friday, completed: true })
})

test('an undo does not take back what another device chose meanwhile', async () => {
  const { focus, mac, phone, both, id } = await twoDevices()
  await mac.setSchedule(id, { day: friday, plannedTime: null })
  await both()
  await phone.setSchedule(id, { day: tomorrow, plannedTime: null })
  await sync(phone, focus)
  await sync(mac, focus)
  await expect(mac.undoMove({ occurrence: id, from: today, to: friday })).rejects.toThrow(
    movedElsewhereProblem,
  )
  expect(await detailsOf(mac, id)).toMatchObject({ scheduledOn: tomorrow })
})

test('a move undone before Focus answered leaves no conflict', async () => {
  const { focus, mac, phone, both, id } = await twoDevices()
  focus.online = false
  await mac.setSchedule(id, { day: friday, plannedTime: null })
  await mac.undoMove({ occurrence: id, from: today, to: friday })
  await both()
  for (const tasks of [mac, phone])
    expect(await itemsOf(tasks, today, 'today')).toMatchObject([
      { id, scheduledOn: today, delivery: { state: 'confirmed' } },
    ])
})

test('a move in conflict is undone on its device alone, and the other one keeps its day', async () => {
  const { focus, mac, phone, both, id } = await twoDevices()
  await mac.setSchedule(id, { day: friday, plannedTime: null })
  await sync(mac, focus)
  await phone.setSchedule(id, { day: tomorrow, plannedTime: null })
  await both()
  await phone.undoMove({ occurrence: id, from: today, to: tomorrow })
  await both()
  // It is still another day than the one Focus holds, which the user has not chosen over it.
  expect(await detailsOf(phone, id)).toMatchObject({
    scheduledOn: today,
    delivery: { state: 'conflict', group: 'schedule' },
  })
  expect(await detailsOf(mac, id)).toMatchObject({ scheduledOn: friday })
  // Moved to the day Focus holds, there is nothing to choose.
  await phone.setSchedule(id, { day: friday, plannedTime: null })
  await both()
  expect(await detailsOf(phone, id)).toMatchObject({ delivery: { state: 'confirmed' } })
})

describe('a move of what another device changed meanwhile', () => {
  const move = { from: today, to: friday }

  test.each([
    { name: 'known here', known: true },
    { name: 'not known here yet', known: false },
  ])('keeps the time of the series, $name, and is no change of its rule', async ({ known }) => {
    const { focus, mac, phone, both, id } = await twoDevices()
    if (!known) focus.online = false
    await phone.setSchedule(id, { day: today, plannedTime: 600, repeat: daily })
    if (known) await both()
    await mac.moveTask({ occurrence: id, ...move })
    await both()
    for (const tasks of [mac, phone])
      expect(await detailsOf(tasks, id)).toMatchObject({
        scheduledOn: friday,
        plannedTime: 600,
        delivery: { state: 'confirmed' },
      })
    // The creation and the change of the phone.
    const rules = focus.received.filter((each) => 'data' in each && 'recurrence' in each.data)
    expect(rules).toHaveLength(2)
  })

  test('keeps the time of a one-off task and does not go over another day of it', async () => {
    const { focus, mac, phone, both } = await twoDevices()
    const { id } = await mac.createTask({ title: 'Врач', day: today })
    await both()
    await phone.setSchedule(id, { day: today, plannedTime: 600 })
    await both()
    await mac.moveTask({ occurrence: id, ...move })
    await both()
    expect(await detailsOf(phone, id)).toMatchObject({ scheduledOn: friday, plannedTime: 600 })
    // The day the user drags it from is not its day any more.
    await expect(mac.moveTask({ occurrence: id, ...move })).rejects.toThrow(movedMeanwhileProblem)
    // The phone has chosen a day this device does not know of yet.
    await phone.moveTask({ occurrence: id, from: friday, to: tomorrow })
    await sync(phone, focus)
    await mac.moveTask({ occurrence: id, from: friday, to: today })
    await both()
    expect(await detailsOf(phone, id)).toMatchObject({ scheduledOn: tomorrow, plannedTime: 600 })
    expect(await detailsOf(mac, id)).toMatchObject({
      delivery: { state: 'conflict', group: 'schedule' },
    })
  })
})
