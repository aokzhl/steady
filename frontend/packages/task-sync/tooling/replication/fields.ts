import assert from 'node:assert/strict'

import type { TaskSpace, TaskDetails, TaskOccurrence } from '../../index.ts'
import type { Devices } from './devices.ts'
import { confirmed, powerSyncMoment, listed, delivered, details } from './shown.ts'
import { day, focusSql } from './stand.ts'

/**
 * The planned time travels with its revision, two times conflict while a mark still arrives, a new day moves
 * a task between the lists of both devices and two days conflict, a title and a priority changed on two
 * devices are both kept, two titles conflict.
 */
export async function fields(at: Devices) {
  const { link, macA, phoneA } = at

  // The planned time set on the Mac reaches the iPhone with the revision of the schedule, so
  // the next change of the time on the iPhone is applied and reaches the Mac.
  const timed = await macA.createTask({ title: 'Время с Mac', day })
  await macA.setPlannedTime(timed.id, 540)
  const item = (list: TaskOccurrence[]) => list.find((task) => task.id === timed.id)
  const showsTime =
    (minutes: number, state = 'confirmed') =>
    (list: TaskOccurrence[]) =>
      item(list)?.plannedTime === minutes && item(list)?.delivery.state === state
  const schedule = () =>
    focusSql(`SELECT planned_time || ' ' || schedule_revision FROM task_occurrences
      WHERE id = '${timed.id}'`)
  await phoneA.until(showsTime(540))
  assert.equal(schedule(), '540 2')
  await phoneA.setPlannedTime(timed.id, 600)
  await macA.until(showsTime(600))
  assert.equal(schedule(), '600 3')

  // The moment of a mark comes back from Focus as PowerSync gives a timestamptz.
  await macA.setCompleted(timed.id, true)
  const marked = item(
    await phoneA.until((list) => item(list)?.completed === true && showsTime(600)(list)),
  )
  assert.match(marked?.completedAt ?? '', powerSyncMoment)
  assert.equal(
    focusSql(`SELECT completed_at IS NOT NULL FROM task_occurrences WHERE id = '${timed.id}'`),
    't',
  )

  // Two different times conflict: the iPhone keeps its own with the note, Focus keeps the Mac's,
  // and the unmark the iPhone makes meanwhile is a change of another group that still arrives.
  await link.offline()
  await phoneA.setPlannedTime(timed.id, 660)
  await macA.setPlannedTime(timed.id, 720)
  await delivered(macA)
  await link.online()
  await phoneA.until(
    (list) => item(list)?.plannedTime === 660 && item(list)?.delivery.state === 'conflict',
  )
  assert.deepEqual(item(await phoneA.until(() => true))?.delivery, {
    state: 'conflict',
    group: 'schedule',
  })
  await phoneA.setCompleted(timed.id, false)
  await macA.until((list) => item(list)?.completed === false && showsTime(720)(list))
  assert.equal(schedule(), '720 5')

  // A new day takes the task out of the Today of the iPhone and brings it back; the day the
  // iPhone chose on an earlier schedule than Focus holds stays there as a conflict.
  const moved = await macA.createTask({ title: 'Перенос с Mac', day })
  const isMoved = (task: TaskOccurrence) => task.id === moved.id
  const plan = () =>
    focusSql(`SELECT COALESCE(scheduled_on::text, '-') || ' ' || COALESCE(planned_time, 0) || ' ' ||
      schedule_revision FROM task_occurrences WHERE id = '${moved.id}'`)
  await phoneA.until((list) => list.some((task) => isMoved(task) && confirmed([task])))
  await macA.setSchedule(moved.id, { day: '2026-12-11', plannedTime: 540 })
  await phoneA.until((list) => !list.some(isMoved))
  const [tomorrow] = await listed(phoneA, 'tomorrow', (items) => items.some(isMoved))
  assert.deepEqual([tomorrow?.scheduledOn, tomorrow?.plannedTime], ['2026-12-11', 540])
  await phoneA.setSchedule(moved.id, { day, plannedTime: null }, { schedule: 2 })
  await macA.until((list) => list.some((task) => isMoved(task) && confirmed([task])))
  assert.equal(plan(), '2026-12-10 0 3')
  await macA.setSchedule(moved.id, { day: null, plannedTime: null })
  await listed(phoneA, 'inbox', (items) =>
    items.some((task) => isMoved(task) && task.scheduledOn === null),
  )
  // «Расписание» was open on the iPhone since before the Mac took the day away.
  await phoneA.setSchedule(moved.id, { day, plannedTime: 600 }, { schedule: 3 })
  const [ownDay] = (
    await listed(phoneA, 'today', (items) =>
      items.some((task) => isMoved(task) && task.delivery.state === 'conflict'),
    )
  ).filter(isMoved)
  assert.deepEqual([ownDay?.scheduledOn, ownDay?.plannedTime], [day, 600])
  assert.equal(plan(), '- 0 4')
  // The Mac takes the same schedule: nothing is left to choose.
  await macA.setSchedule(moved.id, { day, plannedTime: 600 })
  await phoneA.until((list) => list.some((task) => isMoved(task) && confirmed([task])))

  // The title set on the Mac and the priority set on the iPhone, each before it heard of the
  // other, are both kept; the open lists and the open details of both devices follow.
  const ofTimed = (tasks: TaskSpace, expected: (shown: TaskDetails) => boolean) =>
    details(tasks, expected, timed.id)
  const edited = () =>
    focusSql(`SELECT title || ' ' || COALESCE(priority, '-') || ' ' || title_revision || ' ' ||
      priority_revision FROM tasks WHERE id = '${timed.taskId}'`)
  await link.offline()
  await phoneA.setPriority(timed.taskId, 'highest')
  assert.deepEqual(
    (await ofTimed(phoneA, ({ priority }) => priority === 'highest')).deliveries.priority,
    { state: 'pending' },
  )
  await macA.renameTask(timed.taskId, 'Новое название с Mac')
  await delivered(macA)
  await link.online()
  for (const tasks of [macA, phoneA]) {
    const shown = await ofTimed(
      tasks,
      ({ title, priority, deliveries }) =>
        title === 'Новое название с Mac' &&
        priority === 'highest' &&
        deliveries.title.state === 'confirmed' &&
        deliveries.priority.state === 'confirmed',
    )
    assert.equal(shown.plannedTime, tasks === macA ? 720 : 660)
    await tasks.until(
      (list) => item(list)?.title === shown.title && item(list)?.priority === 'highest',
    )
  }
  assert.equal(edited(), 'Новое название с Mac highest 2 3')
  // Two titles of one task conflict: the iPhone keeps its own, and its later one stays there too.
  await link.offline()
  await phoneA.renameTask(timed.taskId, 'Название с iPhone')
  await macA.renameTask(timed.taskId, 'Ещё одно с Mac')
  await delivered(macA)
  await link.online()
  const titleConflict = { state: 'conflict', group: 'title' }
  const inConflict = await ofTimed(
    phoneA,
    ({ deliveries }) => deliveries.title.state === 'conflict',
  )
  assert.deepEqual(inConflict.deliveries.title, titleConflict)
  assert.equal(inConflict.title, 'Название с iPhone')
  await phoneA.renameTask(timed.taskId, 'Снова с iPhone')
  assert.equal(await phoneA.unsentChanges(), 0)
  assert.deepEqual(
    (await ofTimed(phoneA, ({ title }) => title === 'Снова с iPhone')).deliveries.title,
    titleConflict,
  )
  assert.equal(edited(), 'Ещё одно с Mac highest 4 3')
}
