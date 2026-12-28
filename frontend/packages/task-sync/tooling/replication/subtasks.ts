import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type { TaskListItem } from '../../index.ts'
import { newDraft } from '../../model/task-draft.ts'
import { schemaBeforeSubtasks } from '../legacy-client.ts'
import type { Devices, Today } from './devices.ts'
import { waitFor, listed, delivered, subtasksIn } from './shown.ts'
import { accountA, accountB, day, nextDay } from './stand.ts'

/**
 * Subtasks from the draft of the Mac arrive with their note and label, marks of a parent and of a subtask
 * made apart are both kept, a client from before subtasks sees none of them while they follow what it does to
 * their parent, its undone task takes one along, and B can add none.
 */
export async function subtasks(at: Devices) {
  const { link, macA, phoneA, taskB } = at

  // A task from the draft of the Mac brings its subtasks with a note and a label. The mark of the
  // parent on the Mac and the one of a subtask on the iPhone, which heard of neither, are both kept.
  const label = await macA.createLabel({ name: 'релизы' })
  await macA.saveDraft({
    ...newDraft('inbox', day),
    title: 'Релиз',
    day,
    children: [
      { id: randomUUID(), title: 'Список изменений', note: 'Для **всех**', labels: [label.id] },
      { id: randomUUID(), title: 'Письмо', note: null, labels: [] },
    ],
  })
  const release = await macA.createTaskFromDraft()
  const [changes, letter] = release.children!
  const childrenOf = async (tasks: Today, expected: (release: TaskListItem) => boolean) => {
    const isRelease = (item: TaskListItem) => item.taskId === release.taskId && expected(item)
    const items = await listed(tasks, 'all', (shown) => shown.some(isRelease))
    // None is a task of its own.
    assert.ok(items.every(({ parent }) => parent === null))
    return items.find(isRelease)!.children
  }
  const arrived = await childrenOf(phoneA, ({ children }) => children.length === 2)
  assert.deepEqual(
    arrived.map(({ id, title, scheduledOn, labels }) => [id, title, scheduledOn, labels.length]),
    [
      [changes!.id, 'Список изменений', day, 1],
      [letter!.id, 'Письмо', day, 0],
    ],
  )
  await link.offline()
  await phoneA.setCompleted(letter!.id, true)
  await macA.setCompleted(release.id, true)
  await delivered(macA)
  await link.online()
  for (const tasks of [macA, phoneA])
    await childrenOf(
      tasks,
      ({ completed, progress, delivery, children }) =>
        completed &&
        progress?.done === 1 &&
        [delivery, ...children.map((child) => child.delivery)].every(
          ({ state }) => state === 'confirmed',
        ),
    )
  await macA.setCompleted(release.id, false)

  // A client from before subtasks has the parent alone. It renames, plans, marks and deletes it as any
  // other task, and the subtasks follow: they are where the parent is, with their marks and labels.
  const plainDevice = at.device('before-subtasks')
  assert.equal((await plainDevice.session.signIn(accountA))?.id, accountA.id)
  const plain = plainDevice.openEarlier(schemaBeforeSubtasks, { deleted_tasks: '1' })
  const sent = () => waitFor(async () => (await plain.unsent()) === 0)
  await waitFor(async () => (await plain.titles()).includes('Релиз'))
  for (const title of ['Список изменений', 'Письмо'])
    assert.ok(!(await plain.titles()).includes(title), 'an earlier client got a subtask')
  await waitFor(async () =>
    (await plain.list(day)).some(({ id, completed }) => id === release.id && !completed),
  )
  await plain.rename(release.taskId, 'Релиз 1.0')
  await plain.move(release.id, nextDay)
  await sent()
  await plain.mark(release.id, true)
  await sent()
  for (const tasks of [macA, phoneA]) {
    const followed = await childrenOf(
      tasks,
      ({ title, completed, scheduledOn }) =>
        title === 'Релиз 1.0' && completed && scheduledOn === nextDay,
    )
    assert.deepEqual(
      followed.map(({ scheduledOn, completed, labels }) => [scheduledOn, completed, labels.length]),
      [
        [nextDay, false, 1],
        [nextDay, true, 0],
      ],
    )
  }
  // Its deletion takes them along; the one deleted before by itself does not come back with them.
  await macA.deleteTask(letter!.taskId)
  await delivered(macA)
  await plain.remove(release.taskId)
  await sent()
  const deletedItems = await listed(phoneA, 'deleted', (items) =>
    [release.id, letter!.id].every((id) => items.some((item) => item.id === id)),
  )
  assert.deepEqual(
    deletedItems.find(({ id }) => id === release.id)!.children.map(({ id }) => id),
    [changes!.id],
  )
  await phoneA.restoreTask(release.taskId)
  const returned = await childrenOf(macA, ({ children }) => children.length === 1)
  assert.equal(returned[0]?.id, changes!.id)

  // A subtask of a new client joins a task of the earlier one, and leaves with it when that one undoes
  // the creation.
  const plainTask = await plain.create(accountA.id, 'Без подзадач', day)
  await sent()
  await macA.until((list) => list.some((task) => task.taskId === plainTask))
  await macA.addChild(plainTask, { title: 'Шаг с новой версии' })
  await waitFor(async () => subtasksIn(plainTask) === '1')
  await plain.undo(plainTask)
  await sent()
  await macA.until((list) => !list.some((task) => task.taskId === plainTask))
  assert.equal(subtasksIn(plainTask), '0')
  await plain.close()

  // B gets no subtask of A and adds none.
  const subtasksOfB = at.device('mac-b-subtasks')
  assert.equal((await subtasksOfB.session.signIn(accountB))?.id, accountB.id)
  const strangers = subtasksOfB.open(accountB.id)
  await strangers.until((list) => list.some((task) => task.id === taskB.id))
  const seenByB = await listed(strangers, 'all', () => true)
  assert.ok(seenByB.every(({ children }) => children.length === 0))
  await strangers.close()
  const step = randomUUID()
  const addedByB = await subtasksOfB.applyTaskChanges([
    {
      id: randomUUID(),
      table: 'tasks',
      op: 'put',
      row_id: step,
      data: { title: 'Чужой шаг', parent_id: release.taskId },
    },
    {
      id: randomUUID(),
      table: 'tasks',
      op: 'patch',
      row_id: changes!.taskId,
      data: { title: 'Чужое' },
      expected: { title: 1 },
    },
  ])
  assert.ok(Array.isArray(addedByB))
  assert.deepEqual(
    addedByB.map((outcome) => outcome.status),
    ['rejected', 'rejected'],
  )
  assert.equal(subtasksIn(release.taskId), '2')
}
