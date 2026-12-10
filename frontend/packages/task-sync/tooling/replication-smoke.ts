// Run by tooling/task-sync-smoke.sh against real sso, Focus, PostgreSQL and PowerSync.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PowerSyncDatabase } from '@powersync/node'

import {
  openAccountTasks,
  type AccountTasks,
  taskSchema,
  type TaskChangeOperation,
  type TaskChangeOutcome,
  type TaskOccurrence,
} from '../index.ts'

const env = (name: string) => {
  const value = process.env[name]
  if (!value) throw new Error(`Set ${name}`)
  return value
}
const sso = env('STEADY_SSO_ORIGIN')
const focus = env('STEADY_FOCUS_ORIGIN')
const sync = env('STEADY_SYNC_ORIGIN')
const container = env('STEADY_POSTGRES_CONTAINER')
const day = '2026-12-10'

async function signIn(email: string, password: string) {
  const response = await fetch(sso + '/sessions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  })
  assert.equal(response.status, 200, 'sign-in for ' + email)
  return ((await response.json()) as { access_token: string }).access_token
}

async function syncToken(access: string) {
  const response = await fetch(sso + '/sync-tokens', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + access },
  })
  assert.equal(response.status, 200)
  return ((await response.json()) as { token: string }).token
}

function focusSql(sql: string) {
  return execFileSync('docker', [
    'exec',
    container,
    'psql',
    '-X',
    '-q',
    '-tA',
    '-v',
    'ON_ERROR_STOP=1',
    '-U',
    'focus',
    '-d',
    'focus',
    '-c',
    sql,
  ])
    .toString()
    .trim()
}

/** Focus `POST /task-changes` over HTTP, as the platform ports implement it. */
async function applyTaskChanges(access: string, operations: TaskChangeOperation[]) {
  const response = await fetch(focus + '/task-changes', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + access, 'content-type': 'application/json' },
    body: JSON.stringify({ operations }),
  })
  if (response.status === 401) return null
  if (response.status === 422) return 'invalid' as const
  if (!response.ok) throw new Error('Focus answered ' + response.status)
  return ((await response.json()) as { outcomes: TaskChangeOutcome[] }).outcomes
}

function addTask(owner: string, title: string) {
  const task = randomUUID()
  const occurrence = randomUUID()
  focusSql(`INSERT INTO tasks (id, owner_id, title) VALUES ('${task}', '${owner}', '${title}');
    INSERT INTO task_occurrences (id, task_id, owner_id, scheduled_on)
    VALUES ('${occurrence}', '${task}', '${owner}', '${day}');`)
  return {
    id: occurrence,
    taskId: task,
    title,
    completed: false,
    delivery: { state: 'confirmed' } as const,
  }
}

const confirmed = (list: TaskOccurrence[]) =>
  list.every((task) => task.delivery.state === 'confirmed')

async function delivered(tasks: AccountTasks) {
  for (let i = 0; (await tasks.unsentChanges()) > 0; i++) {
    if (i > 300) throw new Error('The queue was not delivered to Focus')
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

async function until(tasks: AccountTasks, expected: (list: TaskOccurrence[]) => boolean) {
  let last: TaskOccurrence[] = []
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      stop()
      reject(new Error('Timed out, last list: ' + JSON.stringify(last)))
    }, 30_000)
    const stop = tasks.watchDay(
      day,
      (list) => {
        last = list
        if (!expected(list)) return
        clearTimeout(timer)
        stop()
        resolve()
      },
      reject,
    )
  })
  return last
}

const dir = await mkdtemp(join(tmpdir(), 'steady-replication-'))
const open = (name: string) =>
  new PowerSyncDatabase({
    schema: taskSchema,
    database: {
      dbFilename: name + '.sqlite',
      dbLocation: dir,
      implementation: { type: 'node:sqlite' },
    },
  })

try {
  const accessA = await signIn(env('STEADY_TEST_EMAIL'), env('STEADY_TEST_PASSWORD'))
  const accessB = await signIn(env('STEADY_TEST_EMAIL_B'), env('STEADY_TEST_PASSWORD_B'))
  const accountOf = (owner: string, access: string | null) => ({
    owner,
    endpoint: sync,
    newId: randomUUID,
    issueSyncToken: async () =>
      access === null ? null : { token: await syncToken(access), expires_in: 600 },
    authorized: async <T>(request: (token: string) => Promise<T | null>) =>
      access === null ? null : request(access),
    applyTaskChanges,
  })

  const syncTokenA = await syncToken(accessA)
  const focusAccount = await fetch(focus + '/account', {
    headers: { authorization: 'Bearer ' + syncTokenA },
  })
  assert.equal(focusAccount.status, 401, 'Focus must not accept a sync token')

  const first = addTask(env('STEADY_TEST_ACCOUNT_ID'), 'Задача A')
  const other = addTask(env('STEADY_TEST_ACCOUNT_ID_B'), 'Задача B')

  const a = openAccountTasks({
    database: open(env('STEADY_TEST_ACCOUNT_ID')),
    ...accountOf(env('STEADY_TEST_ACCOUNT_ID'), accessA),
  })
  assert.deepEqual(await until(a, (list) => list.length > 0), [first])

  const second = addTask(env('STEADY_TEST_ACCOUNT_ID'), 'Ещё задача A')
  assert.deepEqual(await until(a, (list) => list.length === 2), [second, first])

  const created = await a.createTask({ title: 'Создано на клиенте', day })
  assert.deepEqual(created.delivery, { state: 'pending' })
  const local = { ...created, delivery: { state: 'confirmed' } as const }
  await delivered(a)
  assert.equal(
    focusSql(`SELECT owner_id FROM task_occurrences WHERE id = '${created.id}'`),
    env('STEADY_TEST_ACCOUNT_ID'),
  )
  // The task stays listed once the checkpoint with the accepted write replaces the local row,
  // and only that checkpoint ends «Ожидает отправки».
  assert.deepEqual(await until(a, (list) => list.length === 3 && confirmed(list)), [
    second,
    first,
    local,
  ])
  await a.close()

  const b = openAccountTasks({
    database: open(env('STEADY_TEST_ACCOUNT_ID_B')),
    ...accountOf(env('STEADY_TEST_ACCOUNT_ID_B'), accessB),
  })
  assert.deepEqual(await until(b, (list) => list.length > 0), [other])
  await b.close()

  const offline = openAccountTasks({
    database: open(env('STEADY_TEST_ACCOUNT_ID')),
    ...accountOf(env('STEADY_TEST_ACCOUNT_ID'), null),
  })
  assert.deepEqual(await until(offline, (list) => list.length === 3), [second, first, local])
  await offline.close()

  // Two devices of A, each with its own file: the Mac creates, the iPhone marks, the Mac unmarks.
  const mac = openAccountTasks({
    database: open(env('STEADY_TEST_ACCOUNT_ID')),
    ...accountOf(env('STEADY_TEST_ACCOUNT_ID'), accessA),
  })
  const phone = openAccountTasks({
    database: open('phone'),
    ...accountOf(env('STEADY_TEST_ACCOUNT_ID'), accessA),
  })
  const fromMac = await mac.createTask({ title: 'Отметить на iPhone', day })
  await delivered(mac)
  const isMarked = (completed: boolean) => (list: TaskOccurrence[]) =>
    list.some((task) => task.id === fromMac.id && task.completed === completed)
  await until(phone, isMarked(false))
  await phone.setCompleted(fromMac.id, true)
  await until(mac, isMarked(true))
  await mac.setCompleted(fromMac.id, false)
  await until(phone, isMarked(false))
  // Unmarked again right after, on top of the mark the Mac has just made.
  await phone.setCompleted(fromMac.id, true)
  await phone.setCompleted(fromMac.id, false)
  await delivered(phone)
  await until(mac, isMarked(false))
  const inFocus = () =>
    focusSql(`SELECT completed || ' ' || completed_revision FROM task_occurrences
      WHERE id = '${fromMac.id}'`)
  assert.equal(inFocus(), 'false 5')

  // A retried operation returns its first outcome and does not change the occurrence twice.
  const mark = {
    id: randomUUID(),
    table: 'task_occurrences' as const,
    op: 'patch' as const,
    row_id: fromMac.id,
    data: { completed: true },
    expected: { completed: 5 },
  }
  const answered = await applyTaskChanges(accessA, [mark])
  assert.deepEqual(answered, [{ id: mark.id, status: 'applied', revisions: { completed: 6 } }])
  assert.deepEqual(await applyTaskChanges(accessA, [mark]), answered)
  assert.equal(inFocus(), 'true 6')
  // A change made on an older revision is not applied; Focus returns the confirmed value.
  const stale = { ...mark, id: randomUUID(), data: { completed: false } }
  assert.deepEqual(await applyTaskChanges(accessA, [stale]), [
    {
      id: stale.id,
      status: 'conflict',
      confirmed: { completed: true },
      revisions: { completed: 6 },
    },
  ])
  assert.equal(inFocus(), 'true 6')
  await until(phone, isMarked(true))
  // B cannot mark the occurrence of A.
  const foreign = { ...mark, id: randomUUID(), expected: { completed: 6 } }
  assert.deepEqual(await applyTaskChanges(accessB, [foreign]), [
    { id: foreign.id, status: 'rejected' },
  ])
  await mac.close()
  await phone.close()
  console.log(
    'Account tasks replicated through PowerSync, stayed per account and reopened offline; marks travelled between two devices by field revisions.',
  )
} finally {
  await rm(dir, { recursive: true, force: true })
}
