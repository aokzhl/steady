// The devices of the check: each has its own session and its own SQLite file per account.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import type { Schema } from '@powersync/common'
import { PowerSyncDatabase } from '@powersync/node'
import { createNativeSession, type SessionApi, type SessionState } from '@steady/native-session'

import {
  openAccountTasks,
  type TaskSpace,
  type SyncToken,
  taskSchema,
  type TaskChangeOperation,
  type TaskChangeOutcome,
  type TaskOccurrence,
} from '../../index.ts'
import { openLegacyClient } from '../legacy-client.ts'
import { shownDay } from '../watches.ts'
import { accountA, accountB, day, env, focusSql, stand, type Origins } from './stand.ts'

/** The HTTP side of one device, as the platform ports implement it; 401 answers null. */
function httpApi(origins: Origins) {
  // `focusSql` stops this process while it runs. Once that takes longer than the services keep an idle
  // connection, 5 seconds, the next request would go into a closed one: each has a connection of its own.
  const headersWith = (access?: string) => ({
    connection: 'close',
    ...(access ? { authorization: 'Bearer ' + access } : {}),
  })
  const call = async (service: 'sso' | 'focus', path: string, init: RequestInit) =>
    fetch(origins[service] + path, { ...init, signal: AbortSignal.timeout(10_000) })
  const post = (body: unknown, access?: string): RequestInit => ({
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headersWith(access) },
    body: JSON.stringify(body),
  })
  const answer = async <T>(response: Response) => {
    if (response.status === 401) return null
    if (!response.ok) throw new Error(`${response.url} answered ${response.status}`)
    return (await response.json()) as T
  }
  const session: SessionApi = {
    signIn: async (credentials) => answer(await call('sso', '/sessions', post(credentials))),
    refresh: async (refresh_token) =>
      answer(await call('sso', '/sessions/refresh', post({ refresh_token }))),
    account: async (access) =>
      answer(await call('focus', '/account', { headers: headersWith(access) })),
    async revoke(refresh_token) {
      const response = await call('sso', '/sessions/logout', post({ refresh_token }))
      if (response.status !== 204) throw new Error('sso did not confirm the sign-out')
    },
  }
  return {
    session,
    syncToken: async (access: string) =>
      answer<SyncToken>(await call('sso', '/sync-tokens', post({}, access))),
    async applyTaskChanges(access: string, operations: TaskChangeOperation[]) {
      const response = await call('focus', '/task-changes', post({ operations }, access))
      if (response.status === 422) return 'invalid' as const
      return (await answer<{ outcomes: TaskChangeOutcome[] }>(response))?.outcomes ?? null
    },
  }
}

/**
 * The tasks of an account space planned for the day: one watch for as long as the space is open.
 * `until` waits for this same list to match, as the open screen of the app would show it.
 */
function openToday(tasks: TaskSpace) {
  let list: TaskOccurrence[] | null = null
  let failure: Error | null = null
  const changed = new Set<() => void>()
  const watch = shownDay(tasks, day)
  watch(
    (next) => {
      list = next
      for (const check of changed) check()
    },
    (error) => {
      failure = error
      for (const check of changed) check()
    },
  )
  return {
    ...tasks,
    until: (expected: (list: TaskOccurrence[]) => boolean) =>
      new Promise<TaskOccurrence[]>((resolve, reject) => {
        const check = () => {
          if (failure) reject(failure)
          else if (list && expected(list)) resolve(list)
          else return
          clearTimeout(timer)
          changed.delete(check)
        }
        const timer = setTimeout(() => {
          changed.delete(check)
          reject(new Error('Timed out, last list: ' + JSON.stringify(list)))
        }, 30_000)
        changed.add(check)
        check()
      }),
  }
}

/** A device with its own session and one task file per account, like the Mac and the iPhone. */
function device(name: string, origins: Origins, dir: string) {
  const http = httpApi(origins)
  const databases = new Map<string, PowerSyncDatabase>()
  let saved: SessionState = { tokens: null, pendingRevocations: [] }
  const session = createNativeSession({
    api: http.session,
    vault: { read: async () => saved, write: async (state) => void (saved = state) },
  })
  const send = (operations: TaskChangeOperation[]) =>
    session.authorized((access) => http.applyTaskChanges(access, operations))
  const databaseFile = (account: string, schema: Schema) =>
    new PowerSyncDatabase({
      schema,
      database: {
        dbFilename: `${name}-${account}.sqlite`,
        dbLocation: dir,
        implementation: { type: 'node:sqlite' },
      },
    })
  return {
    session,
    /** Sends operations to Focus with the device session, as the upload of a space would. */
    applyTaskChanges: send,
    syncToken: () => session.authorized(http.syncToken),
    /** The file of the open space of an account. */
    databaseOf: (account: string) => databases.get(account)!,
    open(account: string) {
      const database = databaseFile(account, taskSchema)
      databases.set(account, database)
      return openToday(
        openAccountTasks({
          database,
          owner: account,
          endpoint: origins.sync,
          newId: randomUUID,
          issueSyncToken: () => session.authorized(http.syncToken),
          authorized: session.authorized,
          applyTaskChanges: http.applyTaskChanges,
        }),
      )
    },
    /** The file of A as an earlier build of the app opens it, with the schema that build had. */
    openEarlier: (schema: Schema, params?: Record<string, string>, applyTaskChanges = send) =>
      openLegacyClient({
        database: databaseFile(accountA.id, schema),
        credentials: async () => {
          const token = await session.authorized(http.syncToken)
          return token && { endpoint: stand.sync, token: token.token }
        },
        applyTaskChanges,
        newId: randomUUID,
        params,
      }),
  }
}

/**
 * Starts tooling/device-link.mjs in front of the stand: the origins of one device that the
 * check can take offline, back online or to a session that sso has closed.
 */
export async function startDeviceLink() {
  const tool = fileURLToPath(new URL('../../../../../tooling/device-link.mjs', import.meta.url))
  const link = spawn(
    process.execPath,
    [
      tool,
      env('STEADY_API_KEY_FILE'),
      env('STEADY_API_CA_FILE'),
      stand.sso,
      stand.focus,
      stand.sync,
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] },
  )
  // The tool reports each switch on stderr: `device link: <mode>`.
  let switched: ((mode: string) => void) | null = null
  createInterface({ input: link.stderr }).on('line', (line) => {
    console.error(line)
    const mode = /^device link: (.+)$/.exec(line)?.[1]
    if (mode) switched?.(mode)
  })
  const lines = createInterface({ input: link.stdout })[Symbol.asyncIterator]()
  const [sso, focus, sync] = await Promise.all([lines.next(), lines.next(), lines.next()]).then(
    (read) => read.map(({ value }) => value as string | undefined),
  )
  if (!sso || !focus || !sync) throw new Error('tooling/device-link.mjs did not start')
  const signal = (name: NodeJS.Signals, mode: string) =>
    new Promise<void>((resolve) => {
      switched = (reported) => {
        if (reported !== mode) return
        switched = null
        resolve()
      }
      link.kill(name)
    })
  return {
    origins: { sso, focus, sync },
    offline: () => signal('SIGUSR1', 'offline'),
    online: () => signal('SIGUSR2', 'online'),
    closeSession: () => signal('SIGHUP', 'closed-session'),
    stop: () => link.kill(),
  }
}

function addTask(owner: string, title: string): TaskOccurrence {
  const task = randomUUID()
  const occurrence = randomUUID()
  focusSql(`INSERT INTO tasks (id, owner_id, title) VALUES ('${task}', '${owner}', '${title}');
    INSERT INTO task_occurrences (id, task_id, owner_id, scheduled_on)
    VALUES ('${occurrence}', '${task}', '${owner}', '${day}');`)
  return {
    id: occurrence,
    taskId: task,
    title,
    priority: null,
    project: null,
    labels: [],
    completed: false,
    delivery: { state: 'confirmed' },
    scheduledOn: day,
    plannedTime: null,
    skipped: false,
    series: null,
    ended: null,
    completedAt: null,
    deletedAt: null,
    parent: null,
    children: [],
  }
}

/**
 * The Mac and the iPhone signed in to A with both spaces open and two tasks there, and B with one: what
 * every section starts from. Each run of the check begins with it, so accounts A and B are empty here.
 */
export async function openDevices(link: DeviceLink, dir: string) {
  const mac = device('mac', stand, dir)
  const phone = device('iphone', link.origins, dir)
  assert.equal((await mac.session.signIn(accountA))?.id, accountA.id)
  assert.equal((await phone.session.signIn(accountA))?.id, accountA.id)

  const syncTokenA = await mac.syncToken()
  const focusAccount = await fetch(stand.focus + '/account', {
    headers: { authorization: 'Bearer ' + syncTokenA?.token, connection: 'close' },
  })
  assert.equal(focusAccount.status, 401, 'Focus must not accept a sync token')

  // Tasks of A in Focus reach the open Today of the Mac; the task of B does not.
  const first = addTask(accountA.id, 'Задача A')
  const taskB = addTask(accountB.id, 'Задача B')
  const macA = mac.open(accountA.id)
  assert.deepEqual(await macA.until((list) => list.length > 0), [first])
  const second = addTask(accountA.id, 'Ещё задача A')
  assert.deepEqual(await macA.until((list) => list.length === 2), [second, first])

  return {
    dir,
    link,
    mac,
    phone,
    macA,
    /** A section that opens the file again leaves the open one here. */
    phoneA: phone.open(accountA.id),
    tasksOfA: [second, first],
    taskB,
    /** One more device of its own on the stand, not signed in yet. */
    device: (name: string) => device(name, stand, dir),
  }
}

type DeviceLink = Awaited<ReturnType<typeof startDeviceLink>>
export type Today = ReturnType<typeof openToday>
export type Devices = Awaited<ReturnType<typeof openDevices>>
