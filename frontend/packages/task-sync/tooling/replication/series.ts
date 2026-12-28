import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type { ListContext, TaskListItem } from '../../index.ts'
import { occurrenceId } from '../../model/derived-id.ts'
import { newDraft } from '../../model/task-draft.ts'
import { movedElsewhereProblem } from '../../model/task-refusal.ts'
import { schemaBeforeRepeats, schemaBeforeWeeks } from '../legacy-client.ts'
import { calendarOf, shownPeriod } from '../watches.ts'
import type { Devices, Today } from './devices.ts'
import { waitFor, listed, delivered } from './shown.ts'
import { accountA, accountB, day, focusSql, nextDay } from './stand.ts'

/**
 * A series of the Mac arrives without a row of any day, a mark of the iPhone is the one of the same day, a day
 * marked on both devices offline is one occurrence, a client from before repeats loses a task made repeating
 * without losing its own unsent changes of it, and B can mark no day. A series changed on the Mac keeps a day
 * the iPhone has marked offline under the rule of before, two different rules conflict while a mark still
 * arrives, a series ends with a one-off task, a week takes a day and gives it up, a skip conflicts with a mark
 * while two skips are one, Focus takes no day outside the week, and a client from before weeks gets none, nor
 * a skipped first one, and keeps the rules it does not know.
 *
 * The daily «Прогулка» goes through the whole of it: what the earlier clients and B may do is checked on it.
 */
export async function series(at: Devices) {
  const { phone, link, macA, phoneA } = at

  // A series from the draft of the Mac reaches the iPhone without a row of any day.
  await macA.saveDraft({
    ...newDraft('inbox', day),
    title: 'Прогулка',
    day,
    plannedTime: 540,
    repeat: { kind: 'daily' },
  })
  const walk = await macA.createTaskFromDraft()
  const daysOfWalk = () =>
    focusSql(
      `SELECT string_agg(source_on || ' ' || scheduled_on || ' ' || completed, ', ' ORDER BY source_on) FROM task_occurrences WHERE task_id = '${walk.taskId}'`,
    )
  const walkOf = async (
    tasks: Today,
    list: ListContext,
    expected: (item: TaskListItem) => boolean = () => true,
  ) => {
    const isWalk = (item: TaskListItem) => item.taskId === walk.taskId && expected(item)
    return (await listed(tasks, list, (items) => items.some(isWalk))).find(isWalk)!
  }
  // The clock of the package is the real one: the created occurrence is of the day it is now.
  const firstWalk = occurrenceId(walk.taskId, { period: 'day', on: day })
  const walkThere = await walkOf(phoneA, 'today')
  assert.equal(walkThere.id, firstWalk)
  assert.deepEqual([walkThere.scheduledOn, walkThere.plannedTime], [day, 540])
  assert.equal(daysOfWalk(), '')

  // A mark of a day on the iPhone is the mark of the same day on the Mac.
  await phoneA.setCompleted(walkThere.id, true)
  const markedWalk = await walkOf(macA, 'today', ({ completed }) => completed)
  assert.equal(markedWalk.id, firstWalk)
  assert.equal(daysOfWalk(), `${day} ${day} true`)

  // Both mark the next day before either heard of the other: it is one occurrence in Focus and on both
  // devices, without a conflict. The Mac takes its mark away and makes it again meanwhile.
  await link.offline()
  for (const tasks of [phoneA, macA]) {
    const { id } = await walkOf(tasks, 'tomorrow')
    await tasks.setCompleted(id, true)
  }
  const { id: nextWalk } = await walkOf(macA, 'tomorrow')
  await macA.setCompleted(nextWalk, false)
  await macA.setCompleted(nextWalk, true)
  await delivered(macA)
  await link.online()
  await delivered(phoneA)
  for (const tasks of [macA, phoneA]) {
    const both = await walkOf(
      tasks,
      'tomorrow',
      ({ completed, delivery }) => completed && delivery.state === 'confirmed',
    )
    assert.equal(both.id, nextWalk)
  }
  assert.equal(daysOfWalk(), `${day} ${day} true, ${nextDay} ${nextDay} true`)

  // One day moved on the Mac shows on the iPhone on its new day and not on the one it is of; the days
  // around it stay. The mark the iPhone makes of it meanwhile is kept with the move.
  const [d12, d13, d14, d15] = ['2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15'] as const
  /** The occurrence of the series of `source` as `tasks` lists it for the days from the 12th on. */
  const dayOfWalk = (tasks: Today, source: string) =>
    new Promise<TaskListItem>((resolve, reject) => {
      const watch = shownPeriod(tasks, d12, '2026-12-20', day)
      const stop = watch(({ planned }) => {
        const found = planned.find(
          (item) => item.taskId === walk.taskId && item.series?.on === source,
        )
        if (!found) return
        setTimeout(() => stop())
        resolve(found)
      }, reject)
    })
  const walkOn = async (tasks: Today, source: string, expected: (item: TaskListItem) => boolean) =>
    waitFor(async () => {
      const item = await dayOfWalk(tasks, source)
      return expected(item) && item
    })
  const repeat = { kind: 'daily' } as const
  await link.offline()
  const { id: movedDay } = await dayOfWalk(macA, d12)
  await dayOfWalk(phoneA, d12)
  await macA.setSchedule(movedDay, { day: d14, plannedTime: 540, repeat })
  await phoneA.setCompleted(movedDay, true)
  await delivered(macA)
  await link.online()
  for (const tasks of [macA, phoneA]) {
    const moved = await walkOn(
      tasks,
      d12,
      ({ scheduledOn, completed, delivery }) =>
        scheduledOn === d14 && completed && delivery.state === 'confirmed',
    )
    assert.equal(moved.id, movedDay)
    const on = (await calendarOf(tasks, d12, d14, day)).planned.filter(
      ({ taskId }) => taskId === walk.taskId,
    )
    // None on its own day, two on the new one.
    assert.deepEqual(
      on.map(({ scheduledOn }) => scheduledOn),
      [d13, d14, d14],
    )
  }

  // Two moves of one day conflict, and the iPhone keeps its own.
  await link.offline()
  const { id: contested } = await dayOfWalk(macA, d13)
  await dayOfWalk(phoneA, d13)
  await macA.setSchedule(contested, { day: d14, plannedTime: 540, repeat })
  await phoneA.setSchedule(contested, { day: d15, plannedTime: 540, repeat })
  await delivered(macA)
  await link.online()
  const kept = await walkOn(phoneA, d13, ({ delivery }) => delivery.state === 'conflict')
  assert.equal(kept.scheduledOn, d15)
  assert.equal((await dayOfWalk(macA, d13)).scheduledOn, d14)
  assert.equal(focusSql(`SELECT scheduled_on FROM task_occurrences WHERE id = '${contested}'`), d14)
  const allDays = daysOfWalk()

  // A client from before repeats has nothing of a series. A one-off task it knows disappears from it
  // once the Mac makes it repeat. The changes it could not send until then are kept, and its queue goes
  // on: it neither brings the task back nor deletes it.
  const oneOffDevice = at.device('before-repeats')
  assert.equal((await oneOffDevice.session.signIn(accountA))?.id, accountA.id)
  let held = false
  const oneOff = oneOffDevice.openEarlier(
    schemaBeforeRepeats,
    { deleted_tasks: '1', subtasks: '1' },
    (operations) => {
      if (held) throw new Error('offline')
      return oneOffDevice.applyTaskChanges(operations)
    },
  )
  const exercise = await macA.createTask({ title: 'Зарядка', day })
  await waitFor(async () => (await oneOff.titles()).includes('Зарядка'))
  assert.ok(!(await oneOff.titles()).includes('Прогулка'), 'an earlier client got a series')
  await waitFor(async () => (await oneOff.list(day)).some(({ id }) => id === exercise.id))
  held = true
  await oneOff.mark(exercise.id, true)
  await oneOff.rename(exercise.taskId, 'Зарядка утром')
  await oneOff.create(accountA.id, 'Полить цветы', day)
  await macA.setSchedule(exercise.id, { day, plannedTime: null, repeat: { kind: 'weekdays' } })
  await delivered(macA)
  held = false
  await waitFor(async () => (await oneOff.unsent()) === 0)
  await waitFor(async () => !(await oneOff.titles()).some((title) => title.startsWith('Зарядка')))
  assert.ok((await oneOff.titles()).includes('Полить цветы'))
  for (const tasks of [macA, phoneA]) {
    const isExercise = (item: TaskListItem) =>
      item.taskId === exercise.taskId && item.title === 'Зарядка утром'
    const done = await listed(tasks, 'today', (items) =>
      items.some((item) => isExercise(item) && item.completed),
    )
    // The occurrence it had is the one of the first day.
    assert.equal(done.find(isExercise)!.id, exercise.id)
    const open = await listed(tasks, 'tomorrow', (items) => items.some(isExercise))
    assert.equal(open.find(isExercise)!.completed, false)
  }
  // Deleted and restored on the Mac, the series still does not show there.
  await macA.deleteTask(exercise.taskId)
  await listed(phoneA, 'deleted', (items) => items.some(({ taskId }) => taskId === exercise.taskId))
  assert.ok(!(await oneOff.titles()).some((title) => title.startsWith('Зарядка')))
  await macA.restoreTask(exercise.taskId)
  await listed(phoneA, 'tomorrow', (items) =>
    items.some(({ taskId }) => taskId === exercise.taskId),
  )
  await oneOff.close()

  // A client from before a series could change and be of weeks follows all of the below.
  const daysDevice = at.device('before-weeks')
  assert.equal((await daysDevice.session.signIn(accountA))?.id, accountA.id)
  const ofDays = daysDevice.openEarlier(schemaBeforeWeeks, {
    deleted_tasks: '1',
    subtasks: '1',
    series: '1',
  })

  // The Mac changes a series from this day on, while the iPhone marks a day offline that the new rule
  // does not give: both show the new rule and the mark.
  const [monday, wednesday] = ['2026-12-14', '2026-12-16'] as const
  const addSeries = async (title: string, kind: 'daily' | 'weekly') => {
    await macA.saveDraft({ ...newDraft('inbox', day), title, day, repeat: { kind } })
    return (await macA.createTaskFromDraft()).taskId
  }
  const ruleInFocus = (task: string) =>
    focusSql(`SELECT recurrence FROM tasks WHERE id = '${task}'`)
  /** The occurrences of a task from this day to the 20th, once they satisfy `expected`. */
  const periodOf = (tasks: Today, task: string, expected: (items: TaskListItem[]) => boolean) =>
    new Promise<TaskListItem[]>((resolve, reject) => {
      const timer = setTimeout(() => {
        stop()
        reject(new Error('The occurrences did not arrive'))
      }, 30_000)
      const watch = shownPeriod(tasks, day, '2026-12-20', day)
      const stop = watch(({ planned }) => {
        const own = planned.filter(({ taskId }) => taskId === task)
        if (!expected(own)) return
        clearTimeout(timer)
        setTimeout(() => stop())
        resolve(own)
      }, reject)
    })
  const daysIn = (items: readonly TaskListItem[]) =>
    items.map(({ scheduledOn, completed }) => scheduledOn + (completed ? ' ✓' : '')).join(', ')
  const reads = (expected: string) => (items: TaskListItem[]) => daysIn(items) === expected
  const on = async (tasks: Today, task: string, source: string) => {
    const has = ({ scheduledOn }: TaskListItem) => scheduledOn === source
    return (await periodOf(tasks, task, (items) => items.some(has))).find(has)!
  }
  const stretching = await addSeries('Растяжка', 'daily')
  await on(phoneA, stretching, nextDay)
  await link.offline()
  await phoneA.setCompleted((await on(phoneA, stretching, nextDay)).id, true)
  await macA.setSchedule((await on(macA, stretching, day)).id, {
    day,
    plannedTime: null,
    repeat: { kind: 'days', days: [1, 3] },
  })
  await delivered(macA)
  await link.online()
  for (const tasks of [macA, phoneA])
    await periodOf(tasks, stretching, reads(`${nextDay} ✓, ${monday}, ${wednesday}`))
  assert.equal(
    ruleInFocus(stretching),
    `[{"from":"${day}","kind":"days","days":[1,3]}]`,
    'the change of the first day kept a segment',
  )

  // Ended with the 14th on the Mac, it goes on by another rule on the iPhone, which did not know: a
  // conflict of the rule, over which a mark of the iPhone still arrives.
  await link.offline()
  const last = await on(macA, stretching, monday)
  await macA.setSchedule(last.id, { day: monday, plannedTime: null, repeat: null })
  await phoneA.setSchedule((await on(phoneA, stretching, monday)).id, {
    day: monday,
    plannedTime: null,
    repeat: { kind: 'daily' },
  })
  await delivered(macA)
  await link.online()
  const contestedRule = await periodOf(phoneA, stretching, (items) =>
    items.some(({ delivery }) => delivery.state === 'conflict'),
  )
  assert.ok(contestedRule.some(({ scheduledOn }) => scheduledOn === '2026-12-15'))
  await phoneA.setCompleted((await on(phoneA, stretching, wednesday)).id, true)
  const endedOnMac = await periodOf(
    macA,
    stretching,
    reads(`${nextDay} ✓, ${monday}, ${wednesday} ✓`),
  )
  // The one it ended with is a one-off task with the same id.
  assert.deepEqual([endedOnMac[1]!.id, endedOnMac[1]!.series], [last.id, null])
  assert.equal(
    ruleInFocus(stretching),
    `[{"from":"${day}","kind":"days","days":[1,3]},{"from":"${monday}","kind":"none","last":"day"}]`,
  )

  // Dragged to another day on the Mac while the iPhone gives its series a time, which the Mac does not
  // know: a move is of the day alone, so both stay.
  const warmUp = await addSeries('Разминка', 'daily')
  await on(phoneA, warmUp, monday)
  await link.offline()
  const { id: dragged } = await on(macA, warmUp, monday)
  await phoneA.setSchedule((await on(phoneA, warmUp, day)).id, { day, plannedTime: 600, repeat })
  const toTuesday = await macA.moveTask({ occurrence: dragged, from: monday, to: d15 })
  await delivered(macA)
  await link.online()
  for (const tasks of [macA, phoneA])
    await periodOf(tasks, warmUp, (items) =>
      items.some(
        ({ id, scheduledOn, plannedTime, delivery }) =>
          id === dragged &&
          scheduledOn === d15 &&
          plannedTime === 600 &&
          delivery.state === 'confirmed',
      ),
    )
  assert.equal(ruleInFocus(warmUp), `[{"from":"${day}","kind":"daily","time":600}]`)
  // Both move it before either heard of the other: a conflict, and the undo of an earlier move does not
  // go over it.
  await link.offline()
  await macA.moveTask({ occurrence: dragged, from: d15, to: wednesday })
  await phoneA.moveTask({ occurrence: dragged, from: d15, to: nextDay })
  await delivered(macA)
  await link.online()
  await periodOf(phoneA, warmUp, (items) =>
    items.some(
      ({ id, scheduledOn, delivery }) =>
        id === dragged && scheduledOn === nextDay && delivery.state === 'conflict',
    ),
  )
  assert.equal(
    focusSql(`SELECT scheduled_on FROM task_occurrences WHERE id = '${dragged}'`),
    wednesday,
  )
  await assert.rejects(macA.undoMove(toTuesday), new RegExp(movedElsewhereProblem))

  // Once a week: one occurrence of the week without a day, and without a row until it gets something.
  const week = '2026-12-07'
  const review = await addSeries('Обзор недели', 'weekly')
  const isReview = (item: TaskListItem) => item.taskId === review
  const reviewIn = async (
    tasks: Today,
    list: ListContext,
    expected: (item: TaskListItem) => boolean = () => true,
  ) => {
    const found = (item: TaskListItem) => isReview(item) && expected(item)
    return (await listed(tasks, list, (items) => items.some(found))).find(found)!
  }
  const weeksInFocus = () =>
    focusSql(
      `SELECT string_agg(source_on || ' ' || COALESCE(scheduled_on::text, '-') || ' ' || completed::int || ' ' || skipped::int, ', ' ORDER BY source_on) FROM task_occurrences WHERE task_id = '${review}'`,
    )
  const thisWeek = await reviewIn(phoneA, 'today')
  assert.equal(thisWeek.id, occurrenceId(review, { period: 'week', on: week }))
  assert.equal(thisWeek.scheduledOn, null)
  assert.equal(weeksInFocus(), '')

  // A day of the week from the iPhone, given up on the Mac: it is of no day on both again.
  const weekly = { kind: 'weekly' } as const
  await phoneA.setSchedule(thisWeek.id, { day: d12, plannedTime: null, repeat: weekly })
  const planned = await reviewIn(macA, 'next7', ({ scheduledOn }) => scheduledOn === d12)
  assert.equal(planned.id, thisWeek.id)
  await macA.setSchedule(thisWeek.id, { day: null, plannedTime: null, repeat: weekly })
  for (const tasks of [macA, phoneA])
    await reviewIn(
      tasks,
      'today',
      ({ scheduledOn, delivery }) => scheduledOn === null && delivery.state === 'confirmed',
    )
  assert.equal(weeksInFocus(), `${week} - 0 0`)

  // Skipped on the Mac and done on the iPhone, which did not know: a conflict, each with its own.
  await link.offline()
  await macA.setSkipped(thisWeek.id, true)
  await phoneA.setCompleted(thisWeek.id, true)
  await delivered(macA)
  await link.online()
  // The answer of Focus tells of the mark, the checkpoint after it also of the skip.
  const reviewOnPhone = await reviewIn(phoneA, 'completed', ({ delivery }) => 'skipped' in delivery)
  assert.deepEqual(reviewOnPhone.delivery, { state: 'conflict', confirmed: false, skipped: true })
  assert.equal((await reviewIn(macA, 'today')).skipped, true)
  assert.equal(weeksInFocus(), `${week} - 0 1`)

  // The next week skipped on both offline is skipped once, without a conflict.
  await link.offline()
  const nextWeek = occurrenceId(review, { period: 'week', on: monday })
  for (const tasks of [macA, phoneA]) {
    assert.equal((await reviewIn(tasks, 'all')).id, nextWeek)
    await tasks.setSkipped(nextWeek, true)
  }
  await delivered(macA)
  await link.online()
  await delivered(phoneA)
  assert.equal(weeksInFocus(), `${week} - 0 1, ${monday} - 0 1`)
  // The week after that stands for the series on both: neither skip came back as open.
  const after = occurrenceId(review, { period: 'week', on: '2026-12-21' })
  for (const tasks of [macA, phoneA])
    await reviewIn(tasks, 'all', ({ id, delivery }) => id === after && delivery.state !== 'pending')

  // Focus takes no day outside the week, whatever client sends it.
  const outside = await phone.applyTaskChanges([
    {
      id: randomUUID(),
      table: 'task_occurrences',
      op: 'put',
      row_id: after,
      data: {
        task_id: review,
        period: 'week',
        source_on: '2026-12-21',
        scheduled_on: '2026-12-28',
        completed: false,
        skipped: false,
      },
    },
  ])
  assert.ok(Array.isArray(outside))
  assert.deepEqual(
    outside.map((outcome) => outcome.status === 'conflict' && outcome.confirmed.scheduled_on),
    [null],
  )

  // The earlier client has both tasks with their rules, the marked days, and no week, which it would
  // take for a day. What it does there keeps the rules and arrives.
  await waitFor(async () => (await ofDays.series(review)).rule === ruleInFocus(review))
  await waitFor(async () => (await ofDays.series(stretching)).rule === ruleInFocus(stretching))
  assert.deepEqual((await ofDays.series(review)).rows, [])
  assert.deepEqual((await ofDays.series(stretching)).rows, [`day ${nextDay}`, `day ${wednesday}`])
  await ofDays.markDay(accountA.id, walk.taskId, d15)
  await ofDays.rename(review, 'Обзор недели и почты')
  // The first week of a task it knew as a one-off one is there until it is skipped: it would be an open
  // task. Taken back, it is there again, and its mark arrives.
  const summary = await macA.createTask({ title: 'Сводка', day })
  await waitFor(async () => (await ofDays.list(day)).some(({ id }) => id === summary.id))
  await macA.setSchedule(summary.id, { day, plannedTime: null, repeat: weekly })
  const rowsThere = async () => (await ofDays.series(summary.taskId)).rows.join()
  await waitFor(async () => (await ofDays.list(day)).every(({ id }) => id !== summary.id))
  assert.equal(await rowsThere(), 'first')
  await macA.setSkipped(summary.id, true)
  await waitFor(async () => (await rowsThere()) === '')
  await listed(phoneA, 'today', (items) =>
    items.some(({ id, skipped }) => id === summary.id && skipped),
  )
  await macA.setSkipped(summary.id, false)
  await waitFor(async () => (await rowsThere()) === 'first')
  await ofDays.mark(summary.id, true)
  await waitFor(async () => (await ofDays.unsent()) === 0)
  for (const tasks of [macA, phoneA]) {
    await listed(tasks, 'completed', (items) =>
      items.some(({ id, skipped }) => id === summary.id && !skipped),
    )
    await listed(tasks, 'completed', (items) =>
      items.some(({ taskId, series }) => taskId === walk.taskId && series?.on === d15),
    )
    const renamed = await reviewIn(tasks, 'all', ({ title }) => title === 'Обзор недели и почты')
    assert.equal(renamed.series?.period, 'week')
  }
  await ofDays.close()

  // B neither sees the series of A nor marks a day of it.
  const allDaysNow = daysOfWalk()
  assert.ok(allDaysNow.startsWith(allDays))
  const seriesOfB = at.device('mac-b-series')
  assert.equal((await seriesOfB.session.signIn(accountB))?.id, accountB.id)
  const markedByB = await seriesOfB.applyTaskChanges(
    [nextDay, '2026-12-20'].map((source_on) => ({
      id: randomUUID(),
      table: 'task_occurrences' as const,
      op: 'put' as const,
      row_id: occurrenceId(walk.taskId, { period: 'day', on: source_on }),
      data: {
        task_id: walk.taskId,
        period: 'day' as const,
        source_on,
        scheduled_on: source_on,
        completed: true,
        skipped: false,
      },
    })),
  )
  assert.ok(Array.isArray(markedByB))
  assert.deepEqual(
    markedByB.map((outcome) => outcome.status === 'rejected' && outcome.reason),
    ['refused', 'refused'],
  )
  assert.equal(daysOfWalk(), allDaysNow)
  const weeksOfA = weeksInFocus()
  const skippedByB = await seriesOfB.applyTaskChanges([
    {
      id: randomUUID(),
      table: 'task_occurrences',
      op: 'put',
      row_id: after,
      data: {
        task_id: review,
        period: 'week',
        source_on: '2026-12-21',
        completed: false,
        skipped: true,
      },
    },
  ])
  assert.ok(Array.isArray(skippedByB))
  assert.deepEqual(
    skippedByB.map((outcome) => outcome.status === 'rejected' && outcome.reason),
    ['refused'],
  )
  assert.equal(weeksInFocus(), weeksOfA)
}
