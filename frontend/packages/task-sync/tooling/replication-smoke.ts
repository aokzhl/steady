// MVP acceptance criteria 27–30 on the stand of tooling/stand.sh: real sso, Focus,
// PostgreSQL and PowerSync. Two clients of this package on Node act as the Mac and the iPhone.
// Each device has its own device session (`@steady/native-session`) and its own SQLite file per
// account. The iPhone reaches the stand through tooling/device-link.mjs, so the check can take
// only the phone offline or answer it as after sso closed its session.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { PowerSyncDatabase } from '@powersync/node'
import { createNativeSession, type SessionApi, type SessionState } from '@steady/native-session'

import {
  guestImportOffer,
  guestTaskSchema,
  importGuest,
  openAccountTasks,
  openGuestTasks,
  untilFirstLoad,
  type AccountTasks,
  type TaskSpace,
  type SyncToken,
  taskSchema,
  type TaskChangeOperation,
  type TaskChangeOutcome,
  type TaskDetails,
  type ActiveSession,
  type LabelListItem,
  type ListContext,
  type Profile,
  type ProjectListItem,
  type TaskListItem,
  type TaskOccurrence,
  type ResultsQueue,
  type TimeReport,
  type TimeResult,
} from '../index.ts'
import { addDays, localDay } from '../model/calendar-day.ts'
import { signOutWarning } from '../model/delivery-note.ts'
import { labelLinkId, occurrenceId, profileId } from '../model/derived-id.ts'
import { noFilter, type ListFilter } from '../model/list-filter.ts'
import { newDraft } from '../model/task-draft.ts'
import { movedElsewhereProblem } from '../model/task-refusal.ts'
import { listKey } from '../model/task-lists.ts'
import { defaultPlan } from '../model/time-session.ts'
import {
  legacyTaskSchema,
  openLegacyClient,
  schemaBeforeLabels,
  schemaBeforePomodoroPlans,
  schemaBeforeProfiles,
  schemaBeforeProjects,
  schemaBeforeRepeats,
  schemaBeforeSubtasks,
  schemaBeforeSeriesSubtasks,
  schemaBeforeWeeks,
} from './legacy-client.ts'

const env = (name: string) => {
  const value = process.env[name]
  if (!value) throw new Error(`Set ${name}`)
  return value
}
const day = '2026-12-10'
const accountA = {
  id: env('STEADY_TEST_ACCOUNT_ID'),
  email: env('STEADY_TEST_EMAIL'),
  password: env('STEADY_TEST_PASSWORD'),
}
const accountB = {
  id: env('STEADY_TEST_ACCOUNT_ID_B'),
  email: env('STEADY_TEST_EMAIL_B'),
  password: env('STEADY_TEST_PASSWORD_B'),
}
type Origins = { sso: string; focus: string; sync: string }
const stand: Origins = {
  sso: env('STEADY_SSO_ORIGIN'),
  focus: env('STEADY_FOCUS_ORIGIN'),
  sync: env('STEADY_SYNC_ORIGIN'),
}

function focusSql(sql: string) {
  return execFileSync('docker', [
    'exec',
    env('STEADY_POSTGRES_CONTAINER'),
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

/** The HTTP side of one device, as the platform ports implement it; 401 answers null. */
function httpApi(origins: Origins) {
  const call = async (service: 'sso' | 'focus', path: string, init: RequestInit = {}) =>
    fetch(origins[service] + path, { ...init, signal: AbortSignal.timeout(10_000) })
  const post = (body: unknown, access?: string): RequestInit => ({
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(access ? { authorization: 'Bearer ' + access } : {}),
    },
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
      answer(await call('focus', '/account', { headers: { authorization: 'Bearer ' + access } })),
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
 * The open Today of an account space: one watch of the day for as long as the space is open.
 * `until` waits for this same list to match, as the open screen of the app would show it.
 */
function openToday(tasks: TaskSpace) {
  let list: TaskOccurrence[] | null = null
  let failure: Error | null = null
  const changed = new Set<() => void>()
  tasks.watchDay(
    day,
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
  return {
    session,
    /** Sends operations to Focus with the device session, as the upload of a space would. */
    applyTaskChanges: (operations: TaskChangeOperation[]) =>
      session.authorized((access) => http.applyTaskChanges(access, operations)),
    syncToken: () => session.authorized(http.syncToken),
    /** The file of the open space of an account. */
    databaseOf: (account: string) => databases.get(account)!,
    open(account: string) {
      const database = new PowerSyncDatabase({
        schema: taskSchema,
        database: {
          dbFilename: `${name}-${account}.sqlite`,
          dbLocation: dir,
          implementation: { type: 'node:sqlite' },
        },
      })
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
  }
}

/**
 * Starts tooling/device-link.mjs in front of the stand: the origins of one device that the
 * check can take offline, back online or to a session that sso has closed.
 */
async function startDeviceLink() {
  const tool = fileURLToPath(new URL('../../../../tooling/device-link.mjs', import.meta.url))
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

const confirmed = (list: TaskOccurrence[]) =>
  list.every((task) => task.delivery.state === 'confirmed')

/** Whether every task but `id`, which is in conflict, is confirmed. */
const confirmedBut = (id: string) => (list: TaskOccurrence[]) =>
  confirmed(list.filter((task) => task.id !== id))

/** How PowerSync 1.29 gives a timestamptz to clients: ISO 8601 in UTC with microseconds. */
const powerSyncMoment = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/

async function waitFor<T>(found: () => Promise<T | undefined | false>): Promise<T> {
  for (let i = 0; i < 300; i++) {
    const value = await found()
    if (value) return value
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error('Timed out')
}

/** The profile of the space once it satisfies `expected`. */
async function profileOf(tasks: TaskSpace, expected: (profile: Profile) => boolean) {
  let last: Profile | undefined
  let failure: Error | undefined
  const stop = tasks.watchProfile(
    (profile) => (last = profile),
    (error) => (failure = error),
  )
  try {
    return await waitFor(async () => {
      if (failure) throw failure
      return last && expected(last) && last
    })
  } catch (error) {
    throw new Error('No such profile, last: ' + JSON.stringify(last), { cause: error })
  } finally {
    stop()
  }
}

/** The items of `list` under `filter` for the day of the check once they satisfy `expected`. */
function listed(
  tasks: TaskSpace,
  list: ListContext,
  expected: (items: TaskListItem[]) => boolean,
  filter: ListFilter = noFilter,
) {
  return new Promise<TaskListItem[]>((resolve, reject) => {
    let last: TaskListItem[] | null = null
    const end = (settle: () => void) => {
      clearTimeout(timer)
      stop()
      settle()
    }
    const timer = setTimeout(
      () =>
        end(() => reject(new Error(`Timed out, last ${listKey(list)}: ` + JSON.stringify(last)))),
      30_000,
    )
    const stop = tasks.watchList(
      list,
      day,
      (items) => {
        last = items
        if (expected(items)) end(() => resolve(items))
      },
      (error) => end(() => reject(error)),
      filter,
    )
  })
}

/** The projects of an account, archived ones too, once they satisfy `expected`. */
function projectsOf(tasks: TaskSpace, expected: (projects: ProjectListItem[]) => boolean) {
  return new Promise<ProjectListItem[]>((resolve, reject) => {
    let last: ProjectListItem[] | null = null
    const end = (settle: () => void) => {
      clearTimeout(timer)
      stop()
      settle()
    }
    const timer = setTimeout(
      () => end(() => reject(new Error('Timed out, last projects: ' + JSON.stringify(last)))),
      30_000,
    )
    const stop = tasks.watchProjects(
      {},
      (projects) => {
        last = projects
        if (expected(projects)) end(() => resolve(projects))
      },
      (error) => end(() => reject(error)),
    )
  })
}

/** The labels of an account once they satisfy `expected`. */
function labelsOf(tasks: TaskSpace, expected: (labels: LabelListItem[]) => boolean) {
  return new Promise<LabelListItem[]>((resolve, reject) => {
    let last: LabelListItem[] | null = null
    const end = (settle: () => void) => {
      clearTimeout(timer)
      stop()
      settle()
    }
    const timer = setTimeout(
      () => end(() => reject(new Error('Timed out, last labels: ' + JSON.stringify(last)))),
      30_000,
    )
    const stop = tasks.watchLabels(
      (labels) => {
        last = labels
        if (expected(labels)) end(() => resolve(labels))
      },
      (error) => end(() => reject(error)),
    )
  })
}

/** The occurrence `id` in the open Today once Focus has confirmed it and it satisfies `expected`. */
async function shownTask(
  tasks: ReturnType<typeof openToday>,
  id: string,
  expected: (task: TaskOccurrence) => boolean,
) {
  const is = (task: TaskOccurrence) =>
    task.id === id && task.delivery.state === 'confirmed' && expected(task)
  return (await tasks.until((list) => list.some(is))).find(is)!
}

/** The results of the time tools of a task once they satisfy `expected`. */
function resultsOf(
  tasks: TaskSpace,
  task: string,
  expected: (results: TimeResult[]) => boolean = () => true,
) {
  return new Promise<TimeResult[]>((resolve, reject) => {
    let last: TimeResult[] | null = null
    const timer = setTimeout(
      () => reject(new Error('Timed out, last results: ' + JSON.stringify(last))),
      30_000,
    )
    const stop = tasks.watchTimeResults(
      { task },
      (results) => {
        last = results
        if (!expected(results)) return
        clearTimeout(timer)
        stop()
        resolve(results)
      },
      reject,
    )
  })
}
/** Without how far each got on its way: a device that made one waits for the answer, the other has it. */
const counted = (results: TimeResult[]) =>
  results.map(({ delivery: _delivery, ...result }) => result)
const sessionOf = (tasks: TaskSpace) =>
  new Promise<ActiveSession | null>((resolve, reject) => {
    const stop = tasks.watchSession((session) => {
      stop()
      resolve(session)
    }, reject)
  })
const resultsQueue = (tasks: TaskSpace) =>
  new Promise<ResultsQueue>((resolve, reject) => {
    const stop = tasks.watchResultsQueue((queue) => {
      setTimeout(() => stop())
      resolve(queue)
    }, reject)
  })
/** «Отчёт» of this month. */
const monthReport = (tasks: TaskSpace) =>
  new Promise<TimeReport>((resolve, reject) => {
    const today = new Date().toISOString().slice(0, 10)
    const stop = tasks.watchReport(
      { period: 'month', day: today, tool: null },
      (report) => {
        setTimeout(() => stop())
        resolve(report)
      },
      reject,
    )
  })
/** Works on an occurrence with the stopwatch for a second or a little more. */
async function work(tasks: TaskSpace, occurrence: string): Promise<string> {
  await tasks.startSession({ tool: 'stopwatch', occurrence })
  return waitFor(async () => {
    const session = await sessionOf(tasks)
    return session !== null && session.activeMs >= 1000 && session.id
  })
}
const labelNames = (task: TaskOccurrence) => (task.labels ?? []).map(({ name }) => name).join()

async function delivered(tasks: AccountTasks) {
  for (let i = 0; (await tasks.unsentChanges()) > 0; i++) {
    // The machines of CI take over ten seconds for a request of a hundred changes.
    if (i > 1800) throw new Error('The queue was not delivered to Focus')
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
}

const dir = await mkdtemp(join(tmpdir(), 'steady-two-devices-'))
let link: Awaited<ReturnType<typeof startDeviceLink>> | undefined
try {
  link = await startDeviceLink()
  const mac = device('mac', stand, dir)
  const phone = device('iphone', link.origins, dir)
  assert.equal((await mac.session.signIn(accountA))?.id, accountA.id)
  assert.equal((await phone.session.signIn(accountA))?.id, accountA.id)

  const syncTokenA = await mac.syncToken()
  const focusAccount = await fetch(stand.focus + '/account', {
    headers: { authorization: 'Bearer ' + syncTokenA?.token },
  })
  assert.equal(focusAccount.status, 401, 'Focus must not accept a sync token')

  // Tasks of A in Focus reach the open Today of the Mac; the task of B does not.
  const first = addTask(accountA.id, 'Задача A')
  const taskB = addTask(accountB.id, 'Задача B')
  const macA = mac.open(accountA.id)
  assert.deepEqual(await macA.until((list) => list.length > 0), [first])
  const second = addTask(accountA.id, 'Ещё задача A')
  assert.deepEqual(await macA.until((list) => list.length === 2), [second, first])

  // 27. The Mac creates a task, the iPhone marks it, the Mac unmarks it: each open list follows.
  let phoneA = phone.open(accountA.id)
  const fromMac = await macA.createTask({ title: 'Отметить на iPhone', day })
  assert.deepEqual(fromMac.delivery, { state: 'pending' })
  await delivered(macA)
  assert.equal(
    focusSql(`SELECT owner_id FROM task_occurrences WHERE id = '${fromMac.id}'`),
    accountA.id,
  )
  // Only the checkpoint with the accepted write ends «Ожидает отправки».
  const local = { ...fromMac, delivery: { state: 'confirmed' } as const }
  assert.deepEqual(await macA.until((list) => list.length === 3 && confirmed(list)), [
    second,
    first,
    local,
  ])
  const shows =
    (completed: boolean, state: TaskOccurrence['delivery']['state'] = 'confirmed') =>
    (list: TaskOccurrence[]) =>
      list.some(
        (task) =>
          task.id === fromMac.id && task.completed === completed && task.delivery.state === state,
      )
  await phoneA.until(shows(false))
  await phoneA.setCompleted(fromMac.id, true)
  await macA.until(shows(true))
  await macA.setCompleted(fromMac.id, false)
  await phoneA.until(shows(false))
  // The iPhone marks and unmarks at once: the unmark follows its mark in the queue.
  await phoneA.setCompleted(fromMac.id, true)
  await phoneA.setCompleted(fromMac.id, false)
  await delivered(phoneA)
  await macA.until(shows(false))
  const inFocus = () =>
    focusSql(`SELECT completed || ' ' || completed_revision FROM task_occurrences
      WHERE id = '${fromMac.id}'`)
  assert.equal(inFocus(), 'false 5')

  // 28. Without a network the iPhone marks the task: shown at once as pending, kept after
  // reopening the file, delivered once the network is back.
  await link.offline()
  await phoneA.setCompleted(fromMac.id, true)
  await phoneA.until(shows(true, 'pending'))
  await phoneA.close()
  phoneA = phone.open(accountA.id)
  await phoneA.until(shows(true, 'pending'))
  assert.equal(await phoneA.unsentChanges(), 1)
  assert.equal(inFocus(), 'false 5')
  await link.online()
  await phoneA.until(shows(true))
  await macA.until(shows(true))
  assert.equal(inFocus(), 'true 6')
  // Once sso has closed the phone's session, its unmark waits for a sign-in to A.
  await link.closeSession()
  await phoneA.setCompleted(fromMac.id, false)
  await phoneA.until(shows(false, 'signInRequired'))
  // Back online, the next upload attempts still find no session and send nothing.
  await link.online()
  await new Promise((resolve) => setTimeout(resolve, 6000))
  await phoneA.until(shows(false, 'signInRequired'))
  assert.equal(await phoneA.unsentChanges(), 1)
  assert.equal(inFocus(), 'true 6')
  assert.equal((await phone.session.signIn(accountA))?.id, accountA.id)
  await phoneA.until(shows(false))
  await macA.until(shows(false))
  // Both devices list one occurrence of the task, and Focus holds one.
  for (const tasks of [phoneA, macA])
    assert.equal(
      (await tasks.until(() => true)).filter((t) => t.taskId === fromMac.taskId).length,
      1,
    )
  assert.equal(
    focusSql(`SELECT count(*) || ' ' || bool_or(completed) FROM task_occurrences
      WHERE task_id = '${fromMac.taskId}'`),
    '1 false',
  )

  // 30, before sign-out: a mark without a network makes sign-out warn that it stays on the
  // device until the return to A.
  await link.offline()
  await phoneA.setCompleted(fromMac.id, true)
  assert.equal(await phoneA.unsentChanges(), 1)
  assert.match(signOutWarning(1, accountA.email) ?? '', /снова войдёте/)
  await phoneA.close()
  await phone.session.signOut()
  await link.online()

  // 29. The iPhone signs in to B: its Today lists only the task of B. The mark of A waits in the
  // closed file of A, neither shown nor sent.
  assert.equal((await phone.session.signIn(accountB))?.id, accountB.id)
  const phoneB = phone.open(accountB.id)
  assert.deepEqual(await phoneB.until((list) => list.length > 0 && confirmed(list)), [taskB])
  assert.equal(await phoneB.unsentChanges(), 0)
  assert.equal(inFocus(), 'false 7')
  // The Mac stays signed in to A and still lists the task unmarked.
  assert.equal((await mac.session.getAccount())?.id, accountA.id)
  await macA.until(shows(false))
  // Focus refuses B's change of the occurrence of A, though B knows its id and revision, and
  // a new occurrence of B for the task of A.
  const refused: TaskChangeOperation[] = [
    {
      id: randomUUID(),
      table: 'task_occurrences',
      op: 'patch',
      row_id: fromMac.id,
      data: { completed: true },
      expected: { completed: 7 },
    },
    {
      id: randomUUID(),
      table: 'task_occurrences',
      op: 'put',
      row_id: randomUUID(),
      data: { task_id: fromMac.taskId, scheduled_on: day, completed: true, skipped: false },
    },
  ]
  for (const operation of refused)
    assert.deepEqual(await phone.applyTaskChanges([operation]), [
      { id: operation.id, status: 'rejected', reason: 'refused' },
    ])
  assert.equal(inFocus(), 'false 7')
  assert.equal(signOutWarning(await phoneB.unsentChanges(), accountB.email), null)
  await phoneB.close()
  await phone.session.signOut()

  // 30, after the return: back in A the deferred mark is listed again and leaves by itself.
  assert.equal((await phone.session.signIn(accountA))?.id, accountA.id)
  phoneA = phone.open(accountA.id)
  await phoneA.until(shows(true))
  await macA.until(shows(true))
  assert.equal(inFocus(), 'true 8')
  assert.equal(await phoneA.unsentChanges(), 0)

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

  // The title set on the Mac and the priority set on the iPhone, each before it heard of the
  // other, are both kept; the open lists and the open details of both devices follow.
  const details = (
    tasks: TaskSpace,
    expected: (shown: TaskDetails) => boolean,
    occurrence = timed.id,
  ) =>
    new Promise<TaskDetails>((resolve, reject) => {
      let last: TaskDetails | null = null
      const timer = setTimeout(
        () => reject(new Error('Timed out, last details: ' + JSON.stringify(last))),
        30_000,
      )
      const stop = tasks.watchTask(
        occurrence,
        (shown) => {
          last = shown
          if (!shown || !expected(shown)) return
          clearTimeout(timer)
          stop()
          resolve(shown)
        },
        reject,
      )
    })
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

  const edited = () =>
    focusSql(`SELECT title || ' ' || COALESCE(priority, '-') || ' ' || title_revision || ' ' ||
      priority_revision FROM tasks WHERE id = '${timed.taskId}'`)
  await link.offline()
  await phoneA.setPriority(timed.taskId, 'highest')
  assert.deepEqual(
    (await details(phoneA, ({ priority }) => priority === 'highest')).deliveries.priority,
    { state: 'pending' },
  )
  await macA.renameTask(timed.taskId, 'Новое название с Mac')
  await delivered(macA)
  await link.online()
  for (const tasks of [macA, phoneA]) {
    const shown = await details(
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
  const inConflict = await details(
    phoneA,
    ({ deliveries }) => deliveries.title.state === 'conflict',
  )
  assert.deepEqual(inConflict.deliveries.title, titleConflict)
  assert.equal(inConflict.title, 'Название с iPhone')
  await phoneA.renameTask(timed.taskId, 'Снова с iPhone')
  assert.equal(await phoneA.unsentChanges(), 0)
  assert.deepEqual(
    (await details(phoneA, ({ title }) => title === 'Снова с iPhone')).deliveries.title,
    titleConflict,
  )
  assert.equal(edited(), 'Ещё одно с Mac highest 4 3')

  // A note as long as it can be reaches the iPhone whole and stays when another field changes:
  // PostgreSQL keeps such a value apart and does not repeat it in the change of a title.
  const noted = await macA.createTask({ title: 'С заметкой', day })
  const line = '- **важно** и ==ярко== [ссылка](https://example.com) 😀\n'
  const note = [...line.repeat(1000)].slice(0, 50_000).join('')
  const noteOf = (tasks: TaskSpace, expected: (shown: TaskDetails) => boolean) =>
    details(tasks, expected, noted.id)
  await macA.setNote(noted.taskId, 'Черновой текст')
  await macA.setNote(noted.taskId, note)
  await noteOf(
    phoneA,
    (shown) => shown.note === note && shown.deliveries.note.state === 'confirmed',
  )
  await macA.renameTask(noted.taskId, 'С длинной заметкой')
  const renamed = await noteOf(phoneA, ({ title }) => title === 'С длинной заметкой')
  assert.ok(renamed.note === note)
  assert.equal(renamed.revisions.note, 3)
  // Written offline one after another on the iPhone, the notes arrive without a conflict.
  await link.offline()
  for (const text of ['Раз', 'Раз два', 'Раз два **три**'])
    await phoneA.setNote(noted.taskId, text, renamed.revisions.note)
  await link.online()
  await noteOf(macA, (shown) => shown.note === 'Раз два **три**')
  await noteOf(phoneA, ({ deliveries }) => deliveries.note.state === 'confirmed')
  // Two notes written apart conflict, and the iPhone keeps its own.
  await link.offline()
  await phoneA.setNote(noted.taskId, 'С iPhone')
  await macA.setNote(noted.taskId, 'С Mac')
  await delivered(macA)
  await link.online()
  const ownNote = await noteOf(phoneA, ({ deliveries }) => deliveries.note.state === 'conflict')
  assert.deepEqual(
    [ownNote.note, ownNote.delivery],
    ['С iPhone', { state: 'conflict', group: 'note' }],
  )
  assert.equal(focusSql(`SELECT note FROM tasks WHERE id = '${noted.taskId}'`), 'С Mac')
  await macA.setNote(noted.taskId, 'С iPhone')
  await noteOf(phoneA, ({ delivery }) => delivery.state === 'confirmed')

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
    (await phoneA.until(confirmedBut(timed.id))).some(({ id }) => id === atOnce.id),
    false,
  )
  assert.equal(
    focusSql(`SELECT (SELECT count(*) FROM tasks WHERE id IN ('${undone.taskId}', '${atOnce.taskId}'))
      + (SELECT count(*) FROM task_occurrences WHERE id IN ('${undone.id}', '${atOnce.id}'))`),
    '0',
  )

  // A client with the schema of the previous version lists a task for today that the new Mac
  // creates, and its mark of that task reaches the Mac.
  const legacyDevice = device('legacy', stand, dir)
  assert.equal((await legacyDevice.session.signIn(accountA))?.id, accountA.id)
  const legacy = openLegacyClient({
    database: new PowerSyncDatabase({
      schema: legacyTaskSchema,
      database: {
        dbFilename: `legacy-${accountA.id}.sqlite`,
        dbLocation: dir,
        implementation: { type: 'node:sqlite' },
      },
    }),
    credentials: async () => {
      const token = await legacyDevice.syncToken()
      return token && { endpoint: stand.sync, token: token.token }
    },
    applyTaskChanges: legacyDevice.applyTaskChanges,
    newId: randomUUID,
  })
  const forLegacy = await macA.createTask({ title: 'Для прежней версии', day })
  const legacyListed = await waitFor(async () =>
    (await legacy.list(day)).find((task) => task.id === forLegacy.id),
  )
  // It has the undated task too and lists it on no day.
  assert.equal(
    (await legacy.list(day)).some((task) => task.id === undated.id),
    false,
  )
  assert.deepEqual(legacyListed, {
    id: forLegacy.id,
    title: 'Для прежней версии',
    completed: false,
  })
  await legacy.mark(forLegacy.id, true)
  await waitFor(async () => (await legacy.unsent()) === 0)
  await macA.until((list) =>
    list.some(
      (task) => task.id === forLegacy.id && task.completed && task.delivery.state === 'confirmed',
    ),
  )
  assert.equal(
    focusSql(`SELECT completed_at IS NOT NULL FROM task_occurrences WHERE id = '${forLegacy.id}'`),
    't',
  )

  // The Mac deletes the task: it is in «Удалённые» of the iPhone and in no other list, and the
  // client of the previous schema, which does not know about deletion, no longer has it.
  const is = (task: TaskOccurrence) => task.id === forLegacy.id
  const inTrash =
    (state = 'confirmed') =>
    (items: TaskListItem[]) =>
      items.some((task) => is(task) && task.delivery.state === state)
  await phoneA.until((list) => list.some((task) => is(task) && task.completed))
  await macA.deleteTask(forLegacy.taskId)
  const [trashed] = await listed(phoneA, 'deleted', inTrash())
  assert.match(trashed?.deletedAt ?? '', powerSyncMoment)
  await phoneA.until((list) => !list.some(is))
  await macA.until((list) => !list.some(is))
  await listed(macA, 'deleted', inTrash())
  assert.equal((await listed(phoneA, 'completed', () => true)).some(is), false)
  const legacyLists = async () => (await legacy.list(day)).find((task) => task.id === forLegacy.id)
  await waitFor(async () => !(await legacyLists()))
  // Restored on the iPhone, it is back everywhere as it was, on the earlier client too.
  await phoneA.restoreTask(forLegacy.taskId)
  const [back] = (
    await macA.until((list) => list.some((task) => is(task) && task.delivery.state === 'confirmed'))
  ).filter(is)
  assert.deepEqual([back?.completed, back?.deletedAt], [true, null])
  assert.deepEqual(await waitFor(legacyLists), {
    id: forLegacy.id,
    title: 'Для прежней версии',
    completed: true,
  })
  await legacy.close()

  // Deleted on the Mac and renamed on the iPhone before either heard of the other: both stay.
  const deletion = () =>
    focusSql(`SELECT title || ' ' || (deleted_at IS NOT NULL) || ' ' || deleted_revision
      FROM tasks WHERE id = '${forLegacy.taskId}'`)
  await phoneA.until((list) => list.some((task) => is(task) && task.delivery.state === 'confirmed'))
  await link.offline()
  await phoneA.renameTask(forLegacy.taskId, 'Переименована на iPhone')
  await macA.deleteTask(forLegacy.taskId)
  await delivered(macA)
  await link.online()
  for (const tasks of [macA, phoneA])
    await listed(tasks, 'deleted', (items) =>
      items.some((task) => is(task) && task.title === 'Переименована на iPhone'),
    )
  assert.equal(deletion(), 'Переименована на iPhone true 4')
  // Restored on the Mac and, on what it saw before, deleted anew on the iPhone: a conflict,
  // where each device keeps its own.
  await macA.restoreTask(forLegacy.taskId)
  await listed(phoneA, 'today', (items) => items.some(is))
  await link.offline()
  await phoneA.deleteTask(forLegacy.taskId)
  await macA.deleteTask(forLegacy.taskId)
  await macA.restoreTask(forLegacy.taskId)
  await delivered(macA)
  await link.online()
  const conflicting = await listed(phoneA, 'deleted', inTrash('conflict'))
  assert.deepEqual(conflicting.find(is)?.delivery, {
    state: 'conflict',
    group: 'deleted',
    deleted: false,
  })
  await macA.until((list) => list.some(is))
  assert.equal(deletion(), 'Переименована на iPhone false 8')

  // A project and its task from the Mac are on the iPhone with the moment of the creation; B gets
  // neither, and cannot rename the project or take it for a task.
  const studio = await macA.createProject({ name: 'Студия', color: 'studio' })
  const layout = await macA.createTask({ title: 'Собрать макет', day, project: studio.id })
  const settled = (name: string) => (projects: ProjectListItem[]) =>
    projects.some((project) => project.name === name && project.delivery.state === 'confirmed')
  const [onPhone] = await projectsOf(phoneA, settled('Студия'))
  assert.deepEqual([onPhone?.id, onPhone?.color, onPhone?.archived], [studio.id, 'studio', false])
  assert.match(onPhone?.createdAt ?? '', powerSyncMoment)
  await listed(phoneA, { project: studio.id }, (items) =>
    items.some((task) => task.id === layout.id && task.project?.name === 'Студия'),
  )
  await projectsOf(phoneA, ([project]) => project?.open === 1)
  const macB = device('mac-b', stand, dir)
  assert.equal((await macB.session.signIn(accountB))?.id, accountB.id)
  const tasksB = macB.open(accountB.id)
  await tasksB.until((list) => list.some((task) => task.id === taskB.id))
  assert.deepEqual(await projectsOf(tasksB, () => true), [])
  const byB = await macB.applyTaskChanges([
    {
      id: randomUUID(),
      table: 'projects',
      op: 'patch',
      row_id: studio.id,
      data: { name: 'Чужое' },
      expected: { name: 1 },
    },
    {
      id: randomUUID(),
      table: 'tasks',
      op: 'patch',
      row_id: taskB.taskId,
      data: { project_id: studio.id },
      expected: { project: 1 },
    },
  ])
  assert.ok(Array.isArray(byB))
  assert.deepEqual(
    byB.map((outcome) => outcome.status),
    ['rejected', 'rejected'],
  )
  await tasksB.close()

  // A client from before projects lists the task as any other, archived or not, renames it without
  // a change of its project, and its own task has none.
  const beforeDevice = device('before-projects', stand, dir)
  assert.equal((await beforeDevice.session.signIn(accountA))?.id, accountA.id)
  const before = openLegacyClient({
    database: new PowerSyncDatabase({
      schema: schemaBeforeProjects,
      database: {
        dbFilename: `before-projects-${accountA.id}.sqlite`,
        dbLocation: dir,
        implementation: { type: 'node:sqlite' },
      },
    }),
    credentials: async () => {
      const token = await beforeDevice.syncToken()
      return token && { endpoint: stand.sync, token: token.token }
    },
    applyTaskChanges: beforeDevice.applyTaskChanges,
    newId: randomUUID,
    params: { deleted_tasks: '1' },
  })
  await waitFor(async () => (await before.list(day)).some((task) => task.id === layout.id))
  await before.rename(layout.taskId, 'Собрать макет лендинга')
  const ofBefore = await before.create(accountA.id, 'С прежней версии', day)
  await waitFor(async () => (await before.unsent()) === 0)
  await listed(macA, 'inbox', (items) =>
    items.some((task) => task.taskId === ofBefore && task.project === null),
  )

  // Renamed on the iPhone and archived on the Mac before either heard of the other: both stay, and
  // the task leaves the shared lists of both devices.
  await link.offline()
  await phoneA.renameProject(studio.id, 'Студия дизайна')
  await macA.archiveProject(studio.id)
  await delivered(macA)
  await link.online()
  for (const tasks of [macA, phoneA]) {
    const [joined] = await projectsOf(tasks, settled('Студия дизайна'))
    assert.equal(joined?.archived, true)
    await tasks.until((list) => !list.some((task) => task.id === layout.id))
  }
  await waitFor(async () =>
    (await before.list(day)).some((task) => task.title === 'Собрать макет лендинга'),
  )
  await before.close()
  await macA.restoreProject(studio.id)
  await phoneA.until((list) => list.some((task) => task.id === layout.id))

  // Two names conflict: the iPhone keeps its own, Focus the one of the Mac.
  await link.offline()
  await phoneA.renameProject(studio.id, 'Мастерская')
  await macA.renameProject(studio.id, 'Студия света')
  await delivered(macA)
  await link.online()
  const [disputed] = await projectsOf(phoneA, ([project]) => project?.delivery.state === 'conflict')
  assert.deepEqual(
    [disputed?.name, disputed?.delivery],
    ['Мастерская', { state: 'conflict', group: 'name' }],
  )
  assert.equal(
    focusSql(`SELECT name || ' ' || archived FROM projects WHERE id = '${studio.id}'`),
    'Студия света false',
  )

  // A label and its links from the Mac are on the iPhone, and its filter finds the task there. B gets
  // neither, and can take neither the label for its task nor its own for a task of A.
  const design = await macA.createLabel({ name: 'дизайн' })
  const urgent = await macA.createLabel({ name: 'важное' })
  const draft = await macA.createTask({ title: 'Макет', day, labels: [design.id, urgent.id] })
  const other = await macA.createTask({ title: 'Иконки', day, labels: [design.id] })
  const third = await macA.createTask({ title: 'Созвон', day })
  const linksOf = (label: string) =>
    focusSql(`SELECT count(*) FROM task_labels WHERE label_id = '${label}'`)
  /** Waits until the task has exactly these labels, and Focus has confirmed it. */
  const labelled = (tasks: ReturnType<typeof openToday>, id: string, names: string[]) =>
    shownTask(tasks, id, (task) => labelNames(task) === names.join())
  const found = await listed(phoneA, 'all', (items) => items.length === 1, {
    ...noFilter,
    labels: [design.id, urgent.id],
    match: 'all',
  })
  assert.deepEqual(
    [found[0]?.id, found[0]?.labels.map(({ name }) => name)],
    [draft.id, ['дизайн', 'важное']],
  )
  const [onPhoneToo] = await labelsOf(phoneA, (labels) => labels.length === 2)
  assert.match(onPhoneToo?.createdAt ?? '', powerSyncMoment)
  const labelsOfB = device('mac-b-labels', stand, dir)
  assert.equal((await labelsOfB.session.signIn(accountB))?.id, accountB.id)
  const openB = labelsOfB.open(accountB.id)
  await openB.until((list) => list.some((task) => task.id === taskB.id))
  assert.deepEqual(await labelsOf(openB, () => true), [])
  const linkOperation = (task: string, label: string) => ({
    id: randomUUID(),
    table: 'task_labels' as const,
    op: 'put' as const,
    row_id: labelLinkId(task, label),
    data: { task_id: task, label_id: label },
  })
  const refusedB = await labelsOfB.applyTaskChanges([
    linkOperation(taskB.taskId, design.id),
    linkOperation(third.taskId, design.id),
    {
      id: randomUUID(),
      table: 'labels',
      op: 'patch',
      row_id: design.id,
      data: { name: 'Чужое' },
      expected: { name: 1 },
    },
    {
      id: randomUUID(),
      table: 'task_labels',
      op: 'delete',
      row_id: labelLinkId(draft.taskId, design.id),
    },
  ])
  assert.ok(Array.isArray(refusedB))
  assert.deepEqual(
    refusedB.map((outcome) => outcome.status),
    ['rejected', 'rejected', 'rejected', 'rejected'],
  )
  await openB.close()

  // A client from before labels lists a labelled task as any other and renames it; its own task takes
  // a label of a new client, and undoing its creation leaves no link.
  const unlabelledDevice = device('before-labels', stand, dir)
  assert.equal((await unlabelledDevice.session.signIn(accountA))?.id, accountA.id)
  const unlabelled = openLegacyClient({
    database: new PowerSyncDatabase({
      schema: schemaBeforeLabels,
      database: {
        dbFilename: `before-labels-${accountA.id}.sqlite`,
        dbLocation: dir,
        implementation: { type: 'node:sqlite' },
      },
    }),
    credentials: async () => {
      const token = await unlabelledDevice.syncToken()
      return token && { endpoint: stand.sync, token: token.token }
    },
    applyTaskChanges: unlabelledDevice.applyTaskChanges,
    newId: randomUUID,
    params: { deleted_tasks: '1' },
  })
  await waitFor(async () => (await unlabelled.list(day)).some((task) => task.id === draft.id))
  await unlabelled.rename(draft.taskId, 'Макет лендинга')
  const ofUnlabelled = await unlabelled.create(accountA.id, 'Без меток', day)
  await waitFor(async () => (await unlabelled.unsent()) === 0)
  const [theirs] = (
    await macA.until((list) => list.some((task) => task.taskId === ofUnlabelled))
  ).filter((task) => task.taskId === ofUnlabelled)
  await macA.setTaskLabel(ofUnlabelled, urgent.id, true)
  await labelled(macA, theirs!.id, ['важное'])
  assert.equal(linksOf(urgent.id), '2')
  await unlabelled.undo(ofUnlabelled)
  await waitFor(async () => (await unlabelled.unsent()) === 0)
  await macA.until((list) => !list.some((task) => task.taskId === ofUnlabelled))
  assert.equal(linksOf(urgent.id), '1')
  await unlabelled.close()
  const renamedThere = await shownTask(phoneA, draft.id, ({ title }) => title === 'Макет лендинга')
  assert.equal(labelNames(renamedThere), 'дизайн,важное')

  // The same label given to the same task on both devices before either heard of the other is one
  // link.
  await link.offline()
  await phoneA.setTaskLabel(third.taskId, design.id, true)
  await macA.setTaskLabel(third.taskId, design.id, true)
  await delivered(macA)
  await link.online()
  for (const tasks of [macA, phoneA]) await labelled(tasks, third.id, ['дизайн'])
  assert.equal(linksOf(design.id), '3')

  // Deleted and brought back on the Mac while the iPhone, which has seen neither, deletes it too: the
  // deletion of the iPhone gives way, and the next checkpoint returns every link it took away.
  await link.offline()
  await macA.undoDeleteLabel(await macA.deleteLabel(design.id))
  await phoneA.deleteLabel(design.id)
  await phoneA.until((list) =>
    list.every((task) => !(task.labels ?? []).some(({ id }) => id === design.id)),
  )
  await delivered(macA)
  await link.online()
  await labelled(phoneA, third.id, ['дизайн'])
  await labelled(phoneA, other.id, ['дизайн'])
  await labelled(phoneA, draft.id, ['дизайн', 'важное'])
  assert.equal(await phoneA.unsentChanges(), 0)
  assert.equal(linksOf(design.id), '3')
  await labelled(macA, draft.id, ['дизайн', 'важное'])

  // Given to a task on the iPhone after the Mac deleted it: Focus refuses the link, and the next
  // change of the iPhone still leaves. The undo returns the same links on both devices.
  await link.offline()
  await phoneA.setTaskLabel(other.taskId, urgent.id, true)
  await phoneA.renameTask(other.taskId, 'Иконки приложения')
  const deletedLabel = await macA.deleteLabel(urgent.id)
  assert.deepEqual(deletedLabel, { label: urgent.id, tasks: [draft.taskId] })
  await delivered(macA)
  await link.online()
  await shownTask(macA, other.id, ({ title }) => title === 'Иконки приложения')
  await labelsOf(phoneA, (labels) => labels.length === 1)
  await labelled(phoneA, other.id, ['дизайн'])
  assert.equal(linksOf(urgent.id), '0')
  await macA.undoDeleteLabel(deletedLabel)
  for (const tasks of [macA, phoneA]) {
    await labelled(tasks, draft.id, ['дизайн', 'важное'])
    await labelled(tasks, other.id, ['дизайн'])
  }
  assert.equal(linksOf(urgent.id), '1')

  // A new name of the iPhone joins a deletion on the Mac: the label stays deleted with it.
  await link.offline()
  await phoneA.renameLabel(urgent.id, 'срочное')
  await macA.deleteLabel(urgent.id)
  await delivered(macA)
  await link.online()
  await labelsOf(phoneA, (labels) => labels.length === 1)
  await waitFor(
    async () => focusSql(`SELECT name FROM labels WHERE id = '${urgent.id}'`) === 'срочное',
  )

  // A task from the draft of the Mac brings its subtasks with a note and a label. The mark of the
  // parent on the Mac and the one of a subtask on the iPhone, which heard of neither, are both kept.
  await macA.saveDraft({
    ...newDraft('inbox', day),
    title: 'Релиз',
    day,
    children: [
      { id: randomUUID(), title: 'Список изменений', note: 'Для **всех**', labels: [design.id] },
      { id: randomUUID(), title: 'Письмо', note: null, labels: [] },
    ],
  })
  const release = await macA.createTaskFromDraft()
  const [changes, letter] = release.children!
  const childrenOf = async (
    tasks: ReturnType<typeof openToday>,
    expected: (release: TaskListItem) => boolean,
  ) => {
    const isRelease = (item: TaskListItem) => item.taskId === release.taskId && expected(item)
    const items = await listed(tasks, 'all', (shown) => shown.some(isRelease))
    // None is a task of its own.
    assert.ok(items.every(({ parent }) => parent === null))
    return items.find(isRelease)!.children
  }
  const arrived = await childrenOf(phoneA, ({ children }) => children.length === 2)
  assert.deepEqual(
    arrived.map(({ id, title, scheduledOn, labels }) => [id, title, scheduledOn, labels.length]),
    [
      [changes!.id, 'Список изменений', day, 1],
      [letter!.id, 'Письмо', day, 0],
    ],
  )
  await link.offline()
  await phoneA.setCompleted(letter!.id, true)
  await macA.setCompleted(release.id, true)
  await delivered(macA)
  await link.online()
  for (const tasks of [macA, phoneA])
    await childrenOf(
      tasks,
      ({ completed, progress, delivery, children }) =>
        completed &&
        progress?.done === 1 &&
        [delivery, ...children.map((child) => child.delivery)].every(
          ({ state }) => state === 'confirmed',
        ),
    )
  await macA.setCompleted(release.id, false)

  // A client from before subtasks has the parent alone. It renames, plans, marks and deletes it as any
  // other task, and the subtasks follow: they are where the parent is, with their marks and labels.
  const plainDevice = device('before-subtasks', stand, dir)
  assert.equal((await plainDevice.session.signIn(accountA))?.id, accountA.id)
  const plain = openLegacyClient({
    database: new PowerSyncDatabase({
      schema: schemaBeforeSubtasks,
      database: {
        dbFilename: `before-subtasks-${accountA.id}.sqlite`,
        dbLocation: dir,
        implementation: { type: 'node:sqlite' },
      },
    }),
    credentials: async () => {
      const token = await plainDevice.syncToken()
      return token && { endpoint: stand.sync, token: token.token }
    },
    applyTaskChanges: plainDevice.applyTaskChanges,
    newId: randomUUID,
    params: { deleted_tasks: '1' },
  })
  const sent = () => waitFor(async () => (await plain.unsent()) === 0)
  const nextDay = '2026-12-11'
  await waitFor(async () => (await plain.titles()).includes('Релиз'))
  for (const title of ['Список изменений', 'Письмо'])
    assert.ok(!(await plain.titles()).includes(title), 'an earlier client got a subtask')
  await waitFor(async () =>
    (await plain.list(day)).some(({ id, completed }) => id === release.id && !completed),
  )
  await plain.rename(release.taskId, 'Релиз 1.0')
  await plain.move(release.id, nextDay)
  await sent()
  await plain.mark(release.id, true)
  await sent()
  for (const tasks of [macA, phoneA]) {
    const followed = await childrenOf(
      tasks,
      ({ title, completed, scheduledOn }) =>
        title === 'Релиз 1.0' && completed && scheduledOn === nextDay,
    )
    assert.deepEqual(
      followed.map(({ scheduledOn, completed, labels }) => [scheduledOn, completed, labels.length]),
      [
        [nextDay, false, 1],
        [nextDay, true, 0],
      ],
    )
  }
  // Its deletion takes them along; the one deleted before by itself does not come back with them.
  await macA.deleteTask(letter!.taskId)
  await delivered(macA)
  await plain.remove(release.taskId)
  await sent()
  const deletedItems = await listed(phoneA, 'deleted', (items) =>
    [release.id, letter!.id].every((id) => items.some((item) => item.id === id)),
  )
  assert.deepEqual(
    deletedItems.find(({ id }) => id === release.id)!.children.map(({ id }) => id),
    [changes!.id],
  )
  await phoneA.restoreTask(release.taskId)
  const returned = await childrenOf(macA, ({ children }) => children.length === 1)
  assert.equal(returned[0]?.id, changes!.id)

  // A subtask of a new client joins a task of the earlier one, and leaves with it when that one undoes
  // the creation.
  const plainTask = await plain.create(accountA.id, 'Без подзадач', day)
  await sent()
  await macA.until((list) => list.some((task) => task.taskId === plainTask))
  await macA.addChild(plainTask, { title: 'Шаг с новой версии' })
  const subtasksIn = (task: string) =>
    focusSql(`SELECT count(*) FROM tasks WHERE parent_id = '${task}'`)
  await waitFor(async () => subtasksIn(plainTask) === '1')
  await plain.undo(plainTask)
  await sent()
  await macA.until((list) => !list.some((task) => task.taskId === plainTask))
  assert.equal(subtasksIn(plainTask), '0')
  await plain.close()

  // B gets no subtask of A and adds none.
  const subtasksOfB = device('mac-b-subtasks', stand, dir)
  assert.equal((await subtasksOfB.session.signIn(accountB))?.id, accountB.id)
  const strangers = subtasksOfB.open(accountB.id)
  await strangers.until((list) => list.some((task) => task.id === taskB.id))
  const seenByB = await listed(strangers, 'all', () => true)
  assert.ok(seenByB.every(({ children }) => children.length === 0))
  await strangers.close()
  const step = randomUUID()
  const addedByB = await subtasksOfB.applyTaskChanges([
    {
      id: randomUUID(),
      table: 'tasks',
      op: 'put',
      row_id: step,
      data: { title: 'Чужой шаг', parent_id: release.taskId },
    },
    {
      id: randomUUID(),
      table: 'tasks',
      op: 'patch',
      row_id: changes!.taskId,
      data: { title: 'Чужое' },
      expected: { title: 1 },
    },
  ])
  assert.ok(Array.isArray(addedByB))
  assert.deepEqual(
    addedByB.map((outcome) => outcome.status),
    ['rejected', 'rejected'],
  )
  assert.equal(subtasksIn(release.taskId), '2')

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
    tasks: ReturnType<typeof openToday>,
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
  const dayOfWalk = (tasks: ReturnType<typeof openToday>, source: string) =>
    new Promise<TaskListItem>((resolve, reject) => {
      const stop = tasks.watchPeriod(
        { from: d12, through: '2026-12-20' },
        day,
        ({ planned }) => {
          const found = planned.find(
            (item) => item.taskId === walk.taskId && item.series?.on === source,
          )
          if (!found) return
          setTimeout(() => stop())
          resolve(found)
        },
        reject,
      )
    })
  const walkOn = async (
    tasks: ReturnType<typeof openToday>,
    source: string,
    expected: (item: TaskListItem) => boolean,
  ) =>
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
    const on = await new Promise<TaskListItem[]>((resolve, reject) => {
      const stop = tasks.watchPeriod(
        { from: d12, through: d14 },
        day,
        ({ planned }) => {
          setTimeout(() => stop())
          resolve(planned.filter(({ taskId }) => taskId === walk.taskId))
        },
        reject,
      )
    })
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
  const oneOffDevice = device('before-repeats', stand, dir)
  assert.equal((await oneOffDevice.session.signIn(accountA))?.id, accountA.id)
  let held = false
  const oneOff = openLegacyClient({
    database: new PowerSyncDatabase({
      schema: schemaBeforeRepeats,
      database: {
        dbFilename: `before-repeats-${accountA.id}.sqlite`,
        dbLocation: dir,
        implementation: { type: 'node:sqlite' },
      },
    }),
    credentials: async () => {
      const token = await oneOffDevice.syncToken()
      return token && { endpoint: stand.sync, token: token.token }
    },
    applyTaskChanges: (operations) => {
      if (held) throw new Error('offline')
      return oneOffDevice.applyTaskChanges(operations)
    },
    newId: randomUUID,
    params: { deleted_tasks: '1', subtasks: '1' },
  })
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
  const daysDevice = device('before-weeks', stand, dir)
  assert.equal((await daysDevice.session.signIn(accountA))?.id, accountA.id)
  const ofDays = openLegacyClient({
    database: new PowerSyncDatabase({
      schema: schemaBeforeWeeks,
      database: {
        dbFilename: `before-weeks-${accountA.id}.sqlite`,
        dbLocation: dir,
        implementation: { type: 'node:sqlite' },
      },
    }),
    credentials: async () => {
      const token = await daysDevice.syncToken()
      return token && { endpoint: stand.sync, token: token.token }
    },
    applyTaskChanges: (operations) => daysDevice.applyTaskChanges(operations),
    newId: randomUUID,
    params: { deleted_tasks: '1', subtasks: '1', series: '1' },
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
  const periodOf = (
    tasks: ReturnType<typeof openToday>,
    task: string,
    expected: (items: TaskListItem[]) => boolean,
  ) =>
    new Promise<TaskListItem[]>((resolve, reject) => {
      const timer = setTimeout(() => {
        stop()
        reject(new Error('The occurrences did not arrive'))
      }, 30_000)
      const stop = tasks.watchPeriod(
        { from: day, through: '2026-12-20' },
        day,
        ({ planned }) => {
          const own = planned.filter(({ taskId }) => taskId === task)
          if (!expected(own)) return
          clearTimeout(timer)
          setTimeout(() => stop())
          resolve(own)
        },
        reject,
      )
    })
  const daysIn = (items: readonly TaskListItem[]) =>
    items.map(({ scheduledOn, completed }) => scheduledOn + (completed ? ' ✓' : '')).join(', ')
  const reads = (expected: string) => (items: TaskListItem[]) => daysIn(items) === expected
  const on = async (tasks: ReturnType<typeof openToday>, task: string, source: string) => {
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
    tasks: ReturnType<typeof openToday>,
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
  const seriesOfB = device('mac-b-series', stand, dir)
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
    tasks: ReturnType<typeof openToday>,
    source: string,
    expected: (item: TaskListItem) => boolean = () => true,
  ) =>
    new Promise<TaskListItem>((resolve, reject) => {
      let last: TaskListItem | undefined
      const timer = setTimeout(() => {
        stop()
        reject(new Error(`No such ${source} of «Сборы», last: ` + JSON.stringify(last)))
      }, 30_000)
      const stop = tasks.watchPeriod(
        { from: now, through: later },
        now,
        ({ planned }) => {
          last = planned.find(
            ({ taskId, series }) => taskId === packing.taskId && series?.on === source,
          )
          if (!last || !expected(last)) return
          clearTimeout(timer)
          setTimeout(() => stop())
          resolve(last)
        },
        reject,
      )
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
  const lastDevice = device('before-series-subtasks', stand, dir)
  assert.equal((await lastDevice.session.signIn(accountA))?.id, accountA.id)
  const lastBuild = openLegacyClient({
    database: new PowerSyncDatabase({
      schema: schemaBeforeSeriesSubtasks,
      database: {
        dbFilename: `before-series-subtasks-${accountA.id}.sqlite`,
        dbLocation: dir,
        implementation: { type: 'node:sqlite' },
      },
    }),
    credentials: async () => {
      const token = await lastDevice.syncToken()
      return token && { endpoint: stand.sync, token: token.token }
    },
    applyTaskChanges: lastDevice.applyTaskChanges,
    newId: randomUUID,
    params: { deleted_tasks: '1', subtasks: '1', series: '1', weeks: '1' },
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

  {
    // Results of the time tools (#183): the client of the build before follows, without their rows.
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
      const shows = (from: string) =>
        new Promise<string[]>((resolve, reject) => {
          const stop = tasks.watchPeriod(
            { from, through: from },
            from,
            ({ planned }) => {
              setTimeout(() => stop())
              resolve(planned.filter(({ taskId }) => taskId === reading.taskId).map(({ id }) => id))
            },
            reject,
          )
        })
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
    const resultsOfB = device('mac-b-results', stand, dir)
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
    phoneA = phone.open(accountA.id)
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
    phoneA = phone.open(accountA.id)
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
    // The marks may differ: above, a week was skipped on one device and done on the other, and each keeps its own.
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
    assert.equal(
      ofMac!.timeline.filter((entry) => entry.kind === 'session').length,
      saved.length + 3,
    )

    // Pomodoro settings of a task (#176): the client of the build before changes the task around them, and
    // they stay as the Mac chose them.
    const plan = { ...defaultPlan, work: 45 }
    await macA.setPomodoroPlan(worked.taskId, plan)
    const plansDevice = device('before-plans', stand, dir)
    assert.equal((await plansDevice.session.signIn(accountA))?.id, accountA.id)
    const beforePlans = openLegacyClient({
      database: new PowerSyncDatabase({
        schema: schemaBeforePomodoroPlans,
        database: {
          dbFilename: `before-plans-${accountA.id}.sqlite`,
          dbLocation: dir,
          implementation: { type: 'node:sqlite' },
        },
      }),
      credentials: async () => {
        const token = await plansDevice.syncToken()
        return token && { endpoint: stand.sync, token: token.token }
      },
      applyTaskChanges: plansDevice.applyTaskChanges,
      newId: randomUUID,
      params: { deleted_tasks: '1', subtasks: '1', series: '1', weeks: '1', time_results: '1' },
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
  }

  {
    // A guest moves into A (#192, #193): the tasks go to Focus in several requests, each row once, and the
    // iPhone gets them with their marks, the days of a series and the time.
    const guestFile = () =>
      new PowerSyncDatabase({
        schema: guestTaskSchema,
        database: {
          dbFilename: 'guest.sqlite',
          dbLocation: dir,
          implementation: { type: 'node:sqlite' },
        },
      })
    const guest = openGuestTasks({ database: guestFile(), newId: randomUUID })
    const project = await guest.createProject({ name: 'Гостевой проект' })
    const label = await guest.createLabel({ name: 'гостевая' })
    // Some three operations each, so more than one request takes; the machines of CI need seconds for one.
    const [many, marked] = [60, 20]
    for (let count = 0; count < many; count += 1) {
      const task = await guest.createTask({
        ...{ title: 'Гость ' + count, day, project: project.id, labels: [label.id] },
      })
      if (count % 3 === 0) await guest.setCompleted(task.id, true)
    }
    const parent = await guest.createTask({ title: 'Гостевой родитель', day })
    const child = await guest.addChild(parent.taskId, { title: 'Гостевая часть' })
    await guest.setCompleted(child.id, true)
    await guest.stopSession(await work(guest, child.id))
    const deleted = await guest.createTask({ title: 'Гостевая удалённая', day })
    await guest.deleteTask(deleted.taskId)
    const daily = { kind: 'daily' } as const
    await guest.saveDraft({
      ...newDraft('today', day),
      title: 'Гостевая серия',
      day,
      repeat: daily,
    })
    const series = await guest.createTaskFromDraft()
    await guest.setSchedule(series.id, { day: addDays(day, 1), plannedTime: null, repeat: null })
    await guest.setCompleted(series.id, true)
    await guest.close()

    await untilFirstLoad(macA)
    const [from, into] = [guestFile(), mac.databaseOf(accountA.id)]
    const files = { guest: from, account: into }
    assert.deepEqual(await guestImportOffer(files), {
      ...{ tasks: many + 2, deleted: 1, projects: 1, labels: 1 },
      ...{ results: 1, settings: false },
    })
    await importGuest({ ...files, owner: accountA.id, newId: randomUUID })
    assert.equal(await guestImportOffer(files), null)
    await from.close()
    await delivered(macA)
    const rowsInFocus = () =>
      focusSql(`SELECT
        (SELECT count(*) || ' ' || count(*) FILTER (WHERE deleted_at IS NOT NULL) FROM tasks
          WHERE title LIKE 'Гост%' AND owner_id = '${accountA.id}') || ' ' ||
        (SELECT count(*) || ' ' || count(*) FILTER (WHERE completed) FROM task_occurrences o
          WHERE owner_id = '${accountA.id}' AND task_id IN (SELECT id FROM tasks WHERE title LIKE 'Гост%'))`)
    const rows = many + 4
    assert.equal(rowsInFocus(), `${rows} 1 ${rows} ${marked + 2}`)
    const guests = (items: TaskListItem[]) =>
      items.filter(({ title }) => title.startsWith('Гость '))
    for (const tasks of [macA, phoneA]) {
      const isWhole = (count: number) => (items: TaskListItem[]) =>
        guests(items).length === count &&
        guests(items).every(({ delivery }) => delivery.state === 'confirmed')
      const open = await listed(tasks, { project: project.id }, isWhole(many - marked))
      const done = await listed(tasks, 'completed', isWhole(marked))
      assert.ok(guests([...open, ...done]).every(({ labels }) => labels?.[0]?.id === label.id))
      const [time] = await resultsOf(tasks, child.taskId, (results) => results.length === 1)
      assert.equal(time!.title, 'Гостевая часть')
      const moved = await details(tasks, ({ completed }) => completed, series.id)
      assert.equal(moved.scheduledOn, addDays(day, 1))
      const { state } = moved.deliveries.completed
      assert.deepEqual([state, moved.deliveries.schedule.state], ['confirmed', 'confirmed'])
      await listed(tasks, 'deleted', (items) => items.some(({ id }) => id === deleted.id))
    }
    // The next change of what has moved is one more, not a conflict.
    await phoneA.setCompleted(series.id, false)
    await details(macA, ({ completed }) => !completed, series.id)
    await delivered(phoneA)
    assert.equal(rowsInFocus(), `${rows} 1 ${rows} ${marked + 1}`)
  }

  {
    // The name of the profile (#238). The first names of two devices are one row, and another one is a conflict
    // that a new name ends.
    const isKept = (name: string | null, state: string) => (profile: Profile) =>
      profile.name === name && profile.delivery.state === state
    await profileOf(macA, isKept(null, 'confirmed'))
    await link.offline()
    await phoneA.setProfileName('Аня')
    await macA.setProfileName('Анна')
    await delivered(macA)
    await profileOf(macA, isKept('Анна', 'confirmed'))
    await profileOf(phoneA, isKept('Аня', 'pending'))
    await link.online()
    await profileOf(phoneA, isKept('Аня', 'conflict'))
    const names = () =>
      focusSql(`SELECT id || ' ' || display_name FROM profiles WHERE owner_id = '${accountA.id}'`)
    assert.equal(names(), profileId(accountA.id) + ' Анна')
    await phoneA.setProfileName('Анна К.')
    await profileOf(phoneA, isKept('Анна К.', 'confirmed'))
    await profileOf(macA, isKept('Анна К.', 'confirmed'))

    // B gets no name of A and cannot give A one.
    const namesOfB = device('names-of-b', stand, dir)
    assert.equal((await namesOfB.session.signIn(accountB))?.id, accountB.id)
    const spaceOfB = namesOfB.open(accountB.id)
    await untilFirstLoad(spaceOfB)
    await profileOf(spaceOfB, isKept(null, 'confirmed'))
    const foreign = {
      id: randomUUID(),
      table: 'profiles',
      op: 'put',
      row_id: profileId(accountA.id),
      data: { display_name: 'Борис' },
    } as const
    assert.deepEqual(await namesOfB.applyTaskChanges([foreign]), [
      { id: foreign.id, status: 'rejected', reason: 'invalid' },
    ])
    await spaceOfB.close()

    // The client of the build before gets no name and works on.
    const nameless = device('before-profiles', stand, dir)
    assert.equal((await nameless.session.signIn(accountA))?.id, accountA.id)
    const beforeProfiles = openLegacyClient({
      database: new PowerSyncDatabase({
        schema: schemaBeforeProfiles,
        database: {
          dbFilename: `before-profiles-${accountA.id}.sqlite`,
          dbLocation: dir,
          implementation: { type: 'node:sqlite' },
        },
      }),
      credentials: async () => {
        const token = await nameless.syncToken()
        return token && { endpoint: stand.sync, token: token.token }
      },
      applyTaskChanges: nameless.applyTaskChanges,
      newId: randomUUID,
      params: { deleted_tasks: '1', subtasks: '1', series: '1', weeks: '1', time_results: '1' },
    })
    const known = await macA.createTask({ title: 'Для прежней сборки', day })
    await waitFor(async () => (await beforeProfiles.list(day)).some(({ id }) => id === known.id))
    assert.equal(await beforeProfiles.unknown('profiles'), 0)
    await beforeProfiles.mark(known.id, true)
    await details(macA, ({ completed }) => completed, known.id)
    await beforeProfiles.close()

    // An empty name takes it away on both.
    await macA.setProfileName('')
    await profileOf(phoneA, isKept(null, 'confirmed'))
    assert.equal(names(), '')
  }
  await lastBuild.close()

  await macA.close()
  await phoneA.close()
  console.log(
    'MVP 27–30 on the stand: tasks and marks travelled between the Mac and the iPhone, an offline mark survived reopening, B saw no tasks of A, and the deferred mark of A left after the return to A. The planned time travelled with its revision, two times conflicted while the mark still arrived, a new day moved a task between the lists of both devices and two days conflicted, a title and a priority changed on two devices were both kept, two titles conflicted, a note of 50 000 characters arrived whole and offline ones without a conflict, two notes conflicted, a task created from the draft of the Mac arrived whole, an undone creation left nothing on either device and in Focus, a task without a date travelled to «Выполненные» and back, a client of the previous schema marked a task of the new one and lost it while it was deleted, a deletion joined a title of another device, a deletion against a restoration conflicted, a project with its task travelled while B got neither, a client from before projects renamed that task and added its own, a new name joined the archive of another device, two names conflicted, labels with their links and a filter by them travelled while B got none and could take none, a client from before labels renamed a labelled task and undid its own with its link, one label given on two devices was one link, a deletion that gave way to an undo lost no link, a link to a deleted label was refused without holding the queue, and the undo returned the same links. Subtasks from the draft of the Mac arrived with their note and label, marks of a parent and of a subtask made apart were both kept, a client from before subtasks saw none of them while they followed what it did to their parent, its undone task took one along, and B could add none. A series of the Mac arrived without a row of any day, a mark of the iPhone was the one of the same day, a day markedWalk on both devices offline was one occurrence, a client from before repeats lost a task made repeating without losing its own unsent changes of it, and B could mark no day. A series changed on the Mac kept a day the iPhone had marked offline under the rule of before, two different rules conflicted while a mark still arrived, a series ended with a one-off task, a week took a day and gave it up, a skip conflicted with a mark while two skips were one, Focus took no day outside the week, and a client from before weeks got none, nor a skipped first one, and kept the rules it did not know. Each day of a series had its own marks of its subtasks, one made on both devices offline was one and went with its day to another one, the client of the build before marked, renamed and moved what it had of them, B could mark none, and an undone creation left none. The time of the stopwatch arrived once on both devices, the offline one of the iPhone with the mark of its task, a day of a series got its row before its result, B got none and could add none, and a client from before the results got no row it did not know. A result of the iPhone waited through a restart and through B and came to the open history of the Mac once, and the reports of both devices were the same, with the time of a task that is gone. A guest with 300 tasks moved into A, and the iPhone got each of them once with its marks, its label and its time. The name of the profile travelled as one row, two first names conflicted until a new one, B got none and could give none, and a client from before the names got no row it did not know.',
  )
} finally {
  link?.stop()
  await rm(dir, { recursive: true, force: true })
}
