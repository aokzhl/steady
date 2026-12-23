import { randomUUID } from 'node:crypto'
import { expect, test } from 'vitest'

import type { FinishedSession, TaskSpace, TimeResult, TimeResultsFilter } from './index.ts'
import { activeTimeLabel } from './model/time-results.ts'
import { accountWriter } from './service/account-tasks.ts'
import { insertRow } from './service/task-space.ts'
import { insertResult } from './service/time-results.ts'
import { databases, device, fakeFocus, sync } from './tooling/test-devices.ts'
import { accountA, accountB, testSpaces } from './tooling/test-spaces.ts'
import { detailsOf, itemsOf, when } from './tooling/watches.ts'

const today = '2026-12-24'
const spaces = testSpaces()

const at = (time: string) => `2026-12-24T${time}.000Z`

/** Seven minutes of work with a pause in them, begun at 9 o'clock. */
function sevenMinutes(changes: Partial<FinishedSession> = {}): FinishedSession {
  return {
    session: randomUUID(),
    tool: 'stopwatch',
    owner: null,
    startedAt: at('09:00:00'),
    endedAt: at('09:32:00'),
    timeZone: 'Asia/Almaty',
    activeSeconds: 420,
    fullPomodoros: 0,
    endReason: 'stopped',
    plan: null,
    segments: [
      { kind: 'work', startedAt: at('09:00:00'), endedAt: at('09:05:00') },
      { kind: 'work', startedAt: at('09:30:00'), endedAt: at('09:32:00') },
    ],
    ...changes,
  }
}

const resultsOf = (tasks: TaskSpace, filter: TimeResultsFilter = {}) =>
  when<TimeResult[]>((...on) => tasks.watchTimeResults(filter, ...on))

/** Writes a result as the end of a session does, inside a transaction of the space. */
async function add(tasks: TaskSpace, owner: string, result: FinishedSession) {
  const database = databases.get(tasks) ?? spaces.databaseOf(tasks)
  const id = randomUUID()
  const guest = owner === 'guest'
  await resultsOf(tasks)
  await database.writeTransaction((tx) =>
    insertResult(
      tx,
      guest ? { insert: insertRow } : accountWriter(randomUUID),
      { id, owner: guest ? null : owner },
      result,
    ),
  )
  return id
}

const ownerOf = ({ taskId, id, title }: { taskId: string; id: string; title: string }) => ({
  task: taskId,
  occurrence: id,
  title,
})

test('a result made offline stays through a restart and reaches Focus once', async () => {
  const focus = fakeFocus()
  focus.online = false
  let mac = device('mac', focus)
  const task = await mac.createTask({ title: 'Отчёт', day: today })
  const result = sevenMinutes({ owner: ownerOf(task) })
  const id = await add(mac, accountA, result)
  await mac.close()

  mac = device('mac', focus)
  const kept = [{ ...result, id, refused: null }]
  expect(await resultsOf(mac)).toEqual(kept)
  expect(await mac.unsentChanges()).toBe(3)
  // The answer is lost once: the same operation goes again.
  const lost: string[] = []
  focus.respond = (operations) => {
    if (operations[0]!.table !== 'time_tool_results' || lost.length > 0) return null
    lost.push(...operations.map(focus.apply).map((outcome) => outcome.id))
    throw new Error('connection lost')
  }
  focus.online = true
  await sync(mac, focus)
  const sent = focus.received.filter(({ table }) => table === 'time_tool_results')
  expect(sent.map((operation) => operation.id)).toEqual([lost[0], lost[0]])
  expect(sent[0]).toMatchObject({
    op: 'put',
    row_id: id,
    data: {
      task_id: task.taskId,
      occurrence_id: task.id,
      task_title: 'Отчёт',
      active_seconds: 420,
      full_pomodoros: 0,
      end_reason: 'stopped',
    },
  })
  expect(sent[0]).not.toHaveProperty('data.plan')
  // The checkpoint with it leaves one result, and another device gets the same one.
  expect(await resultsOf(mac)).toEqual(kept)
  const phone = device('phone', focus)
  await sync(phone, focus)
  expect(await resultsOf(phone, { task: task.taskId })).toEqual(kept)
})

test('a result that waits does not make its task wait', async () => {
  const focus = fakeFocus()
  const mac = device('mac', focus)
  const task = await mac.createTask({ title: 'Отчёт', day: today })
  await sync(mac, focus)
  focus.online = false
  await add(mac, accountA, sevenMinutes({ owner: ownerOf(task) }))
  expect(await mac.unsentChanges()).toBe(1)
  expect(await detailsOf(mac, task.id)).toMatchObject({ delivery: { state: 'confirmed' } })
})

test.each(['invalid', 'refused'] as const)(
  'a result Focus finally refused as %s stays and holds nothing back',
  async (reason) => {
    const focus = fakeFocus()
    const mac = device('mac', focus)
    const task = await mac.createTask({ title: 'Отчёт', day: today })
    await sync(mac, focus)
    // The task is gone for good on another device, or the whole request is refused.
    if (reason === 'refused') for (const row of [task.id, task.taskId]) focus.rows.delete(row)
    else
      focus.respond = (operations) =>
        operations[0]!.table === 'time_tool_results' ? 'invalid' : null
    const result = sevenMinutes({ owner: ownerOf(task), plan: null })
    const id = await add(mac, accountA, result)
    await expect.poll(() => mac.unsentChanges(), { timeout: 15_000 }).toBe(0)
    const refused = { ...result, id, refused: reason }
    expect(await resultsOf(mac)).toEqual([refused])

    focus.respond = null
    const other = await mac.createTask({ title: 'Письмо', day: today })
    const next = await add(mac, accountA, sevenMinutes({ endedAt: at('10:00:00') }))
    await sync(mac, focus)
    expect(await resultsOf(mac)).toMatchObject([{ id: next, refused: null }, refused])
    expect(await resultsOf(mac, { task: task.taskId })).toEqual([refused])
    expect((await itemsOf(mac, today, 'today')).map(({ id: shown }) => shown)).toContain(other.id)
  },
)

test('the results of a guest and of each account are apart, and the guest sends nothing', async () => {
  const guest = spaces.open('guest')
  const task = await guest.createTask({ title: 'Отчёт', day: today })
  const result = sevenMinutes({ owner: ownerOf(task) })
  const id = await add(guest, 'guest', result)
  expect(await resultsOf(guest)).toEqual([{ ...result, id, refused: null }])
  expect(await guest.unsentChanges()).toBe(0)
  const a = spaces.open(accountA)
  await add(a, accountA, sevenMinutes())
  expect(await a.unsentChanges()).toBe(1)
  expect(await resultsOf(spaces.open(accountB))).toEqual([])
  expect(await resultsOf(a)).toHaveLength(1)
})

test('results are chosen by the task, the period and their number, the last ones first', async () => {
  const guest = spaces.open('guest')
  const task = await guest.createTask({ title: 'Отчёт', day: today })
  const spent = (startedAt: string, endedAt: string, owner: FinishedSession['owner'] = null) =>
    add(guest, 'guest', sevenMinutes({ startedAt, endedAt, owner }))
  const night = await spent('2026-12-23T23:50:00.000Z', '2026-12-24T00:10:00.000Z')
  const morning = await spent(at('09:00:00'), at('09:32:00'), ownerOf(task))
  const evening = await spent(at('18:00:00'), at('19:00:00'))
  // As a checkpoint brings a moment, with microseconds.
  await spaces
    .databaseOf(guest)
    .execute('UPDATE time_tool_results SET started_at = ?, ended_at = ? WHERE id = ?', [
      '2026-12-24T18:00:00.000000Z',
      '2026-12-24T19:00:00.000000Z',
      evening,
    ])
  const ids = async (filter?: TimeResultsFilter) =>
    (await resultsOf(guest, filter)).map(({ id }) => id)
  expect(await ids()).toEqual([evening, morning, night])
  expect(await ids({ limit: 2 })).toEqual([evening, morning])
  expect(await ids({ task: task.taskId })).toEqual([morning])
  expect(await ids({ from: at('00:00:00'), until: at('18:00:00') })).toEqual([morning, night])
  expect(await ids({ from: at('00:10:00'), until: '2026-12-25T00:00:00.000Z' })).toEqual([
    evening,
    morning,
  ])
  expect(await ids({ from: at('19:00:00') })).toEqual([])
  const [shown] = await resultsOf(guest)
  expect(shown).toMatchObject({ startedAt: at('18:00:00'), endedAt: at('19:00:00') })
})

test('the active time never tells more than was counted', () => {
  const labels = [0, 59, 60, 119, 420, 6000].map((activeSeconds) =>
    activeTimeLabel({ activeSeconds }),
  )
  expect(labels).toEqual(['Меньше минуты', 'Меньше минуты', '1 мин', '1 мин', '7 мин', '100 мин'])
})
