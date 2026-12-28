import assert from 'node:assert/strict'

import type { TaskListItem, TaskOccurrence } from '../../index.ts'
import { legacyTaskSchema } from '../legacy-client.ts'
import type { Devices } from './devices.ts'
import { powerSyncMoment, waitFor, listed, delivered } from './shown.ts'
import { accountA, day, focusSql } from './stand.ts'

/**
 * A client of the previous schema marks a task of the new one and loses it while it is deleted, a deletion
 * joins a title of another device, a deletion against a restoration conflicts.
 */
export async function deletion(at: Devices) {
  const { link, macA, phoneA } = at

  const undated = await macA.createTask({ title: 'Без даты для прежней версии', day: null })
  await delivered(macA)
  // A client with the schema of the previous version lists a task for today that the new Mac
  // creates, and its mark of that task reaches the Mac.
  const legacyDevice = at.device('legacy')
  assert.equal((await legacyDevice.session.signIn(accountA))?.id, accountA.id)
  const legacy = legacyDevice.openEarlier(legacyTaskSchema)
  const forLegacy = await macA.createTask({ title: 'Для прежней версии', day })
  const legacyListed = await waitFor(async () =>
    (await legacy.list(day)).find((task) => task.id === forLegacy.id),
  )
  // It has the undated task too and lists it on no day.
  assert.equal(
    (await legacy.list(day)).some((task) => task.id === undated.id),
    false,
  )
  assert.deepEqual(legacyListed, {
    id: forLegacy.id,
    title: 'Для прежней версии',
    completed: false,
  })
  await legacy.mark(forLegacy.id, true)
  await waitFor(async () => (await legacy.unsent()) === 0)
  await macA.until((list) =>
    list.some(
      (task) => task.id === forLegacy.id && task.completed && task.delivery.state === 'confirmed',
    ),
  )
  assert.equal(
    focusSql(`SELECT completed_at IS NOT NULL FROM task_occurrences WHERE id = '${forLegacy.id}'`),
    't',
  )

  // The Mac deletes the task: it is in «Удалённые» of the iPhone and in no other list, and the
  // client of the previous schema, which does not know about deletion, no longer has it.
  const is = (task: TaskOccurrence) => task.id === forLegacy.id
  const inTrash =
    (state = 'confirmed') =>
    (items: TaskListItem[]) =>
      items.some((task) => is(task) && task.delivery.state === state)
  await phoneA.until((list) => list.some((task) => is(task) && task.completed))
  await macA.deleteTask(forLegacy.taskId)
  const [trashed] = await listed(phoneA, 'deleted', inTrash())
  assert.match(trashed?.deletedAt ?? '', powerSyncMoment)
  await phoneA.until((list) => !list.some(is))
  await macA.until((list) => !list.some(is))
  await listed(macA, 'deleted', inTrash())
  assert.equal((await listed(phoneA, 'completed', () => true)).some(is), false)
  const legacyLists = async () => (await legacy.list(day)).find((task) => task.id === forLegacy.id)
  await waitFor(async () => !(await legacyLists()))
  // Restored on the iPhone, it is back everywhere as it was, on the earlier client too.
  await phoneA.restoreTask(forLegacy.taskId)
  const [back] = (
    await macA.until((list) => list.some((task) => is(task) && task.delivery.state === 'confirmed'))
  ).filter(is)
  assert.deepEqual([back?.completed, back?.deletedAt], [true, null])
  assert.deepEqual(await waitFor(legacyLists), {
    id: forLegacy.id,
    title: 'Для прежней версии',
    completed: true,
  })
  await legacy.close()

  // Deleted on the Mac and renamed on the iPhone before either heard of the other: both stay.
  const deletion = () =>
    focusSql(`SELECT title || ' ' || (deleted_at IS NOT NULL) || ' ' || deleted_revision
      FROM tasks WHERE id = '${forLegacy.taskId}'`)
  await phoneA.until((list) => list.some((task) => is(task) && task.delivery.state === 'confirmed'))
  await link.offline()
  await phoneA.renameTask(forLegacy.taskId, 'Переименована на iPhone')
  await macA.deleteTask(forLegacy.taskId)
  await delivered(macA)
  await link.online()
  for (const tasks of [macA, phoneA])
    await listed(tasks, 'deleted', (items) =>
      items.some((task) => is(task) && task.title === 'Переименована на iPhone'),
    )
  assert.equal(deletion(), 'Переименована на iPhone true 4')
  // Restored on the Mac and, on what it saw before, deleted anew on the iPhone: a conflict,
  // where each device keeps its own.
  await macA.restoreTask(forLegacy.taskId)
  await listed(phoneA, 'today', (items) => items.some(is))
  await link.offline()
  await phoneA.deleteTask(forLegacy.taskId)
  await macA.deleteTask(forLegacy.taskId)
  await macA.restoreTask(forLegacy.taskId)
  await delivered(macA)
  await link.online()
  const conflicting = await listed(phoneA, 'deleted', inTrash('conflict'))
  assert.deepEqual(conflicting.find(is)?.delivery, {
    state: 'conflict',
    group: 'deleted',
    deleted: false,
  })
  await macA.until((list) => list.some(is))
  assert.equal(deletion(), 'Переименована на iPhone false 8')
}
