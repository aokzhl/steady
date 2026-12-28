import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Worker } from 'node:worker_threads'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { ActiveSession, SpaceRequest, SpaceSnapshot, TimeResult } from '@steady/task-sync'

// The bundle has the worker of the app; the tests take the one of the package.
vi.mock('../api/powersync-worker', () => ({
  openPowerSyncWorker: (...args: ConstructorParameters<typeof Worker>) => new Worker(...args),
}))

import { createTaskSpaces, type TaskOwner } from './task-spaces'

const accountA = 'ead06aae-43ad-4178-96e7-9e83d159c4a0'
const accountB = '0b5e7a52-6d0f-4f3c-8f0e-1b7f6f7f3c11'
const day = '2026-12-24'
let profile: string
type Spaces = ReturnType<typeof createTaskSpaces>
let opened: Spaces[] = []

beforeEach(async () => {
  profile = await mkdtemp(join(tmpdir(), 'steady-task-spaces-'))
})
afterEach(async () => {
  await Promise.all(opened.splice(0).map((spaces) => spaces.close()))
  await rm(profile, { recursive: true, force: true })
})

/** The spaces of one launch of the app, without a network. */
function launch() {
  const spaces = createTaskSpaces({
    profile,
    endpoint: 'https://steady.test/sync',
    session: {
      issueSyncToken: async () => null,
      authorized: async () => null,
      applyTaskChanges: async () => null,
    },
  })
  opened.push(spaces)
  return spaces
}
async function quit(spaces: Spaces) {
  await spaces.close()
  opened = opened.filter((each) => each !== spaces)
}

let watches = 0
const titlesIn = ({ list, occurrences, tasks }: SpaceSnapshot) =>
  list!.map(({ id }) => {
    const { taskId } = occurrences.find((occurrence) => occurrence.id === id)!
    return tasks.find((task) => task.id === taskId)!.title
  })
/** The titles of «Все задачи» of a space; null when it cannot be read. */
const titlesOf = (spaces: Spaces, owner: TaskOwner) =>
  new Promise<string[] | null>((resolve) => {
    const id = 'watch ' + ++watches
    const filter = { period: 'all', labels: [], match: 'any' } as const
    const request = { today: day, list: { list: 'all', filter }, period: null, occurrence: null }
    spaces.watchSpace(owner, request as SpaceRequest, id, (snapshot) => {
      afterwards(() => spaces.unwatch(id))
      resolve(snapshot && titlesIn(snapshot))
    })
  })
/** Runs after the watch has been given its end. */
const afterwards = (run: () => void) => void Promise.resolve().then(run)

const add = (spaces: Spaces, owner: TaskOwner, title: string) =>
  spaces.createTask(owner, { title, day, project: null, labels: [] })

/** Changes a file no space has open. */
function change(file: string, sql: string, ...params: string[]) {
  const database = new DatabaseSync(join(profile, file, 'tasks.sqlite'))
  try {
    return database.prepare(sql).all(...params)
  } finally {
    database.close()
  }
}

test('the guest moves into the account they chose, and nothing without their consent', async () => {
  const spaces = launch()
  await add(spaces, 'guest', 'Гостевая')
  await spaces.keepOnly(accountA)
  expect(await spaces.guestImport(accountA)).toMatchObject({ begun: null, offer: { tasks: 1 } })
  // «Оставить в гостевом режиме» changes nothing, and the next sign-in offers it again.
  expect(await titlesOf(spaces, accountA)).toEqual([])
  expect(await spaces.unsentChanges(accountA)).toBe(0)
  await spaces.close()
  expect(await titlesOf(spaces, 'guest')).toEqual(['Гостевая'])
  await spaces.keepOnly(accountA)
  expect((await spaces.guestImport(accountA))!.offer).not.toBeNull()

  await spaces.importGuest(accountA)
  expect(await titlesOf(spaces, accountA)).toEqual(['Гостевая'])
  // It waits to be sent as any other change, so a sign-out warns of it.
  expect(await spaces.unsentChanges(accountA)).toBe(2)
  expect(await spaces.guestImport(accountA)).toEqual({ begun: null, offer: null })
  await spaces.close()
  expect(await titlesOf(spaces, 'guest')).toEqual([])
  expect(await titlesOf(spaces, accountB)).toEqual([])
}, 30_000)

test('a sign-out in the middle waits for the move', async () => {
  const spaces = launch()
  for (const title of ['Первая', 'Вторая']) await add(spaces, 'guest', title)
  await spaces.keepOnly(accountA)
  const moving = spaces.importGuest(accountA)
  await spaces.close()
  // Closed once it was over, and opened by nothing since.
  await moving
  expect(await titlesOf(spaces, 'guest')).toEqual([])
  expect(await titlesOf(spaces, accountA)).toEqual(['Первая', 'Вторая'])
}, 30_000)

/** The files as they are when the app ends after the account has taken everything and the guest still has it. */
async function breakOff() {
  const spaces = launch()
  await add(spaces, 'guest', 'Гостевая')
  await spaces.close()
  const rows = (table: string) =>
    change('guest', `SELECT id, data FROM ps_data_local__${table}`) as {
      id: string
      data: string
    }[]
  const before = { tasks: rows('tasks'), occurrences: rows('task_occurrences') }
  await spaces.importGuest(accountA)
  await quit(spaces)
  const [accepted] = change(
    'accounts/' + accountA,
    'SELECT id FROM ps_data_local__guest_imports',
  ) as { id: string }[]
  const put = (table: string, { id, data }: { id: string; data: string }) =>
    change(
      'guest',
      `INSERT INTO ps_data_local__${table} (id, data) VALUES (?, ?)`,
      ...[id, JSON.stringify({ ...JSON.parse(data), owner_id: accountA })],
    )
  for (const row of before.tasks) put('tasks', row)
  for (const row of before.occurrences) put('task_occurrences', row)
  const mark = JSON.stringify({ account: accountA })
  change(
    'guest',
    'INSERT INTO ps_data_local__guest_imports (id, data) VALUES (?, ?)',
    ...[accepted!.id, mark],
  )
}

test('a move broken off by the end of the app is ended before the guest sees their tasks', async () => {
  await breakOff()
  const spaces = launch()
  expect(await titlesOf(spaces, 'guest')).toEqual([])
  await add(spaces, 'guest', 'Новая')
  expect(await titlesOf(spaces, accountA)).toEqual(['Гостевая'])
  // B gets nothing of the move into A, only what the guest has now.
  expect(await spaces.guestImport(accountB)).toMatchObject({ begun: null, offer: { tasks: 1 } })
}, 30_000)

test('the next launch in the account ends it as well, and B is not offered what went to A', async () => {
  await breakOff()
  let spaces = launch()
  expect(await titlesOf(spaces, accountB)).toEqual([])
  expect(await spaces.guestImport(accountB)).toEqual({ begun: null, offer: null })
  await quit(spaces)
  expect(change('guest', 'SELECT id FROM ps_data_local__tasks')).toEqual([])

  await rm(profile, { recursive: true })
  await breakOff()
  spaces = launch()
  expect(await titlesOf(spaces, accountA)).toEqual(['Гостевая'])
  expect(await spaces.guestImport(accountA)).toEqual({ begun: null, offer: null })
  await quit(spaces)
  expect(change('guest', 'SELECT id FROM ps_data_local__tasks')).toEqual([])
}, 30_000)

test('the tasks of the guest wait while the file of the account cannot be read', async () => {
  await breakOff()
  const locked = new DatabaseSync(join(profile, 'accounts', accountA, 'tasks.sqlite'))
  locked.exec('BEGIN IMMEDIATE')
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  const spaces = launch()
  expect(await titlesOf(spaces, 'guest')).toBeNull()
  await expect(add(spaces, 'guest', 'Новая')).rejects.toThrow()
  locked.close()
  // «Повторить» opens the file anew.
  await spaces.close()
  expect(await titlesOf(spaces, 'guest')).toEqual([])
  expect(await titlesOf(spaces, accountA)).toEqual(['Гостевая'])
  logged.mockRestore()
}, 60_000)

/** The consent of a guest as the app ends before the account has taken anything. */
async function agreeAndEnd() {
  const spaces = launch()
  await add(spaces, 'guest', 'Гостевая')
  await quit(spaces)
  change(
    'guest',
    "UPDATE ps_data_local__tasks SET data = json_set(data, '$.owner_id', ?)",
    accountA,
  )
  change(
    'guest',
    'INSERT INTO ps_data_local__guest_imports (id, data) VALUES (?, ?)',
    ...['consent', JSON.stringify({ account: accountA })],
  )
}

test('a consent outlives the app: the same account goes on, and any other one starts anew', async () => {
  await agreeAndEnd()
  let spaces = launch()
  expect(await titlesOf(spaces, accountA)).toEqual([])
  expect(await spaces.guestImport(accountA)).toMatchObject({ begun: 'agreed', offer: { tasks: 1 } })
  await spaces.importGuest(accountA)
  expect(await titlesOf(spaces, accountA)).toEqual(['Гостевая'])
  await quit(spaces)

  await rm(profile, { recursive: true })
  await agreeAndEnd()
  spaces = launch()
  expect(await spaces.guestImport(accountB)).toMatchObject({ begun: null, offer: { tasks: 1 } })
  expect(await spaces.guestImport(accountA)).toMatchObject({ begun: null, offer: { tasks: 1 } })
  await quit(spaces)

  // «Оставить в гостевом режиме» after a failure.
  await rm(profile, { recursive: true })
  await agreeAndEnd()
  spaces = launch()
  await spaces.leaveGuest(accountA)
  expect(await spaces.guestImport(accountA)).toMatchObject({ begun: null, offer: { tasks: 1 } })
  expect(await titlesOf(spaces, 'guest')).toEqual(['Гостевая'])
}, 30_000)

/** The session of a space once it is as `expected`. */
const sessionOf = (
  spaces: Spaces,
  owner: TaskOwner,
  expected: (session: ActiveSession | null) => boolean = () => true,
) =>
  new Promise<ActiveSession | null>((resolve, reject) => {
    const id = 'watch ' + ++watches
    spaces.watchSession(owner, id, (read) => {
      if (!read) return reject(new Error('The session cannot be read'))
      if (!expected(read.session)) return
      afterwards(() => spaces.unwatch(id))
      resolve(read.session)
    })
  })
const resultsOf = (spaces: Spaces, owner: TaskOwner) =>
  new Promise<TimeResult[] | null>((resolve) => {
    const id = 'watch ' + ++watches
    spaces.watchTimeResults(owner, {}, id, (results) => {
      afterwards(() => spaces.unwatch(id))
      resolve(results)
    })
  })
/** Starts the stopwatch and works for a second or more. */
async function work(spaces: Spaces, owner: TaskOwner, occurrence: string | null = null) {
  await spaces.startSession(owner, 'stopwatch', occurrence, null)
  const begun = performance.now()
  await vi.waitUntil(() => performance.now() - begun > 1100, { timeout: 5000 })
}

test('a session is paused with its space and waits there for its owner', async () => {
  let spaces = launch()
  const task = await add(spaces, accountA, 'Макет')
  await work(spaces, accountA, task.id)
  // A sign-out: nobody else sees it, and it stops no one from starting their own (Q15 (#136)).
  await spaces.close()
  expect(await sessionOf(spaces, 'guest')).toBeNull()
  await work(spaces, 'guest')
  await spaces.keepOnly(accountB)
  expect(await sessionOf(spaces, accountB)).toBeNull()
  await work(spaces, accountB)

  // Back in A the time of its absence is not counted, over a restart too.
  const back = await sessionOf(spaces, accountA)
  expect(back).toMatchObject({ title: 'Макет', running: false })
  expect(back!.activeMs).toBeGreaterThanOrEqual(1000)
  expect(back!.activeMs).toBeLessThan(2000)
  await quit(spaces)
  spaces = launch()
  expect(await sessionOf(spaces, accountA)).toMatchObject({
    running: false,
    activeMs: back!.activeMs,
  })
  await spaces.changeSession(accountA, back!.id, 'resume')
  await spaces.changeSession(accountA, back!.id, 'stop')
  expect(await resultsOf(spaces, accountA)).toMatchObject([{ title: 'Макет', activeSeconds: 1 }])
  // The ones of the others are where they were left, and none has the result of A.
  for (const owner of ['guest', accountB]) {
    expect(await resultsOf(spaces, owner)).toEqual([])
    expect(await sessionOf(spaces, owner)).toMatchObject({ title: null, running: false })
  }
}, 30_000)

test('the session of a guest stays with them when their tasks move', async () => {
  const spaces = launch()
  const task = await add(spaces, 'guest', 'Гостевая')
  await work(spaces, 'guest', task.id)
  await spaces.keepOnly(accountA)
  await spaces.importGuest(accountA)
  expect(await sessionOf(spaces, accountA)).toBeNull()
  await spaces.close()
  const session = await sessionOf(spaces, 'guest')
  expect(session).toMatchObject({ title: 'Гостевая', running: false })
  await spaces.changeSession('guest', session!.id, 'resume')
  await spaces.changeSession('guest', session!.id, 'stop')
  expect(await resultsOf(spaces, 'guest')).toMatchObject([{ owner: null, title: 'Гостевая' }])
  expect(await resultsOf(spaces, accountA)).toEqual([])
}, 30_000)

test('what shows the session outside the window follows the space that is open', async () => {
  const spaces = launch()
  const told: (string | null | undefined)[] = []
  let session: ActiveSession | null = null
  spaces.session.follow((read) => {
    session = read?.session ?? null
    told.push(read === null ? undefined : (read.session?.tool ?? null))
  })
  // No space is open yet, and a tool has nowhere to start.
  expect(told).toEqual([undefined])
  await expect(spaces.session.start('stopwatch')).rejects.toThrow('Задачи сейчас не открыты.')
  await titlesOf(spaces, 'guest')
  await vi.waitFor(() => expect(told.at(-1)).toBeNull())
  await spaces.session.start('pomodoro')
  await vi.waitFor(() => expect(told.at(-1)).toBe('pomodoro'))
  await spaces.session.adjust(session!.id, 5)
  await vi.waitFor(() => expect(session!.pomodoro!.leftMs).toBeGreaterThan(25 * 60_000))
  await spaces.session.change(session!.id, 'pause')
  await vi.waitFor(() => expect(session!.running).toBe(false))
  // Another space has a session of its own, and none is left as the last one closes.
  await titlesOf(spaces, accountA)
  await vi.waitFor(() => expect(told.at(-1)).toBeNull())
  await spaces.close()
  expect(told.at(-1)).toBeUndefined()
})
