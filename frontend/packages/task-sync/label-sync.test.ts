import { expect, test } from 'vitest'

import type { LabelListItem, TaskDetails, TaskSpace } from '@steady/task-sync'
import { deliveryNote } from '@steady/task-sync/delivery-note'
import { labelDeliveryNote, takesLinks } from '@steady/task-sync/label'
import { device, fakeFocus, sync } from './tooling/test-devices.ts'

const day = '2026-12-23'

/** The first value of a watch that satisfies `expected`. */
function when<T>(
  watch: (listener: (value: T) => void, onError: (error: Error) => void) => () => void,
  expected: (value: T) => boolean = () => true,
) {
  return new Promise<T>((resolve, reject) => {
    const stop = watch((value) => {
      if (!expected(value)) return
      stop()
      resolve(value)
    }, reject)
  })
}
const labelsWhen = (tasks: TaskSpace, expected?: (labels: LabelListItem[]) => boolean) =>
  when<LabelListItem[]>((...on) => tasks.watchLabels(...on), expected)
const detailsWhen = (
  tasks: TaskSpace,
  occurrence: string,
  expected: (details: TaskDetails) => boolean = () => true,
) =>
  when<TaskDetails | null>(
    (...on) => tasks.watchTask(occurrence, ...on),
    (details) => details !== null && expected(details),
  ).then((details) => details!)
const namesOf = async (tasks: TaskSpace, occurrence: string) =>
  (await detailsWhen(tasks, occurrence)).labels.map(({ name }) => name)
const linksIn = (focus: ReturnType<typeof fakeFocus>) =>
  [...focus.rows.values()].filter(({ table }) => table === 'task_labels').length

/** Two devices with the task «Макет» and the label «дизайн», which it does not have. */
async function twoDevices() {
  const focus = fakeFocus()
  const mac = device('mac', focus)
  const phone = device('phone', focus)
  const label = await mac.createLabel({ name: 'дизайн' })
  const task = await mac.createTask({ title: 'Макет', day })
  await sync(mac, focus)
  await sync(phone, focus)
  return { focus, mac, phone, label, task }
}

test('a label and its links reach the other device, and a waiting link is told', async () => {
  const { focus, mac, phone, label, task } = await twoDevices()
  focus.online = false
  await mac.setTaskLabel(task.taskId, label.id, true)
  const waiting = await detailsWhen(mac, task.id)
  expect(waiting.deliveries).toMatchObject({
    labels: { state: 'pending' },
    title: { state: 'confirmed' },
  })
  expect(deliveryNote(waiting.delivery)).toBe('Ожидает отправки')
  focus.online = true
  await sync(mac, focus)
  await sync(phone, focus)
  expect((await detailsWhen(mac, task.id)).delivery).toEqual({ state: 'confirmed' })
  expect(await namesOf(phone, task.id)).toEqual(['дизайн'])
  expect(await labelsWhen(phone)).toMatchObject([
    { ...label, delivery: { state: 'confirmed' }, revisions: { name: 1 } },
  ])
  // Taken away, it waits as well.
  focus.online = false
  await phone.setTaskLabel(task.taskId, label.id, false)
  expect((await detailsWhen(phone, task.id)).delivery).toEqual({ state: 'pending' })
  focus.online = true
  await sync(phone, focus)
  await sync(mac, focus)
  expect(await namesOf(mac, task.id)).toEqual([])
})

test('the same label given to a task on two devices offline is one link', async () => {
  const { focus, mac, phone, label, task } = await twoDevices()
  focus.online = false
  await mac.setTaskLabel(task.taskId, label.id, true)
  await phone.setTaskLabel(task.taskId, label.id, true)
  focus.online = true
  await sync(mac, focus)
  await sync(phone, focus)
  await sync(mac, focus)
  expect(linksIn(focus)).toBe(1)
  for (const tasks of [mac, phone]) {
    expect(await namesOf(tasks, task.id)).toEqual(['дизайн'])
    expect((await detailsWhen(tasks, task.id)).delivery).toEqual({ state: 'confirmed' })
  }
})

test('a label deleted on another device takes no link and holds nothing back', async () => {
  const { focus, mac, phone, label, task } = await twoDevices()
  const deleted = await mac.deleteLabel(label.id)
  await sync(mac, focus)
  // The phone does not know yet.
  await phone.setTaskLabel(task.taskId, label.id, true)
  await phone.renameTask(task.taskId, 'Макет лендинга')
  await sync(phone, focus)
  expect(await labelsWhen(phone)).toEqual([])
  // The refused link is gone, the task is as Focus has it, and so is the next change.
  expect(await detailsWhen(phone, task.id)).toMatchObject({
    title: 'Макет лендинга',
    labels: [],
    delivery: { state: 'confirmed' },
  })
  // It does not come back with the label either.
  await mac.undoDeleteLabel(deleted)
  await sync(mac, focus)
  await sync(phone, focus)
  expect(await labelsWhen(phone)).toHaveLength(1)
  expect(await namesOf(phone, task.id)).toEqual([])
})

test('a link the deleting device did not know waits with the deleted label', async () => {
  const { focus, mac, phone, label, task } = await twoDevices()
  await phone.setTaskLabel(task.taskId, label.id, true)
  await sync(phone, focus)
  const deleted = await mac.deleteLabel(label.id)
  expect(deleted.tasks).toEqual([])
  await sync(mac, focus)
  await sync(phone, focus)
  expect(await namesOf(phone, task.id)).toEqual([])
  await mac.undoDeleteLabel(deleted)
  await sync(mac, focus)
  expect(await namesOf(mac, task.id)).toEqual(['дизайн'])
})

test('the undo of a deletion that is still in the queue brings the same links back', async () => {
  const { focus, mac, phone, label, task } = await twoDevices()
  await mac.setTaskLabel(task.taskId, label.id, true)
  await sync(mac, focus)
  await sync(phone, focus)
  focus.online = false
  await mac.undoDeleteLabel(await mac.deleteLabel(label.id))
  focus.online = true
  await sync(mac, focus)
  await sync(phone, focus)
  for (const tasks of [mac, phone]) {
    expect(await namesOf(tasks, task.id)).toEqual(['дизайн'])
    expect(await labelsWhen(tasks)).toMatchObject([{ delivery: { state: 'confirmed' } }])
  }
})

test('a deletion that meets a restored label gives way to it', async () => {
  const { focus, mac, phone, label } = await twoDevices()
  await mac.undoDeleteLabel(await mac.deleteLabel(label.id))
  await sync(mac, focus)
  await phone.deleteLabel(label.id)
  await sync(phone, focus)
  // Nothing on this device would show the deleted label for a choice, so it is there again.
  expect(await labelsWhen(phone)).toMatchObject([
    { name: 'дизайн', delivery: { state: 'confirmed' } },
  ])
  await phone.deleteLabel(label.id)
  await sync(phone, focus)
  await sync(mac, focus)
  expect(await labelsWhen(mac)).toEqual([])
})

test('a deletion that gives way leaves the label on every task, on both devices', async () => {
  const { focus, mac, phone, label, task } = await twoDevices()
  const other = await mac.createTask({ title: 'Другая', day, labels: [label.id] })
  await mac.setTaskLabel(task.taskId, label.id, true)
  await sync(mac, focus)
  await sync(phone, focus)
  await mac.undoDeleteLabel(await mac.deleteLabel(label.id))
  await sync(mac, focus)
  // The phone has seen neither the deletion nor its undo.
  await phone.deleteLabel(label.id)
  expect(await namesOf(phone, task.id)).toEqual([])
  await sync(phone, focus)
  await sync(mac, focus)
  expect(linksIn(focus)).toBe(2)
  for (const tasks of [mac, phone])
    for (const { id } of [task, other]) expect(await namesOf(tasks, id)).toEqual(['дизайн'])
})

test('a deletion that comes back after its undo gave way takes nothing either', async () => {
  const { focus, mac, phone, label, task } = await twoDevices()
  await mac.setTaskLabel(task.taskId, label.id, true)
  await sync(mac, focus)
  await sync(phone, focus)
  await mac.undoDeleteLabel(await mac.deleteLabel(label.id))
  await sync(mac, focus)
  focus.online = false
  // The second deletion follows the first in the queue, which Focus does not apply.
  await phone.undoDeleteLabel(await phone.deleteLabel(label.id))
  await phone.deleteLabel(label.id)
  focus.online = true
  await sync(phone, focus)
  expect(linksIn(focus)).toBe(1)
  expect(await namesOf(phone, task.id)).toEqual(['дизайн'])
})

test('two names of a label conflict: the local one stays here', async () => {
  const { focus, mac, phone, label, task } = await twoDevices()
  await mac.setTaskLabel(task.taskId, label.id, true)
  await mac.renameLabel(label.id, 'макеты')
  await sync(mac, focus)
  await phone.renameLabel(label.id, 'вёрстка')
  await sync(phone, focus)
  const [shown] = await labelsWhen(phone)
  expect(shown).toMatchObject({ name: 'вёрстка', delivery: { state: 'conflict', group: 'name' } })
  expect(labelDeliveryNote(shown!.delivery)).toBe('Конфликт: на сервере другое название')
  expect(await namesOf(phone, task.id)).toEqual(['вёрстка'])
})

test('a label of more tasks than one request takes is deleted and restored whole', async () => {
  const { focus, mac, phone, label } = await twoDevices()
  const sent: number[] = []
  focus.respond = (operations) => {
    sent.push(operations.length)
    // As Focus answers a longer transaction.
    return operations.length > 100 ? 'invalid' : null
  }
  const created = await Promise.all(
    Array.from({ length: 130 }, (_, index) =>
      mac.createTask({ title: `Задача ${index}`, day, labels: [label.id] }),
    ),
  )
  await sync(mac, focus)
  sent.length = 0
  const deleted = await mac.deleteLabel(label.id)
  await sync(mac, focus)
  // The deletion itself goes first: its links go only if Focus applied it.
  expect(sent).toEqual([1, 100, 30])
  expect(linksIn(focus)).toBe(0)
  await mac.undoDeleteLabel(deleted)
  await sync(mac, focus)
  await sync(phone, focus)
  expect(linksIn(focus)).toBe(created.length)
  expect(await labelsWhen(phone)).toMatchObject([{ delivery: { state: 'confirmed' } }])
}, 30_000)

test('a task whose creation Focus refused keeps its labels until it is discarded', async () => {
  const { focus, mac, label } = await twoDevices()
  focus.respond = () => 'invalid'
  const task = await mac.createTask({ title: 'Отклонённая', day, labels: [label.id] })
  await sync(mac, focus)
  const shown = await detailsWhen(mac, task.id, ({ delivery }) => delivery.state === 'rejected')
  expect(shown).toMatchObject({
    labels: [{ name: 'дизайн' }],
    deliveries: { labels: { state: 'rejected' } },
  })
  await expect(mac.setTaskLabel(task.taskId, label.id, false)).rejects.toThrow('этой задачи')
  await mac.discardRefused(task.taskId)
  expect(await mac.unsentChanges()).toBe(0)
  focus.respond = null
  expect(await mac.deleteLabel(label.id)).toEqual({ label: label.id, tasks: [] })
})

test('a label whose creation Focus refused is not offered, and its name is free', async () => {
  const focus = fakeFocus()
  focus.respond = () => 'invalid'
  const mac = device('mac', focus)
  const refused = await mac.createLabel({ name: 'дизайн' })
  await sync(mac, focus)
  const [shown] = await labelsWhen(mac, ([label]) => label?.delivery.state === 'rejected')
  expect(takesLinks(shown!)).toBe(false)
  focus.respond = null
  const task = await mac.createTask({ title: 'Макет', day, labels: [refused.id] })
  expect(task.labels).toEqual([])
  const design = await mac.createLabel({ name: 'Дизайн' })
  expect(design.id).not.toBe(refused.id)
  await mac.renameLabel(design.id, 'дизайн')
})
