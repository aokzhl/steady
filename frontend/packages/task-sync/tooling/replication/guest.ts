import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PowerSyncDatabase } from '@powersync/node'

import {
  guestImportOffer,
  guestTaskSchema,
  importGuest,
  openGuestTasks,
  untilFirstLoad,
  type TaskListItem,
} from '../../index.ts'
import { addDays } from '../../model/calendar-day.ts'
import { newDraft } from '../../model/task-draft.ts'
import type { Devices } from './devices.ts'
import { listed, resultsOf, work, delivered, details } from './shown.ts'
import { accountA, day, focusSql } from './stand.ts'

/** A guest moves into A, and the iPhone gets each of the tasks once with its marks, its label and its time. */
export async function guest(at: Devices) {
  const { mac, macA, phoneA } = at

  // A guest moves into A (#192, #193): the tasks go to Focus in several requests, each row once, and the
  // iPhone gets them with their marks, the days of a series and the time.
  const guestFile = () =>
    new PowerSyncDatabase({
      schema: guestTaskSchema,
      database: {
        dbFilename: 'guest.sqlite',
        dbLocation: at.dir,
        implementation: { type: 'node:sqlite' },
      },
    })
  const guest = openGuestTasks({ database: guestFile(), newId: randomUUID })
  const project = await guest.createProject({ name: 'Гостевой проект' })
  const label = await guest.createLabel({ name: 'гостевая' })
  // Some three operations each, so more than one request takes; the machines of CI need seconds for one.
  const [many, marked] = [60, 20]
  for (let count = 0; count < many; count += 1) {
    const task = await guest.createTask({
      ...{ title: 'Гость ' + count, day, project: project.id, labels: [label.id] },
    })
    if (count % 3 === 0) await guest.setCompleted(task.id, true)
  }
  const parent = await guest.createTask({ title: 'Гостевой родитель', day })
  const child = await guest.addChild(parent.taskId, { title: 'Гостевая часть' })
  await guest.setCompleted(child.id, true)
  await guest.stopSession(await work(guest, child.id))
  const deleted = await guest.createTask({ title: 'Гостевая удалённая', day })
  await guest.deleteTask(deleted.taskId)
  const daily = { kind: 'daily' } as const
  await guest.saveDraft({
    ...newDraft('today', day),
    title: 'Гостевая серия',
    day,
    repeat: daily,
  })
  const series = await guest.createTaskFromDraft()
  await guest.setSchedule(series.id, { day: addDays(day, 1), plannedTime: null, repeat: null })
  await guest.setCompleted(series.id, true)
  await guest.close()

  await untilFirstLoad(macA)
  const [from, into] = [guestFile(), mac.databaseOf(accountA.id)]
  const files = { guest: from, account: into }
  assert.deepEqual(await guestImportOffer(files), {
    ...{ tasks: many + 2, deleted: 1, projects: 1, labels: 1 },
    ...{ results: 1, settings: false },
  })
  await importGuest({ ...files, owner: accountA.id, newId: randomUUID })
  assert.equal(await guestImportOffer(files), null)
  await from.close()
  await delivered(macA)
  const rowsInFocus = () =>
    focusSql(`SELECT
      (SELECT count(*) || ' ' || count(*) FILTER (WHERE deleted_at IS NOT NULL) FROM tasks
        WHERE title LIKE 'Гост%' AND owner_id = '${accountA.id}') || ' ' ||
      (SELECT count(*) || ' ' || count(*) FILTER (WHERE completed) FROM task_occurrences o
        WHERE owner_id = '${accountA.id}' AND task_id IN (SELECT id FROM tasks WHERE title LIKE 'Гост%'))`)
  const rows = many + 4
  assert.equal(rowsInFocus(), `${rows} 1 ${rows} ${marked + 2}`)
  const guests = (items: TaskListItem[]) => items.filter(({ title }) => title.startsWith('Гость '))
  for (const tasks of [macA, phoneA]) {
    const isWhole = (count: number) => (items: TaskListItem[]) =>
      guests(items).length === count &&
      guests(items).every(({ delivery }) => delivery.state === 'confirmed')
    const open = await listed(tasks, { project: project.id }, isWhole(many - marked))
    const done = await listed(tasks, 'completed', isWhole(marked))
    assert.ok(guests([...open, ...done]).every(({ labels }) => labels?.[0]?.id === label.id))
    const [time] = await resultsOf(tasks, child.taskId, (results) => results.length === 1)
    assert.equal(time!.title, 'Гостевая часть')
    const moved = await details(tasks, ({ completed }) => completed, series.id)
    assert.equal(moved.scheduledOn, addDays(day, 1))
    const { state } = moved.deliveries.completed
    assert.deepEqual([state, moved.deliveries.schedule.state], ['confirmed', 'confirmed'])
    await listed(tasks, 'deleted', (items) => items.some(({ id }) => id === deleted.id))
  }
  // The next change of what has moved is one more, not a conflict.
  await phoneA.setCompleted(series.id, false)
  await details(macA, ({ completed }) => !completed, series.id)
  await delivered(phoneA)
  assert.equal(rowsInFocus(), `${rows} 1 ${rows} ${marked + 1}`)
}
