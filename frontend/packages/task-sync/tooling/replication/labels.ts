import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { labelLinkId } from '../../model/derived-id.ts'
import { noFilter } from '../../model/list-filter.ts'
import { schemaBeforeLabels } from '../legacy-client.ts'
import type { Devices, Today } from './devices.ts'
import {
  powerSyncMoment,
  waitFor,
  listed,
  labelsOf,
  shownTask,
  labelNames,
  delivered,
} from './shown.ts'
import { accountA, accountB, day, focusSql } from './stand.ts'

/**
 * Labels with their links and a filter by them travel while B gets none and can take none, a client from
 * before labels renames a labelled task and undoes its own with its link, one label given on two devices is
 * one link, a deletion that gives way to an undo loses no link, a link to a deleted label is refused without
 * holding the queue, and the undo returns the same links.
 */
export async function labels(at: Devices) {
  const { link, macA, phoneA, taskB } = at

  // A label and its links from the Mac are on the iPhone, and its filter finds the task there. B gets
  // neither, and can take neither the label for its task nor its own for a task of A.
  const design = await macA.createLabel({ name: 'дизайн' })
  const urgent = await macA.createLabel({ name: 'важное' })
  const draft = await macA.createTask({ title: 'Макет', day, labels: [design.id, urgent.id] })
  const other = await macA.createTask({ title: 'Иконки', day, labels: [design.id] })
  const third = await macA.createTask({ title: 'Созвон', day })
  const linksOf = (label: string) =>
    focusSql(`SELECT count(*) FROM task_labels WHERE label_id = '${label}'`)
  /** Waits until the task has exactly these labels, and Focus has confirmed it. */
  const labelled = (tasks: Today, id: string, names: string[]) =>
    shownTask(tasks, id, (task) => labelNames(task) === names.join())
  const found = await listed(phoneA, 'all', (items) => items.length === 1, {
    ...noFilter,
    labels: [design.id, urgent.id],
    match: 'all',
  })
  assert.deepEqual(
    [found[0]?.id, found[0]?.labels.map(({ name }) => name)],
    [draft.id, ['дизайн', 'важное']],
  )
  const [onPhoneToo] = await labelsOf(phoneA, (labels) => labels.length === 2)
  assert.match(onPhoneToo?.createdAt ?? '', powerSyncMoment)
  const labelsOfB = at.device('mac-b-labels')
  assert.equal((await labelsOfB.session.signIn(accountB))?.id, accountB.id)
  const openB = labelsOfB.open(accountB.id)
  await openB.until((list) => list.some((task) => task.id === taskB.id))
  assert.deepEqual(await labelsOf(openB, () => true), [])
  const linkOperation = (task: string, label: string) => ({
    id: randomUUID(),
    table: 'task_labels' as const,
    op: 'put' as const,
    row_id: labelLinkId(task, label),
    data: { task_id: task, label_id: label },
  })
  const refusedB = await labelsOfB.applyTaskChanges([
    linkOperation(taskB.taskId, design.id),
    linkOperation(third.taskId, design.id),
    {
      id: randomUUID(),
      table: 'labels',
      op: 'patch',
      row_id: design.id,
      data: { name: 'Чужое' },
      expected: { name: 1 },
    },
    {
      id: randomUUID(),
      table: 'task_labels',
      op: 'delete',
      row_id: labelLinkId(draft.taskId, design.id),
    },
  ])
  assert.ok(Array.isArray(refusedB))
  assert.deepEqual(
    refusedB.map((outcome) => outcome.status),
    ['rejected', 'rejected', 'rejected', 'rejected'],
  )
  await openB.close()

  // A client from before labels lists a labelled task as any other and renames it; its own task takes
  // a label of a new client, and undoing its creation leaves no link.
  const unlabelledDevice = at.device('before-labels')
  assert.equal((await unlabelledDevice.session.signIn(accountA))?.id, accountA.id)
  const unlabelled = unlabelledDevice.openEarlier(schemaBeforeLabels, { deleted_tasks: '1' })
  await waitFor(async () => (await unlabelled.list(day)).some((task) => task.id === draft.id))
  await unlabelled.rename(draft.taskId, 'Макет лендинга')
  const ofUnlabelled = await unlabelled.create(accountA.id, 'Без меток', day)
  await waitFor(async () => (await unlabelled.unsent()) === 0)
  const [theirs] = (
    await macA.until((list) => list.some((task) => task.taskId === ofUnlabelled))
  ).filter((task) => task.taskId === ofUnlabelled)
  await macA.setTaskLabel(ofUnlabelled, urgent.id, true)
  await labelled(macA, theirs!.id, ['важное'])
  assert.equal(linksOf(urgent.id), '2')
  await unlabelled.undo(ofUnlabelled)
  await waitFor(async () => (await unlabelled.unsent()) === 0)
  await macA.until((list) => !list.some((task) => task.taskId === ofUnlabelled))
  assert.equal(linksOf(urgent.id), '1')
  await unlabelled.close()
  const renamedThere = await shownTask(phoneA, draft.id, ({ title }) => title === 'Макет лендинга')
  assert.equal(labelNames(renamedThere), 'дизайн,важное')

  // The same label given to the same task on both devices before either heard of the other is one
  // link.
  await link.offline()
  await phoneA.setTaskLabel(third.taskId, design.id, true)
  await macA.setTaskLabel(third.taskId, design.id, true)
  await delivered(macA)
  await link.online()
  for (const tasks of [macA, phoneA]) await labelled(tasks, third.id, ['дизайн'])
  assert.equal(linksOf(design.id), '3')

  // Deleted and brought back on the Mac while the iPhone, which has seen neither, deletes it too: the
  // deletion of the iPhone gives way, and the next checkpoint returns every link it took away.
  await link.offline()
  await macA.undoDeleteLabel(await macA.deleteLabel(design.id))
  await phoneA.deleteLabel(design.id)
  await phoneA.until((list) =>
    list.every((task) => !(task.labels ?? []).some(({ id }) => id === design.id)),
  )
  await delivered(macA)
  await link.online()
  await labelled(phoneA, third.id, ['дизайн'])
  await labelled(phoneA, other.id, ['дизайн'])
  await labelled(phoneA, draft.id, ['дизайн', 'важное'])
  assert.equal(await phoneA.unsentChanges(), 0)
  assert.equal(linksOf(design.id), '3')
  await labelled(macA, draft.id, ['дизайн', 'важное'])

  // Given to a task on the iPhone after the Mac deleted it: Focus refuses the link, and the next
  // change of the iPhone still leaves. The undo returns the same links on both devices.
  await link.offline()
  await phoneA.setTaskLabel(other.taskId, urgent.id, true)
  await phoneA.renameTask(other.taskId, 'Иконки приложения')
  const deletedLabel = await macA.deleteLabel(urgent.id)
  assert.deepEqual(deletedLabel, { label: urgent.id, tasks: [draft.taskId] })
  await delivered(macA)
  await link.online()
  await shownTask(macA, other.id, ({ title }) => title === 'Иконки приложения')
  await labelsOf(phoneA, (labels) => labels.length === 1)
  await labelled(phoneA, other.id, ['дизайн'])
  assert.equal(linksOf(urgent.id), '0')
  await macA.undoDeleteLabel(deletedLabel)
  for (const tasks of [macA, phoneA]) {
    await labelled(tasks, draft.id, ['дизайн', 'важное'])
    await labelled(tasks, other.id, ['дизайн'])
  }
  assert.equal(linksOf(urgent.id), '1')

  // A new name of the iPhone joins a deletion on the Mac: the label stays deleted with it.
  await link.offline()
  await phoneA.renameLabel(urgent.id, 'срочное')
  await macA.deleteLabel(urgent.id)
  await delivered(macA)
  await link.online()
  await labelsOf(phoneA, (labels) => labels.length === 1)
  await waitFor(
    async () => focusSql(`SELECT name FROM labels WHERE id = '${urgent.id}'`) === 'срочное',
  )
}
