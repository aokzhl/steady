import assert from 'node:assert/strict'

import type { TaskSpace, TaskDetails } from '../../index.ts'
import type { Devices } from './devices.ts'
import { delivered, details } from './shown.ts'
import { day, focusSql } from './stand.ts'

/** A note of 50 000 characters arrives whole and offline ones without a conflict, two notes conflict. */
export async function notes(at: Devices) {
  const { link, macA, phoneA } = at

  // A note as long as it can be reaches the iPhone whole and stays when another field changes:
  // PostgreSQL keeps such a value apart and does not repeat it in the change of a title.
  const noted = await macA.createTask({ title: 'С заметкой', day })
  const line = '- **важно** и ==ярко== [ссылка](https://example.com) 😀\n'
  const note = [...line.repeat(1000)].slice(0, 50_000).join('')
  const noteOf = (tasks: TaskSpace, expected: (shown: TaskDetails) => boolean) =>
    details(tasks, expected, noted.id)
  await macA.setNote(noted.taskId, 'Черновой текст')
  await macA.setNote(noted.taskId, note)
  await noteOf(
    phoneA,
    (shown) => shown.note === note && shown.deliveries.note.state === 'confirmed',
  )
  await macA.renameTask(noted.taskId, 'С длинной заметкой')
  const renamed = await noteOf(phoneA, ({ title }) => title === 'С длинной заметкой')
  assert.ok(renamed.note === note)
  assert.equal(renamed.revisions.note, 3)
  // Written offline one after another on the iPhone, the notes arrive without a conflict.
  await link.offline()
  for (const text of ['Раз', 'Раз два', 'Раз два **три**'])
    await phoneA.setNote(noted.taskId, text, renamed.revisions.note)
  await link.online()
  await noteOf(macA, (shown) => shown.note === 'Раз два **три**')
  await noteOf(phoneA, ({ deliveries }) => deliveries.note.state === 'confirmed')
  // Two notes written apart conflict, and the iPhone keeps its own.
  await link.offline()
  await phoneA.setNote(noted.taskId, 'С iPhone')
  await macA.setNote(noted.taskId, 'С Mac')
  await delivered(macA)
  await link.online()
  const ownNote = await noteOf(phoneA, ({ deliveries }) => deliveries.note.state === 'conflict')
  assert.deepEqual(
    [ownNote.note, ownNote.delivery],
    ['С iPhone', { state: 'conflict', group: 'note' }],
  )
  assert.equal(focusSql(`SELECT note FROM tasks WHERE id = '${noted.taskId}'`), 'С Mac')
  await macA.setNote(noted.taskId, 'С iPhone')
  await noteOf(phoneA, ({ delivery }) => delivery.state === 'confirmed')
}
