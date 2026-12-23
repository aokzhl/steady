import { expect, test } from 'vitest'

import type { TaskSpace } from '@steady/task-sync'
import { awaitsChoice, deliveryNote } from '@steady/task-sync/delivery-note'
import { newDraft } from '@steady/task-sync/task-draft'
import { device, fakeFocus, sync } from './tooling/test-devices.ts'
import { detailsOf, itemsOf, outline } from './tooling/watches.ts'

const today = '2026-12-23'
const outlineOf = async (tasks: TaskSpace, list: 'all' | 'today' | 'completed' | 'deleted') =>
  outline(await itemsOf(tasks, today, list))

/** Two devices with the task «Макет» and its subtask «Черновик». */
async function twoDevices() {
  const focus = fakeFocus()
  const mac = device('mac', focus)
  const phone = device('phone', focus)
  const parent = await mac.createTask({ title: 'Макет', day: today })
  const child = await mac.addChild(parent.taskId, { title: 'Черновик' })
  const both = async () => {
    await sync(mac, focus)
    await sync(phone, focus)
    await sync(mac, focus)
  }
  await both()
  return { focus, mac, phone, parent, child, both }
}

test('a subtask reaches the other device, and marks of it and of its parent do not meet', async () => {
  const { mac, phone, parent, child, both } = await twoDevices()
  expect(await outlineOf(phone, 'today')).toEqual(['Макет', 'Макет › Черновик'])
  await mac.setCompleted(parent.id, true)
  await phone.setCompleted(child.id, true)
  await both()
  for (const tasks of [mac, phone]) {
    const [item] = await itemsOf(tasks, today, 'completed')
    expect(item).toMatchObject({
      title: 'Макет',
      completed: true,
      delivery: { state: 'confirmed' },
      children: [{ title: 'Черновик', completed: true, delivery: { state: 'confirmed' } }],
    })
  }
})

test('a deletion of the parent takes and brings back what another device added or deleted', async () => {
  const { focus, mac, phone, parent, child, both } = await twoDevices()
  focus.online = false
  // Neither device knows yet what the other one does.
  await mac.deleteTask(parent.taskId)
  await phone.deleteTask(child.taskId)
  const late = await phone.addChild(parent.taskId, { title: 'Ревью' })
  await phone.setNote(late.taskId, 'Позвать Анну')
  focus.online = true
  await both()
  for (const tasks of [mac, phone]) {
    expect(await outlineOf(tasks, 'all')).toEqual([])
    expect((await outlineOf(tasks, 'deleted')).sort()).toEqual([
      'Макет',
      'Макет › Ревью',
      'Макет › Черновик',
    ])
  }
  await mac.restoreTask(parent.taskId)
  await both()
  for (const tasks of [mac, phone]) {
    expect(await outlineOf(tasks, 'all')).toEqual(['Макет', 'Макет › Ревью'])
    expect(await outlineOf(tasks, 'deleted')).toEqual(['Макет › Черновик'])
    expect((await detailsOf(tasks, late.id))!.note).toBe('Позвать Анну')
  }
})

test('an undone creation takes the subtasks of every device, and a refused one stays to be read', async () => {
  const { focus, mac, phone, parent, child, both } = await twoDevices()
  await mac.undoCreation(parent.taskId)
  await sync(mac, focus)
  // The phone does not know yet.
  const late = await phone.addChild(parent.taskId, { title: 'Ревью' })
  await phone.setNote(late.taskId, 'Позвать Анну')
  await both()
  expect(await outlineOf(mac, 'all')).toEqual([])
  expect(await detailsOf(phone, child.id)).toBeNull()
  // Its parent is gone, so it is as a task of its own, which only this device has.
  const [left, ...others] = await itemsOf(phone, today, 'all')
  expect(others).toEqual([])
  expect(left).toMatchObject({ title: 'Ревью', parent: null, scheduledOn: null, project: null })
  expect(deliveryNote(left!.delivery)).toContain('Не отправлено')
  const details = await detailsOf(phone, late.id)
  expect(details!.note).toBe('Позвать Анну')
  expect(awaitsChoice(details!.deliveries.deleted)).toBe(true)
  await phone.discardRefused(late.taskId)
  expect(await outlineOf(phone, 'all')).toEqual([])
})

test('a refused creation keeps its subtasks until it is given up', async () => {
  const focus = fakeFocus()
  focus.respond = () => 'invalid'
  const tasks = device('mac', focus)
  const label = await tasks.createLabel({ name: 'важное' })
  await tasks.saveDraft({
    ...newDraft('today', today),
    title: 'Макет',
    children: [{ id: '1', title: 'Черновик', note: 'Две версии', labels: [label.id] }],
  })
  const parent = await tasks.createTaskFromDraft()
  await sync(tasks, focus)
  const [item] = await itemsOf(tasks, today, 'today')
  expect(item!.children).toMatchObject([{ title: 'Черновик', delivery: { state: 'rejected' } }])
  const child = await detailsOf(tasks, item!.children[0]!.id)
  expect(child).toMatchObject({ note: 'Две версии', parent: { title: 'Макет' } })
  await expect(tasks.addChild(parent.taskId, { title: 'Ревью' })).rejects.toThrow('не принял')
  await tasks.discardRefused(parent.taskId)
  expect(await outlineOf(tasks, 'all')).toEqual([])
  expect(await detailsOf(tasks, child!.id)).toBeNull()
})

test('a conflict of a subtask stays with it under its parent', async () => {
  const { focus, mac, phone, parent, child, both } = await twoDevices()
  await mac.renameTask(child.taskId, 'Черновик Mac')
  await sync(mac, focus)
  await phone.renameTask(child.taskId, 'Черновик телефона')
  await both()
  const [item, ...others] = await itemsOf(phone, today, 'all')
  expect(others).toEqual([])
  expect(item!.children).toMatchObject([
    { title: 'Черновик телефона', delivery: { state: 'conflict', group: 'title' } },
  ])
  // With its parent deleted it is not one deleted by itself.
  await mac.deleteTask(parent.taskId)
  await both()
  expect(await outlineOf(phone, 'deleted')).toEqual(['Макет', 'Макет › Черновик телефона'])
})

test('a done parent stays while this device shows a subtask as open', async () => {
  const { focus, mac, phone, parent, child, both } = await twoDevices()
  await mac.setCompleted(child.id, true)
  await both()
  // The Mac takes the mark away and makes it anew before the phone takes it away.
  await mac.setCompleted(child.id, false)
  await mac.setCompleted(child.id, true)
  await sync(mac, focus)
  await phone.setCompleted(child.id, false)
  await phone.setCompleted(parent.id, true)
  await sync(phone, focus)
  const [item] = await itemsOf(phone, today, 'all')
  expect(item).toMatchObject({
    title: 'Макет',
    completed: true,
    keptForChildren: true,
    children: [{ completed: false, delivery: { state: 'conflict', confirmed: true } }],
  })
})
