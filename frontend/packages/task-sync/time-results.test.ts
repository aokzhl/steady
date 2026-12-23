import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'

import type {
  FinishedSession,
  ResultsQueue,
  TaskSpace,
  TimeResult,
  TimeResultsFilter,
} from './index.ts'
import { activeTimeLabel, resultsQueueLabel, storedResult } from './model/time-results.ts'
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
    title: null,
    startedAt: at('09:00:00'),
    endedAt: at('09:32:00'),
    timeZone: 'Asia/Almaty',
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

const queueOf = (tasks: TaskSpace, expected?: (queue: ResultsQueue) => boolean) =>
  when<ResultsQueue>((...on) => tasks.watchResultsQueue(...on), expected)

/** Writes a result as the end of a session does, inside a transaction of the space. */
async function add(tasks: TaskSpace, owner: string, result: FinishedSession) {
  const database = databases.get(tasks) ?? spaces.databaseOf(tasks)
  const guest = owner === 'guest'
  await resultsOf(tasks)
  await database.writeTransaction((tx) =>
    insertResult(
      tx,
      guest ? { insert: insertRow } : accountWriter(randomUUID),
      guest ? null : owner,
      result,
    ),
  )
  return result.session
}

const of = ({ taskId, id, title }: { taskId: string; id: string; title: string }) => ({
  owner: { task: taskId, occurrence: id },
  title,
})

test('a result made offline stays through a restart and reaches Focus once', async () => {
  const focus = fakeFocus()
  focus.online = false
  let mac = device('mac', focus)
  const task = await mac.createTask({ title: 'Отчёт', day: today })
  const result = sevenMinutes(of(task))
  const id = await add(mac, accountA, result)
  await mac.close()

  mac = device('mac', focus)
  const shown = { ...result, id, activeSeconds: 420, refused: null }
  const kept = [{ ...shown, delivery: { state: 'confirmed' } }]
  expect(await resultsOf(mac)).toEqual([{ ...shown, delivery: { state: 'pending' } }])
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

test('a result waits through failures of Focus and a closed session', async () => {
  const focus = fakeFocus()
  const mac = device('mac', focus)
  await sync(mac, focus)
  const failures = ['503', 'timeout', '502']
  focus.respond = () => {
    const failure = failures.shift()
    // At last the session closes, and no request leaves until the sign-in.
    focus.signedIn = failures.length > 0
    throw new Error(failure)
  }
  const id = await add(mac, accountA, sevenMinutes())
  await expect.poll(() => focus.signedIn, { timeout: 15_000 }).toBe(false)
  expect(focus.received).toEqual([])
  expect(await mac.unsentChanges()).toBe(1)
  expect(await resultsOf(mac)).toMatchObject([{ id, refused: null }])
  expect(failures).toEqual([])
  focus.respond = null
  focus.signedIn = true
  await sync(mac, focus)
  expect(focus.received.map(({ row_id: row }) => row)).toEqual([id])
  expect(await resultsOf(mac)).toMatchObject([{ id, refused: null }])
})

test('what waits is counted, told and sent at once on «Повторить»', async () => {
  const focus = fakeFocus()
  // A pause ends only when it is cut short.
  const pauses: number[] = []
  const mac = device('mac', focus, {
    sleep: (ms, signal) =>
      new Promise<void>((resolve) => {
        pauses.push(ms)
        signal.addEventListener('abort', () => resolve())
      }),
  })
  await sync(mac, focus)
  focus.respond = () => {
    throw new Error('503')
  }
  const id = await add(mac, accountA, sevenMinutes())
  await add(mac, accountA, sevenMinutes())
  await expect.poll(() => pauses.length, { timeout: 15_000 }).toBe(1)
  expect(await queueOf(mac)).toEqual({ waiting: 2, signInRequired: false, refused: 0 })
  expect((await resultsOf(mac)).map(({ delivery }) => delivery.state)).toEqual([
    'pending',
    'pending',
  ])
  mac.sendNow()
  await expect.poll(() => pauses.length).toBe(2)

  // The session closes: they wait for the sign-in, and the watches tell it without a change of a row.
  focus.signedIn = false
  mac.sendNow()
  expect(await queueOf(mac, (queue) => queue.signInRequired)).toMatchObject({ waiting: 2 })
  expect((await resultsOf(mac)).map(({ delivery }) => delivery.state)).toEqual([
    'signInRequired',
    'signInRequired',
  ])
  // The work goes on meanwhile.
  await mac.createTask({ title: 'Письмо', day: today })

  // Focus refuses one of them: it waits no more, and nothing sends it again.
  focus.signedIn = true
  focus.respond = (operations) =>
    operations.map((operation) =>
      operation.row_id === id
        ? { id: operation.id, status: 'rejected', reason: 'invalid' }
        : focus.apply(operation),
    )
  mac.sendNow()
  expect(await queueOf(mac, ({ waiting }) => waiting === 0)).toEqual({
    waiting: 0,
    signInRequired: false,
    refused: 1,
  })
  mac.sendNow()
  expect((await resultsOf(mac)).find((each) => each.id === id)?.delivery).toEqual({
    state: 'rejected',
    reason: 'invalid',
  })
})

test('the queue of results reads as in the design', () => {
  const labels = [0, 1, 2, 5, 11, 21].map((waiting) => resultsQueueLabel({ waiting }))
  expect(labels).toEqual([
    null,
    '1 результат ожидает отправки',
    '2 результата ожидают отправки',
    '5 результатов ожидают отправки',
    '11 результатов ожидают отправки',
    '21 результат ожидает отправки',
  ])
})

test('a result that waits does not make its task wait', async () => {
  const focus = fakeFocus()
  const mac = device('mac', focus)
  const task = await mac.createTask({ title: 'Отчёт', day: today })
  await sync(mac, focus)
  focus.online = false
  await add(mac, accountA, sevenMinutes(of(task)))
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
    focus.respond = (operations) =>
      operations.map((operation) =>
        operation.table === 'time_tool_results'
          ? { id: operation.id, status: 'rejected', reason }
          : focus.apply(operation),
      )
    const result = sevenMinutes(of(task))
    const id = await add(mac, accountA, result)
    await expect.poll(() => mac.unsentChanges(), { timeout: 15_000 }).toBe(0)
    const refused = {
      ...result,
      id,
      activeSeconds: 420,
      refused: reason,
      delivery: { state: 'rejected', reason },
    }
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
  const result = sevenMinutes(of(task))
  const id = await add(guest, 'guest', result)
  expect(await resultsOf(guest)).toEqual([
    { ...result, id, activeSeconds: 420, refused: null, delivery: { state: 'local' } },
  ])
  expect(await queueOf(guest)).toEqual({ waiting: 0, signInRequired: false, refused: 0 })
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
  const spent = (startedAt: string, endedAt: string, task: Partial<FinishedSession> = {}) =>
    add(guest, 'guest', sevenMinutes({ startedAt, endedAt, segments: [], ...task }))
  const night = await spent('2026-12-23T23:50:00.000Z', '2026-12-24T00:10:00.000Z')
  const morning = await spent(at('09:00:00'), at('09:32:00'), of(task))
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

type Example = { about: string; finished: FinishedSession; stored: Record<string, unknown> }
const examples: Example[] = JSON.parse(
  readFileSync(
    new URL('../../../contracts/examples/time-tool-results.json', import.meta.url),
    'utf8',
  ),
)

// `test_time_results.py` of Focus takes each `stored` of them.
test.each(examples)('is stored as Focus takes it: $about', ({ finished, stored }) => {
  expect(storedResult(finished)).toEqual(stored)
})

test('a refused result does not take the mark of its transaction along', async () => {
  const focus = fakeFocus()
  let moment = Date.parse(at('09:00:00'))
  const mac = device('mac', focus, { now: () => new Date(moment) })
  const task = await mac.createTask({ title: 'Отчёт', day: today })
  await sync(mac, focus)
  focus.respond = (operations) =>
    operations.map((operation) =>
      operation.table === 'time_tool_results'
        ? { id: operation.id, status: 'rejected', reason: 'invalid' }
        : focus.apply(operation),
    )
  await mac.startSession({ tool: 'stopwatch', occurrence: task.id })
  moment += 1100
  await mac.setCompleted(task.id, true)
  await sync(mac, focus)
  expect(focus.rows.get(task.id)?.values).toMatchObject({ completed: true })
  expect(await detailsOf(mac, task.id)).toMatchObject({
    completed: true,
    deliveries: { completed: { state: 'confirmed' } },
  })
  expect(await resultsOf(mac)).toMatchObject([
    { refused: 'invalid', endReason: 'owner_completed', activeSeconds: 1 },
  ])
})

test('a result that cannot be read does not hide the others', async () => {
  const guest = spaces.open('guest')
  await add(guest, 'guest', sevenMinutes())
  const broken = await add(guest, 'guest', sevenMinutes({ tool: 'pomodoro' }))
  await spaces
    .databaseOf(guest)
    .execute('UPDATE time_tool_results SET plan = ?, segments = ? WHERE id = ?', [
      '{"work":NaN}',
      'null',
      broken,
    ])
  const results = await resultsOf(guest)
  expect(results).toHaveLength(2)
  expect(results.find(({ id }) => id === broken)).toMatchObject({
    activeSeconds: 420,
    plan: null,
    segments: [],
  })
})

test('the active time never tells more than was counted', () => {
  const labels = [0, 59, 60, 119, 420, 6000].map((activeSeconds) =>
    activeTimeLabel({ activeSeconds }),
  )
  expect(labels).toEqual(['Меньше минуты', 'Меньше минуты', '1 мин', '1 мин', '7 мин', '100 мин'])
})
