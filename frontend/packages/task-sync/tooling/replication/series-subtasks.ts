import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type { TaskListItem } from '../../index.ts'
import { addDays, localDay } from '../../model/calendar-day.ts'
import { newDraft } from '../../model/task-draft.ts'
import { schemaBeforeSeriesSubtasks } from '../legacy-client.ts'
import { shownPeriod } from '../watches.ts'
import type { Devices, Today } from './devices.ts'
import { waitFor, listed, delivered, subtasksIn } from './shown.ts'
import { accountA, accountB, focusSql } from './stand.ts'

/**
 * Each day of a series has its own marks of its subtasks, one made on both devices offline is one and goes
 * with its day to another one, the client of the build before marks, renames and moves what it has of them, B
 * can mark none, and an undone creation leaves none.
 */
export async function seriesSubtasks(at: Devices) {
  const { link, macA, phoneA } = at

  // A series of every day with subtasks from the draft of the Mac. They are of the days from the one they
  // were added on, which is the real one: the days here are around it.
  const now = localDay(new Date())
  const [next, later] = [1, 3].map((count) => addDays(now, count)) as [string, string]
  await macA.saveDraft({
    ...newDraft('inbox', now),
    title: 'Сборы',
    day: now,
    repeat: { kind: 'daily' },
    children: ['Палатка', 'Спальник'].map((title) => ({
      id: randomUUID(),
      title,
      note: null,
      labels: [],
    })),
  })
  const packing = await macA.createTaskFromDraft()
  /** The occurrence of the series for the day `source`, wherever it was moved, once `expected` of it. */
  const packingOf = (
    tasks: Today,
    source: string,
    expected: (item: TaskListItem) => boolean = () => true,
  ) =>
    new Promise<TaskListItem>((resolve, reject) => {
      let last: TaskListItem | undefined
      const timer = setTimeout(() => {
        stop()
        reject(new Error(`No such ${source} of «Сборы», last: ` + JSON.stringify(last)))
      }, 30_000)
      const watch = shownPeriod(tasks, now, later, now)
      const stop = watch(({ planned }) => {
        last = planned.find(
          ({ taskId, series }) => taskId === packing.taskId && series?.on === source,
        )
        if (!last || !expected(last)) return
        clearTimeout(timer)
        setTimeout(() => stop())
        resolve(last)
      }, reject)
    })
  const stepsOf = ({ children }: TaskListItem) =>
    children.map(({ title, completed }) => title + (completed ? ' ✓' : '')).join(', ')
  const showsSteps = (steps: string) => (item: TaskListItem) =>
    stepsOf(item) === steps &&
    [item, ...item.children].every(({ delivery }) => delivery.state === 'confirmed')
  const rowsOfStep = (task: string) =>
    focusSql(
      `SELECT string_agg(completed::text, ',' ORDER BY completed) FROM task_occurrences WHERE task_id = '${task}'`,
    )

  // The iPhone computes the same subtask of the next day. Both mark it before either heard of the other,
  // and the Mac moves the day meanwhile: it is one mark, which goes with the day, and of no other day.
  const [tent, bag] = (await packingOf(phoneA, next, showsSteps('Палатка, Спальник'))).children
  assert.equal((await packingOf(macA, next)).children[0]!.id, tent!.id)
  assert.equal(rowsOfStep(tent!.taskId), 'false')
  await link.offline()
  await phoneA.setCompleted(tent!.id, true)
  await macA.setCompleted(tent!.id, true)
  await macA.setSchedule((await packingOf(macA, next)).id, { day: later, plannedTime: null })
  await delivered(macA)
  await link.online()
  for (const tasks of [macA, phoneA]) {
    const moved = await packingOf(
      tasks,
      next,
      (item) => item.scheduledOn === later && showsSteps('Палатка ✓, Спальник')(item),
    )
    assert.equal(moved.children[0]!.id, tent!.id)
    await packingOf(tasks, now, showsSteps('Палатка, Спальник'))
    await packingOf(tasks, later, showsSteps('Палатка, Спальник'))
  }
  assert.equal(rowsOfStep(tent!.taskId), 'false,true')

  // The client of the build before has the subtasks with the days something was done with. Its marks,
  // names and moves of them arrive, and so does a subtask added over them.
  const lastDevice = at.device('before-series-subtasks')
  assert.equal((await lastDevice.session.signIn(accountA))?.id, accountA.id)
  const lastBuild = lastDevice.openEarlier(schemaBeforeSeriesSubtasks, {
    deleted_tasks: '1',
    subtasks: '1',
    series: '1',
    weeks: '1',
  })
  const sentBefore = () => waitFor(async () => (await lastBuild.unsent()) === 0)
  await waitFor(async () => (await lastBuild.series(tent!.taskId)).rows.length === 2)
  assert.deepEqual((await lastBuild.series(packing.taskId)).rows, [`day ${now}`, `day ${next}`])
  const today = await packingOf(macA, now)
  await lastBuild.mark(today.children[1]!.id, true)
  await lastBuild.rename(bag!.taskId, 'Тёплый спальник')
  await lastBuild.move((await packingOf(macA, next)).id, next)
  await sentBefore()
  await phoneA.addChild(packing.taskId, { title: 'Фонарь' })
  for (const tasks of [macA, phoneA]) {
    await packingOf(tasks, now, showsSteps('Палатка, Тёплый спальник ✓, Фонарь'))
    await packingOf(
      tasks,
      next,
      (item) => item.scheduledOn === next && showsSteps('Палатка ✓, Тёплый спальник, Фонарь')(item),
    )
    await packingOf(tasks, later, showsSteps('Палатка, Тёплый спальник, Фонарь'))
  }

  // B marks no subtask of a day of A, known or not.
  const packingRows = rowsOfStep(tent!.taskId)
  const seriesOfB = at.device('mac-b-series-subtasks')
  assert.equal((await seriesOfB.session.signIn(accountB))?.id, accountB.id)
  const stepsByB = await seriesOfB.applyTaskChanges(
    [today, await packingOf(macA, later)].map((item) => ({
      id: randomUUID(),
      table: 'task_occurrences' as const,
      op: 'put' as const,
      row_id: item.children[0]!.id,
      data: {
        task_id: tent!.taskId,
        parent_occurrence_id: item.id,
        completed: true,
        skipped: false,
      },
    })),
  )
  assert.ok(Array.isArray(stepsByB))
  assert.deepEqual(
    stepsByB.map((outcome) => outcome.status === 'rejected' && outcome.reason),
    ['refused', 'refused'],
  )
  assert.equal(rowsOfStep(tent!.taskId), packingRows)

  // The earlier client undoes the creation with the rows it knows: nothing of the subtasks stays.
  await lastBuild.undo(packing.taskId)
  await sentBefore()
  await waitFor(async () => subtasksIn(packing.taskId) === '0')
  for (const tasks of [macA, phoneA])
    await listed(tasks, 'all', (items) => items.every(({ taskId }) => taskId !== packing.taskId))
  assert.equal(rowsOfStep(tent!.taskId), '')
  await lastBuild.close()
}
