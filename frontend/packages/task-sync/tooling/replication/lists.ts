import assert from 'node:assert/strict'

import type { TaskOccurrence } from '../../index.ts'
import { defaultPlan } from '../../model/time-session.ts'
import type { Devices } from './devices.ts'
import { inConflict, confirmedBut, powerSyncMoment, listed, delivered, details } from './shown.ts'
import { day, focusSql } from './stand.ts'

/**
 * A task without a date travels to «Выполненные» and back, one created from the draft of the Mac arrives
 * whole, an undone creation leaves nothing on either device and in Focus.
 */
export async function lists(at: Devices) {
  const { link, macA, phoneA } = at

  // A task the Mac creates without a date has no day on the iPhone either: it is in «Входящие»
  // and «Все задачи», and in no list by days, nor in the Today of the installed phone build.
  const undated = await macA.createTask({ title: 'Без даты с Mac', day: null })
  await delivered(macA)
  assert.equal(
    focusSql(`SELECT scheduled_on IS NULL FROM task_occurrences WHERE id = '${undated.id}'`),
    't',
  )
  const has = (items: TaskOccurrence[]) => items.some((task) => task.id === undated.id)
  for (const list of ['inbox', 'all'] as const) {
    const items = await listed(phoneA, list, has)
    assert.equal(items.find((task) => task.id === undated.id)?.scheduledOn, null)
    assert.equal(items.at(-1)?.id, undated.id, 'the undated task goes last')
  }
  for (const list of ['today', 'tomorrow', 'next7'] as const)
    assert.equal(has(await listed(phoneA, list, () => true)), false)
  assert.equal(has(await phoneA.until(() => true)), false)

  // Marked on the iPhone it is first in «Выполненные» of the Mac; unmarked there it is open again.
  await phoneA.setCompleted(undated.id, true)
  const [latest] = await listed(
    macA,
    'completed',
    (items) => items[0]?.id === undated.id && items[0].delivery.state === 'confirmed',
  )
  assert.match(latest?.completedAt ?? '', powerSyncMoment)
  await macA.setCompleted(undated.id, false)
  await listed(phoneA, 'inbox', has)
  assert.equal(has(await listed(phoneA, 'completed', () => true)), false)

  // The draft of the Mac stays in its file; the task created from it reaches the iPhone whole.
  await macA.saveDraft({
    title: 'Из черновика Mac',
    priority: 'low',
    note: 'Взять **полис**',
    labels: [],
    project: null,
    day,
    plannedTime: 615,
    repeat: null,
    pomodoroPlan: { ...defaultPlan, work: 50 },
    children: [],
    newChild: '',
  })
  assert.equal(await macA.unsentChanges(), 0)
  assert.equal(await phoneA.readDraft(), null)
  const drafted = await macA.createTaskFromDraft()
  assert.equal(await macA.readDraft(), null)
  await phoneA.until((list) =>
    list.some(
      (task) =>
        task.id === drafted.id &&
        task.title === 'Из черновика Mac' &&
        task.priority === 'low' &&
        task.plannedTime === 615 &&
        task.delivery.state === 'confirmed',
    ),
  )

  await details(phoneA, (shown) => shown.note === 'Взять **полис**', drafted.id)

  // The pomodoro settings of the task come with it, and the ones the iPhone chooses go back.
  await details(phoneA, (shown) => shown.pomodoroPlan?.work === 50, drafted.id)
  await phoneA.setPomodoroPlan(drafted.taskId, { ...defaultPlan, intervals: 1 })
  await details(
    macA,
    ({ pomodoroPlan, deliveries }) =>
      pomodoroPlan?.intervals === 1 && deliveries.pomodoro_plan.state === 'confirmed',
    drafted.id,
  )
  await macA.setPomodoroPlan(drafted.taskId, null)
  await details(phoneA, (shown) => shown.pomodoroPlan === null, drafted.id)

  // Undoing a creation leaves nothing of the task in Focus and on the iPhone, though the iPhone
  // changed it meanwhile; a task undone at once never reaches the iPhone.
  // What another section has left in conflict on the iPhone stays so.
  const contested = (await phoneA.until(() => true)).filter(inConflict).map(({ id }) => id)
  const undone = await macA.createTask({ title: 'Отменённая на Mac', day })
  const showsUndone = (list: TaskOccurrence[]) => list.some((task) => task.id === undone.id)
  await phoneA.until(showsUndone)
  await link.offline()
  await phoneA.renameTask(undone.taskId, 'Изменена на iPhone')
  await macA.undoCreation(undone.taskId)
  const atOnce = await macA.createTask({ title: 'Отменённая сразу', day })
  await macA.undoCreation(atOnce.taskId)
  await delivered(macA)
  await link.online()
  for (const tasks of [macA, phoneA]) await tasks.until((list) => !showsUndone(list))
  await delivered(phoneA)
  assert.equal(
    (await phoneA.until(confirmedBut(contested))).some(({ id }) => id === atOnce.id),
    false,
  )
  assert.equal(
    focusSql(`SELECT (SELECT count(*) FROM tasks WHERE id IN ('${undone.taskId}', '${atOnce.taskId}'))
      + (SELECT count(*) FROM task_occurrences WHERE id IN ('${undone.id}', '${atOnce.id}'))`),
    '0',
  )
}
