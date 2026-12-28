import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import type { TaskSpace, TimeReport } from '../../index.ts'
import { addDays } from '../../model/calendar-day.ts'
import { newDraft } from '../../model/task-draft.ts'
import { defaultPlan } from '../../model/time-session.ts'
import { schemaBeforePomodoroPlans, schemaBeforeSeriesSubtasks } from '../legacy-client.ts'
import { calendarOf } from '../watches.ts'
import type { Devices } from './devices.ts'
import {
  waitFor,
  listed,
  shownTask,
  resultsOf,
  counted,
  sessionOf,
  resultsQueue,
  monthReport,
  work,
  delivered,
  details,
} from './shown.ts'
import { accountA, accountB, day, focusSql } from './stand.ts'

/**
 * The time of the stopwatch arrives once on both devices, the offline one of the iPhone with the mark of its
 * task, a day of a series gets its row before its result, B gets none and can add none, and a client from
 * before the results gets no row it does not know. A result of the iPhone waits through a restart and through B
 * and comes to the open history of the Mac once, and the reports of both devices are the same, with the time of
 * a task that is gone. The report counts every result of A, so no section before this one may leave any.
 */
export async function results(at: Devices) {
  const { phone, link, macA } = at
  let { phoneA } = at

  // Results of the time tools (#183): the client of the build before follows, without their rows.
  const lastDevice = at.device('before-results')
  assert.equal((await lastDevice.session.signIn(accountA))?.id, accountA.id)
  const lastBuild = lastDevice.openEarlier(schemaBeforeSeriesSubtasks, {
    deleted_tasks: '1',
    subtasks: '1',
    series: '1',
    weeks: '1',
  })

  const worked = await macA.createTask({ title: 'Учёт времени', day })
  const onMac = await work(macA, worked.id)
  await macA.stopSession(onMac)
  await shownTask(phoneA, worked.id, () => true)
  const [fromMac1] = await resultsOf(phoneA, worked.taskId, (results) => results.length === 1)
  assert.deepEqual(counted(await resultsOf(macA, worked.taskId)), counted([fromMac1!]))
  // The iPhone works offline and completes the task: the result and the mark leave together.
  await link.offline()
  const onPhone = await work(phoneA, worked.id)
  await phoneA.setCompleted(worked.id, true)
  const saved = await resultsOf(phoneA, worked.taskId, (results) => results.length === 2)
  assert.deepEqual(
    saved.map(({ session, endReason }) => [session, endReason]),
    [
      [onPhone, 'owner_completed'],
      [onMac, 'stopped'],
    ],
  )
  assert.equal(await sessionOf(phoneA), null)
  await link.online()
  await shownTask(macA, worked.id, ({ completed }) => completed)
  const arrived = await resultsOf(macA, worked.taskId, (results) => results.length === 2)
  assert.deepEqual(counted(arrived), counted(saved))
  await delivered(phoneA)
  // The day of a series nothing was done with gets its row before the result of it.
  const daily = { kind: 'daily' } as const
  await macA.saveDraft({ ...newDraft('today', day), title: 'Чтение вслух', day, repeat: daily })
  const reading = await macA.createTaskFromDraft()
  await macA.stopSession(await work(macA, reading.id))
  const [ofDay] = await resultsOf(phoneA, reading.taskId, (results) => results.length === 1)
  assert.equal(ofDay!.owner?.occurrence, reading.id)
  assert.equal(ofDay!.refused, null)
  // With its work the day stays on both devices, also once the series does not give it (#170). It is the
  // real day of today: the package made it.
  const worksOn = reading.scheduledOn!
  const weekday = new Date(worksOn + 'T00:00:00Z').getUTCDay() || 7
  const another = { kind: 'days', days: [((weekday + 2) % 7) + 1] } as const
  await macA.setSchedule(reading.id, { day: worksOn, plannedTime: null, repeat: another })
  for (const tasks of [macA, phoneA]) {
    const shows = async (on: string) =>
      (await calendarOf(tasks, on, on, on)).planned
        .filter(({ taskId }) => taskId === reading.taskId)
        .map(({ id }) => id)
    await waitFor(async () => (await shows(addDays(worksOn, 1))).length === 0)
    assert.deepEqual(await shows(worksOn), [reading.id])
  }
  const resultsInFocus = () =>
    focusSql(`SELECT string_agg(task_title || ' ' || end_reason || ' ' || active_seconds, ', ' ORDER BY ended_at)
    FROM time_tool_results WHERE owner_id = '${accountA.id}'`)
  const inFocus = [...[...saved].reverse(), ofDay!]
    .map((each) => `${each.title} ${each.endReason} ${each.activeSeconds}`)
    .join(', ')
  assert.equal(resultsInFocus(), inFocus)
  // B gets none of them, and neither adds one to a task of A nor takes the id of one.
  const resultsOfB = at.device('mac-b-results')
  assert.equal((await resultsOfB.session.signIn(accountB))?.id, accountB.id)
  const spaceOfB = resultsOfB.open(accountB.id)
  const own = await spaceOfB.createTask({ title: 'Дело B', day })
  await spaceOfB.stopSession(await work(spaceOfB, own.id))
  await delivered(spaceOfB)
  await shownTask(spaceOfB, own.id, () => true)
  assert.equal((await resultsOf(spaceOfB, own.taskId)).length, 1)
  assert.deepEqual(await resultsOf(spaceOfB, worked.taskId), [])
  const { id: taken, startedAt, endedAt } = fromMac1!
  const values = {
    session_id: randomUUID(),
    tool: 'stopwatch' as const,
    started_at: startedAt,
    ended_at: endedAt,
    time_zone: 'UTC',
    active_seconds: 0,
    full_pomodoros: 0,
    end_reason: 'stopped' as const,
    segments: '[]',
  }
  const byB = await resultsOfB.applyTaskChanges(
    [
      { row_id: taken, data: values },
      { row_id: randomUUID(), data: { ...values, task_id: worked.taskId } },
    ].map((change) => ({
      ...change,
      id: randomUUID(),
      table: 'time_tool_results' as const,
      op: 'put' as const,
    })),
  )
  assert.ok(Array.isArray(byB))
  assert.deepEqual(
    byB.map((outcome) => outcome.status === 'rejected' && outcome.reason),
    ['refused', 'refused'],
  )
  assert.equal(resultsInFocus(), inFocus)
  await spaceOfB.close()
  // The earlier client has the task with the mark, changes it, and got no row it does not know.
  await waitFor(async () =>
    (await lastBuild.list(day)).some(({ id, completed }) => id === worked.id && completed),
  )
  assert.equal(await lastBuild.unknown('time_tool_results'), 0)
  await lastBuild.mark(worked.id, false)
  await shownTask(macA, worked.id, ({ completed }) => !completed)
  assert.equal((await resultsOf(macA, worked.taskId)).length, 2)

  // The history of the account on its devices (#184): what the iPhone counts without a network waits there
  // through a restart and through B, and the open history of the Mac gets it after the return to A.
  await link.offline()
  const waiting = await work(phoneA, worked.id)
  await phoneA.stopSession(waiting)
  await phoneA.close()
  phoneA = at.phoneA = phone.open(accountA.id)
  const states = async (tasks: TaskSpace, count: number) =>
    (await resultsOf(tasks, worked.taskId, (results) => results.length === count)).map(
      ({ id, delivery }) => [id, delivery.state],
    )
  const before = [
    [onPhone, 'confirmed'],
    [onMac, 'confirmed'],
  ]
  assert.deepEqual(await states(phoneA, 3), [[waiting, 'pending'], ...before])
  assert.equal((await resultsQueue(phoneA)).waiting, 1)
  await phoneA.close()
  await phone.session.signOut()
  await link.online()
  assert.equal((await phone.session.signIn(accountB))?.id, accountB.id)
  const phoneOfB = phone.open(accountB.id)
  await shownTask(phoneOfB, own.id, () => true)
  assert.equal((await resultsOf(phoneOfB, own.taskId, (results) => results.length > 0)).length, 1)
  assert.deepEqual(await resultsOf(phoneOfB, worked.taskId), [])
  assert.equal((await resultsQueue(phoneOfB)).waiting, 0)
  assert.equal(resultsInFocus(), inFocus)
  await phoneOfB.close()
  await phone.session.signOut()
  const openHistory = states(macA, 3)
  assert.equal((await phone.session.signIn(accountA))?.id, accountA.id)
  phoneA = at.phoneA = phone.open(accountA.id)
  assert.deepEqual(await openHistory, [[waiting, 'confirmed'], ...before])
  await delivered(phoneA)
  assert.deepEqual(await states(phoneA, 3), await states(macA, 3))
  // A result outlives its task: with the creation undone the devices know only its last title.
  const undone = await macA.createTask({ title: 'Отменённое дело', day })
  await macA.stopSession(await work(macA, undone.id))
  await resultsOf(phoneA, undone.taskId, (results) => results.length === 1)
  await macA.undoCreation(undone.taskId)
  await delivered(macA)
  await listed(phoneA, 'all', (items) => items.every(({ taskId }) => taskId !== undone.taskId))
  const [ofMac, ofPhone] = await Promise.all([macA, phoneA].map(monthReport))
  // The marks may differ: `series` leaves a week skipped on one device and done on the other.
  const counts = ({ timeline, ...report }: TimeReport) => ({
    ...report,
    sessions: timeline.filter((entry) => entry.kind === 'session'),
  })
  assert.deepEqual(counts(ofPhone!), counts(ofMac!))
  assert.deepEqual(
    ofMac!.groups.tasks
      .filter(({ key }) => key === 'task ' + undone.taskId)
      .map(({ title }) => title),
    ['Отменённое дело'],
  )
  assert.equal(ofMac!.timeline.filter((entry) => entry.kind === 'session').length, saved.length + 3)

  // Pomodoro settings of a task (#176): the client of the build before changes the task around them, and
  // they stay as the Mac chose them.
  const plan = { ...defaultPlan, work: 45 }
  await macA.setPomodoroPlan(worked.taskId, plan)
  const plansDevice = at.device('before-plans')
  assert.equal((await plansDevice.session.signIn(accountA))?.id, accountA.id)
  const beforePlans = plansDevice.openEarlier(schemaBeforePomodoroPlans, {
    deleted_tasks: '1',
    subtasks: '1',
    series: '1',
    weeks: '1',
    time_results: '1',
  })
  await waitFor(async () => (await beforePlans.list(day)).some(({ id }) => id === worked.id))
  await beforePlans.rename(worked.taskId, 'Учёт времени за год')
  await beforePlans.mark(worked.id, true)
  await waitFor(async () => (await beforePlans.unsent()) === 0)
  for (const tasks of [macA, phoneA])
    await details(
      tasks,
      ({ title, completed, pomodoroPlan, deliveries }) =>
        title === 'Учёт времени за год' &&
        completed &&
        pomodoroPlan?.work === 45 &&
        deliveries.pomodoro_plan.state === 'confirmed',
      worked.id,
    )
  assert.equal(
    focusSql(`SELECT pomodoro_plan FROM tasks WHERE id = '${worked.taskId}'`),
    JSON.stringify(plan),
  )
  await beforePlans.close()
  await lastBuild.close()
}
