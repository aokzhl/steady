import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type { TaskChangeOperation, TaskOccurrence } from '../../index.ts'
import { signOutWarning } from '../../model/delivery-note.ts'
import type { Devices } from './devices.ts'
import { confirmed, delivered } from './shown.ts'
import { accountA, accountB, day, focusSql } from './stand.ts'

/**
 * MVP 27–30: tasks and marks travel between the Mac and the iPhone, an offline mark survives reopening, B
 * sees no tasks of A, and the deferred mark of A leaves after the return to A.
 */
export async function marks(at: Devices) {
  const { mac, phone, link, macA, tasksOfA, taskB } = at
  let { phoneA } = at

  // 27. The Mac creates a task, the iPhone marks it, the Mac unmarks it: each open list follows.
  const fromMac = await macA.createTask({ title: 'Отметить на iPhone', day })
  assert.deepEqual(fromMac.delivery, { state: 'pending' })
  await delivered(macA)
  assert.equal(
    focusSql(`SELECT owner_id FROM task_occurrences WHERE id = '${fromMac.id}'`),
    accountA.id,
  )
  // Only the checkpoint with the accepted write ends «Ожидает отправки».
  const local = { ...fromMac, delivery: { state: 'confirmed' } as const }
  assert.deepEqual(await macA.until((list) => list.length === 3 && confirmed(list)), [
    ...tasksOfA,
    local,
  ])
  const shows =
    (completed: boolean, state: TaskOccurrence['delivery']['state'] = 'confirmed') =>
    (list: TaskOccurrence[]) =>
      list.some(
        (task) =>
          task.id === fromMac.id && task.completed === completed && task.delivery.state === state,
      )
  await phoneA.until(shows(false))
  await phoneA.setCompleted(fromMac.id, true)
  await macA.until(shows(true))
  await macA.setCompleted(fromMac.id, false)
  await phoneA.until(shows(false))
  // The iPhone marks and unmarks at once: the unmark follows its mark in the queue.
  await phoneA.setCompleted(fromMac.id, true)
  await phoneA.setCompleted(fromMac.id, false)
  await delivered(phoneA)
  await macA.until(shows(false))
  const inFocus = () =>
    focusSql(`SELECT completed || ' ' || completed_revision FROM task_occurrences
      WHERE id = '${fromMac.id}'`)
  assert.equal(inFocus(), 'false 5')

  // 28. Without a network the iPhone marks the task: shown at once as pending, kept after
  // reopening the file, delivered once the network is back.
  await link.offline()
  await phoneA.setCompleted(fromMac.id, true)
  await phoneA.until(shows(true, 'pending'))
  await phoneA.close()
  phoneA = at.phoneA = phone.open(accountA.id)
  await phoneA.until(shows(true, 'pending'))
  assert.equal(await phoneA.unsentChanges(), 1)
  assert.equal(inFocus(), 'false 5')
  await link.online()
  await phoneA.until(shows(true))
  await macA.until(shows(true))
  assert.equal(inFocus(), 'true 6')
  // Once sso has closed the phone's session, its unmark waits for a sign-in to A.
  await link.closeSession()
  await phoneA.setCompleted(fromMac.id, false)
  await phoneA.until(shows(false, 'signInRequired'))
  // Back online, the next upload attempts still find no session and send nothing.
  await link.online()
  await new Promise((resolve) => setTimeout(resolve, 6000))
  await phoneA.until(shows(false, 'signInRequired'))
  assert.equal(await phoneA.unsentChanges(), 1)
  assert.equal(inFocus(), 'true 6')
  assert.equal((await phone.session.signIn(accountA))?.id, accountA.id)
  await phoneA.until(shows(false))
  await macA.until(shows(false))
  // Both devices list one occurrence of the task, and Focus holds one.
  for (const tasks of [phoneA, macA])
    assert.equal(
      (await tasks.until(() => true)).filter((t) => t.taskId === fromMac.taskId).length,
      1,
    )
  assert.equal(
    focusSql(`SELECT count(*) || ' ' || bool_or(completed) FROM task_occurrences
      WHERE task_id = '${fromMac.taskId}'`),
    '1 false',
  )

  // 30, before sign-out: a mark without a network makes sign-out warn that it stays on the
  // device until the return to A.
  await link.offline()
  await phoneA.setCompleted(fromMac.id, true)
  assert.equal(await phoneA.unsentChanges(), 1)
  assert.match(signOutWarning(1, accountA.email) ?? '', /снова войдёте/)
  await phoneA.close()
  await phone.session.signOut()
  await link.online()

  // 29. The iPhone signs in to B: its Today lists only the task of B. The mark of A waits in the
  // closed file of A, neither shown nor sent.
  assert.equal((await phone.session.signIn(accountB))?.id, accountB.id)
  const phoneB = phone.open(accountB.id)
  assert.deepEqual(await phoneB.until((list) => list.length > 0 && confirmed(list)), [taskB])
  assert.equal(await phoneB.unsentChanges(), 0)
  assert.equal(inFocus(), 'false 7')
  // The Mac stays signed in to A and still lists the task unmarked.
  assert.equal((await mac.session.getAccount())?.id, accountA.id)
  await macA.until(shows(false))
  // Focus refuses B's change of the occurrence of A, though B knows its id and revision, and
  // a new occurrence of B for the task of A.
  const refused: TaskChangeOperation[] = [
    {
      id: randomUUID(),
      table: 'task_occurrences',
      op: 'patch',
      row_id: fromMac.id,
      data: { completed: true },
      expected: { completed: 7 },
    },
    {
      id: randomUUID(),
      table: 'task_occurrences',
      op: 'put',
      row_id: randomUUID(),
      data: { task_id: fromMac.taskId, scheduled_on: day, completed: true, skipped: false },
    },
  ]
  for (const operation of refused)
    assert.deepEqual(await phone.applyTaskChanges([operation]), [
      { id: operation.id, status: 'rejected', reason: 'refused' },
    ])
  assert.equal(inFocus(), 'false 7')
  assert.equal(signOutWarning(await phoneB.unsentChanges(), accountB.email), null)
  await phoneB.close()
  await phone.session.signOut()

  // 30, after the return: back in A the deferred mark is listed again and leaves by itself.
  assert.equal((await phone.session.signIn(accountA))?.id, accountA.id)
  phoneA = at.phoneA = phone.open(accountA.id)
  await phoneA.until(shows(true))
  await macA.until(shows(true))
  assert.equal(inFocus(), 'true 8')
  assert.equal(await phoneA.unsentChanges(), 0)
}
