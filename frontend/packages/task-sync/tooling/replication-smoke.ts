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
  if (!response.ok) throw new Error('Focus answered ' + response.status)
  return ((await response.json()) as { outcomes: TaskChangeOutcome[] }).outcomes
}

function addTask(owner: string, title: string) {
  const task = randomUUID()
  const occurrence = randomUUID()
  focusSql(`INSERT INTO tasks (id, owner_id, title) VALUES ('${task}', '${owner}', '${title}');
    INSERT INTO task_occurrences (id, task_id, owner_id, scheduled_on)
    VALUES ('${occurrence}', '${task}', '${owner}', '${day}');`)
  return { id: occurrence, taskId: task, title, completed: false }
}

async function until(
  tasks: ReturnType<typeof openAccountTasks>,
  expected: (list: TaskOccurrence[]) => boolean,
) {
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
  const local = { ...created, completed: false }
  for (let i = 0; (await a.unsentChanges()) > 0; i++) {
    if (i > 300) throw new Error('The created task was not delivered to Focus')
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  assert.equal(
    focusSql(`SELECT owner_id FROM task_occurrences WHERE id = '${created.id}'`),
    env('STEADY_TEST_ACCOUNT_ID'),
  )
  // The task stays listed once the checkpoint with the accepted write replaces the local row.
  await new Promise((resolve) => setTimeout(resolve, 2000))
  assert.deepEqual(await until(a, (list) => list.length === 3), [second, first, local])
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
  console.log(
    'Account tasks replicated through PowerSync, stayed per account and reopened offline.',
  )
} finally {
  await rm(dir, { recursive: true, force: true })
}
