import { randomUUID } from 'node:crypto'
import { cp, mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PowerSyncDatabase } from '@powersync/node'
import type { CommonPowerSyncDatabase } from '@powersync/common'
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest'

import {
  finishGuestImport,
  guestImportOffer,
  guestImportStatus,
  guestTaskSchema,
  importGuest,
  openGuestTasks,
  readGuestImport,
  taskSchema,
  type AccountFile,
  type GuestImportOffer,
  type TaskListItem,
  type TaskSpace,
  type TimeResult,
} from './index.ts'
import { addDays } from './model/calendar-day.ts'
import { guestImportLines } from './model/guest-import.ts'
import { defaultPlan } from './model/pomodoro.ts'
import { newDraft } from './model/task-draft.ts'
import { taskTables, type SyncedTableName } from './model/task-tables.ts'
import { databases, device, fakeFocus, sync } from './tooling/test-devices.ts'
import { accountA, accountB } from './tooling/test-spaces.ts'
import {
  addSeries,
  detailsOf,
  itemsOf,
  outline,
  periodOf,
  ticking,
  when,
} from './tooling/watches.ts'

const today = '2026-12-24'
// The profile alone does not move: the guest and the account have a name of their own (#238).
const tables = (Object.keys(taskTables) as SyncedTableName[]).filter((name) => name !== 'profiles')
const plan = { ...defaultPlan, work: 50 }
let root: string
/** The files of a guest with something of every kind, which a test copies. */
let prepared: string
let opened: CommonPowerSyncDatabase[] = []

/** Opens a file of a guest or of an account without its space, as a client does for the move. */
function file(dir: string, name: 'guest' | 'account') {
  const database = new PowerSyncDatabase({
    schema: name === 'guest' ? guestTaskSchema : taskSchema,
    database: {
      dbFilename: name + '.sqlite',
      dbLocation: dir,
      implementation: { type: 'node:sqlite' },
      readWorkerCount: 1,
    },
  })
  opened.push(database)
  return database
}
async function closeAll() {
  await Promise.all(opened.splice(0).map((database) => database.close()))
}
/** A new folder, with the prepared guest or an empty one. */
async function folder(from: string | null = prepared) {
  const dir = await mkdtemp(join(root, 'files-'))
  if (from) await cp(from, dir, { recursive: true })
  return dir
}

/** Fills a space of a guest with something of every kind; the session stays on. */
async function fill(guest: TaskSpace, pass: (ms: number) => void) {
  const studio = await guest.createProject({ name: 'Студия', color: 'studio' })
  const old = await guest.createProject({ name: 'Старый' })
  const design = await guest.createLabel({ name: 'дизайн' })
  const gone = await guest.createLabel({ name: 'лишняя' })
  const layout = await guest.createTask({
    ...{ title: 'Макет', day: today, project: studio.id, labels: [design.id, gone.id] },
  })
  await guest.setNote(layout.taskId, 'Цвета и **сетка**')
  await guest.setPriority(layout.taskId, 'high')
  await guest.setPlannedTime(layout.id, 540)
  await guest.setPomodoroPlan(layout.taskId, { ...plan, work: 45 })
  const draft = await guest.addChild(layout.taskId, { title: 'Черновик' })
  await guest.addChild(layout.taskId, { title: 'Чистовик' })
  await guest.setCompleted(draft.id, true)
  const removed = await guest.createTask({ title: 'Удалённая', day: null, project: old.id })
  await guest.deleteTask(removed.taskId)
  await guest.archiveProject(old.id)
  await guest.deleteLabel(gone.id)
  const undated = await guest.createTask({ title: 'Когда-нибудь', day: null })
  await guest.setCompleted(undated.id, true)
  // A series with a day done, a day moved and done, and a subtask with a mark of one day alone.
  const reading = await addSeries(guest, 'Чтение', {
    ...{
      day: today,
      repeat: { kind: 'daily' },
      children: [{ id: randomUUID(), title: 'Глава', note: null, labels: [] }],
    },
  })
  const days = await periodOf(guest, today, addDays(today, 3))
  const [first, second, third] = days.filter(({ taskId }) => taskId === reading.taskId)
  await guest.setCompleted(first!.children[0]!.id, true)
  await guest.setCompleted(second!.id, true)
  await guest.setSchedule(third!.id, { day: addDays(today, 5), plannedTime: null, repeat: null })
  await guest.setCompleted(third!.id, true)
  const cleaning = await addSeries(guest, 'Уборка', { day: today, repeat: { kind: 'weekly' } })
  await guest.setSkipped(cleaning.id, true)
  const sessionOf = () =>
    when<{ id: string } | null>(
      (...on) => guest.watchSession(...on),
      (session) => session !== null,
    )
  const work = async (occurrence: string | null, minutes: number) => {
    await guest.startSession({ tool: 'stopwatch', occurrence })
    pass(minutes * 60_000)
    await guest.stopSession((await sessionOf())!.id)
  }
  await work(layout.id, 10)
  await work(draft.id, 5)
  await work(null, 3)
  await guest.savePomodoroPlan(plan)
  await guest.setProfileName('Гостья')
  await guest.saveDraft({ ...newDraft('today', today), title: 'Черновик новой' })
  await guest.startSession({ tool: 'stopwatch', occurrence: layout.id })
  pass(120_000)
  await guest.suspendSession()
}

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'steady-guest-import-'))
  prepared = join(root, 'prepared')
  await mkdir(prepared)
  const clock = ticking(today + 'T05:00:00.000Z')
  let skew = 0
  const guest = openGuestTasks({
    database: file(prepared, 'guest'),
    newId: randomUUID,
    now: () => new Date(clock.now().getTime() + skew),
    timeZone: () => 'Asia/Almaty',
  })
  opened = []
  await fill(guest, (ms) => (skew += ms))
  await guest.close()
}, 30_000)
afterEach(closeAll)
afterAll(() => rm(root, { recursive: true, force: true }))

type Row = Record<string, unknown> & { id: string }
/** The rows of a file by their tables, in one order, as the tables of the registry have them. */
async function rowsIn(database: CommonPowerSyncDatabase) {
  const found = {} as Record<SyncedTableName, Row[]>
  for (const table of tables)
    found[table] = await database.getAll<Row>(
      `SELECT id, owner_id, ${Object.keys(taskTables[table].columns).join(', ')}
       FROM ${table} ORDER BY id`,
    )
  return found
}
const countsIn = async (database: CommonPowerSyncDatabase) =>
  Object.fromEntries(
    Object.entries(await rowsIn(database)).map(([name, rows]) => [name, rows.length]),
  )
const none = Object.fromEntries(tables.map((name) => [name, 0]))
/** What waits to be sent: the table and the row of each operation, in their order. */
const queueOf = async (database: CommonPowerSyncDatabase) =>
  (await database.getAll<{ data: string }>('SELECT data FROM ps_crud ORDER BY id')).map(
    ({ data }) => {
      const { op, type, id } = JSON.parse(data) as Record<string, string>
      return `${op} ${type} ${id}`
    },
  )
const move = (guest: CommonPowerSyncDatabase, account: CommonPowerSyncDatabase, owner = accountA) =>
  importGuest({ guest, account, owner, newId: randomUUID })
/** The rows as the account has to have them. */
const owned = (rows: Record<SyncedTableName, Row[]>, owner = accountA) =>
  Object.fromEntries(
    Object.entries(rows).map(([name, all]) => [
      name,
      all.map((row) => ({ ...row, owner_id: owner })),
    ]),
  )

test('a guest moves with every synced table, and nothing of it stays', async () => {
  const dir = await folder()
  const [guest, account] = [file(dir, 'guest'), file(dir, 'account')]
  const before = await rowsIn(guest)
  // Something of every table, or the check checks nothing of it.
  for (const table of tables) expect([table, before[table].length > 0]).toEqual([table, true])
  expect(await guestImportOffer({ guest, account })).toMatchObject({
    tasks: 4,
    results: 3,
    settings: true,
  })
  await move(guest, account)
  const after = await rowsIn(account)
  // A skip nobody chose is as good as none.
  const plain = (rows: object) =>
    JSON.parse(JSON.stringify(rows).replaceAll('"skipped":null', '"skipped":0'))
  expect(plain(after)).toEqual(plain(owned(before)))
  expect(await countsIn(guest)).toEqual(none)
  expect(await readGuestImport(guest)).toBeNull()
  expect(await guestImportOffer({ guest, account })).toBeNull()
  // The name, the session, the draft and the count stay with the guest.
  expect(await guest.getAll('SELECT display_name, owner_id FROM profiles')).toEqual([
    { display_name: 'Гостья', owner_id: null },
  ])
  expect(await account.getAll('SELECT id FROM profiles')).toEqual([])
  expect(await guest.getAll('SELECT id FROM time_session')).toHaveLength(1)
  expect(await guest.getAll('SELECT id FROM task_draft')).toHaveLength(1)
  // Nothing is written twice: each row has one creation, and only the second group of one a change more.
  const queue = await queueOf(account)
  expect(new Set(queue).size).toBe(queue.length)
  expect(queue.filter((each) => each.startsWith('PUT'))).toHaveLength(
    tables.reduce((sum, table) => sum + before[table].length, 0),
  )
})

const stopped = new Error('Процесс прерван.')
/** A process that ends before its write or its commit `at`, or right after it: nothing more is written then. */
function interrupted(at: number) {
  let step = 0
  const next = () => {
    if (step++ >= at) throw stopped
  }
  const watched = <T extends object>(target: T): T =>
    new Proxy(target, {
      get(from, name) {
        const value = Reflect.get(from, name) as unknown
        if (typeof value !== 'function') return value
        const call = value.bind(from) as (...args: unknown[]) => Promise<unknown>
        // What is only read changes nothing: the process ended before it is as before the next write.
        if (name === 'execute')
          return async (...args: unknown[]) => {
            next()
            return call(...args)
          }
        if (name === 'writeTransaction')
          return async (command: (tx: object) => Promise<unknown>) => {
            const result = await call((tx: object) => command(watched(tx)))
            // It is written, and the process ends before it knows.
            next()
            return result
          }
        return call
      },
    })
  return { watched, steps: () => step }
}

test('whatever step it is interrupted at, nothing is lost or doubled, and a repeat ends it', async () => {
  const whole = await folder()
  const [guest, account] = [file(whole, 'guest'), file(whole, 'account')]
  const all = await rowsIn(guest)
  const count = interrupted(Infinity)
  await move(count.watched(guest), count.watched(account))
  const expected = { rows: await rowsIn(account), queue: await queueOf(account) }
  const steps = count.steps()
  expect(steps).toBeGreaterThan(60)
  await closeAll()

  /** The files after a move that ended before the step `at`, opened anew. */
  async function check(at: number) {
    const dir = await folder()
    const files = [file(dir, 'guest'), file(dir, 'account')] as const
    const process = interrupted(at)
    await expect(move(process.watched(files[0]), process.watched(files[1]))).rejects.toThrow(
      stopped.message,
    )
    await Promise.all(files.map((database) => database.close()))
    const again = { guest: file(dir, 'guest'), account: file(dir, 'account') }
    const [left, taken] = [await rowsIn(again.guest), await rowsIn(again.account)]
    for (const table of tables) {
      const [has, got] = [left, taken].map((rows) => new Set(rows[table].map(({ id }) => id)))
      const where = `${table} at ${at}`
      // The rows of a table are all in one place at least, never a part of them.
      const kept = [all[table].length, 0]
      expect([where, kept.includes(has!.size), kept.includes(got!.size)]).toEqual([
        where,
        true,
        true,
      ])
      for (const { id } of all[table])
        expect([where, has!.has(id) || got!.has(id)]).toEqual([where, true])
    }
    // Half of them first opens the space of the guest, as after a sign-out.
    if (at % 2 === 0) {
      await finishGuestImport(again)
      const rows = await rowsIn(again.guest)
      const accepted = taken.tasks.length > 0
      expect(rows).toEqual(accepted ? Object.fromEntries(tables.map((name) => [name, []])) : all)
      expect(await readGuestImport(again.guest)).toBeNull()
    }
    if (await guestImportOffer(again)) await move(again.guest, again.account)
    else await finishGuestImport(again)
    expect(await countsIn(again.guest)).toEqual(none)
    expect(await rowsIn(again.account)).toEqual(expected.rows)
    expect(await queueOf(again.account)).toEqual(expected.queue)
    await Promise.all([again.guest.close(), again.account.close()])
    await rm(dir, { recursive: true, force: true })
  }
  const next = Array.from({ length: steps }, (_, index) => index)
  await Promise.all(
    Array.from({ length: 6 }, async () => {
      for (let at = next.shift(); at !== undefined; at = next.shift()) await check(at)
    }),
  )
  opened = []
}, 240_000)

test('the guest keeps everything when the file of the account is as before it took it', async () => {
  const dir = await folder()
  const [guest, account] = [file(dir, 'guest'), file(dir, 'account')]
  const before = await rowsIn(guest)
  await countsIn(account)
  await account.close()
  const earlier = await folder(dir)
  // The process ends as soon as the account has taken it: the mark of the guest waits.
  const again = file(dir, 'account')
  let taken = false
  const process = new Proxy(again, {
    get(target, name) {
      if (name === 'writeTransaction' && taken) return () => Promise.reject(stopped)
      const value = Reflect.get(target, name) as unknown
      if (name !== 'writeTransaction' || typeof value !== 'function')
        return typeof value === 'function' ? value.bind(target) : value
      return async (...args: unknown[]) => {
        await value.apply(target, args)
        taken = true
      }
    },
  })
  await expect(move(guest, process)).rejects.toThrow(stopped.message)
  expect(await readGuestImport(guest)).toMatchObject({ account: accountA })
  // A loss of power took the last transaction of the account.
  const old = file(earlier, 'account')
  expect(await countsIn(old)).toEqual(none)
  await finishGuestImport({ guest, account: old })
  expect(await rowsIn(guest)).toEqual(before)
  expect(await readGuestImport(guest)).toBeNull()
})

test('nothing goes from the guest unless the account is sure to be on the disk', async () => {
  const dir = await folder()
  const [guest, account] = [file(dir, 'guest'), file(dir, 'account')]
  const before = await countsIn(guest)
  // A drive that does not take the setting.
  const deaf = new Proxy(account, {
    get(target, name) {
      const value = Reflect.get(target, name) as unknown
      if (typeof value !== 'function') return value
      if (name !== 'writeLock') return value.bind(target)
      return (command: (tx: object) => Promise<unknown>) =>
        account.writeLock((tx) =>
          command({
            execute: async () => {},
            get: (query: string) =>
              query.includes('fullfsync') ? { fullfsync: 0 } : tx.get(query),
          }),
        )
    },
  })
  await expect(move(guest, deaf)).rejects.toThrow('Не удалось сохранить перенос на диск.')
  expect(await countsIn(guest)).toEqual(before)
  // The account has it already, so the repeat only ends it.
  const queue = await queueOf(account)
  await move(guest, account)
  expect(await countsIn(guest)).toEqual(none)
  expect(await queueOf(account)).toEqual(queue)
  // The files go on as they were opened.
  const setting = (database: CommonPowerSyncDatabase, name: string) =>
    database.writeLock((tx) => tx.get<Record<string, number>>('PRAGMA ' + name))
  for (const database of [guest, account]) {
    expect(await setting(database, 'fullfsync')).toEqual({ fullfsync: 0 })
    expect(await setting(database, 'synchronous')).toEqual({ synchronous: 2 })
  }
})

test('a repeat brings nothing back that the user has changed in the account since', async () => {
  const dir = await folder()
  const focus = fakeFocus()
  const mac = device('mac', focus)
  await sync(mac, focus)
  const [guest, account] = [file(dir, 'guest'), databases.get(mac)!]
  // The rows of the guest are still there after the account has them.
  const process = interrupted(Infinity)
  let writes = 0
  const ends = new Proxy(process.watched(guest), {
    get(target, name) {
      const value = Reflect.get(target, name) as unknown
      if (typeof value !== 'function') return value
      if (name !== 'writeTransaction') return value.bind(target)
      return (...args: unknown[]) =>
        ++writes > 1 ? Promise.reject(stopped) : value.apply(target, args)
    },
  })
  await expect(move(ends, account)).rejects.toThrow(stopped.message)
  const [layout] = await itemsOf(mac, today, 'today')
  expect(layout).toMatchObject({ title: 'Макет', labels: [{ name: 'дизайн' }] })
  await mac.setTaskLabel(layout!.taskId, layout!.labels[0]!.id, false)
  await mac.renameTask(layout!.taskId, 'Новый макет')
  await sync(mac, focus)
  await move(guest, account)
  expect(await countsIn(guest)).toEqual(none)
  expect(await mac.unsentChanges()).toBe(0)
  expect((await itemsOf(mac, today, 'today'))[0]).toMatchObject({
    title: 'Новый макет',
    labels: [],
  })
})

test('a row the account did not tell of is an error and stays', async () => {
  const dir = await folder()
  const [guest, account] = [file(dir, 'guest'), file(dir, 'account')]
  const process = interrupted(Infinity)
  let writes = 0
  const ends = new Proxy(process.watched(guest), {
    get(target, name) {
      const value = Reflect.get(target, name) as unknown
      if (typeof value !== 'function') return value
      if (name !== 'writeTransaction') return value.bind(target)
      // The first one marks the move, the second would drop the rows.
      return (...args: unknown[]) =>
        ++writes > 1 ? Promise.reject(stopped) : value.apply(target, args)
    },
  })
  await expect(move(ends, account)).rejects.toThrow(stopped.message)
  await guest.execute('INSERT INTO tasks (id, owner_id, title) VALUES (?, ?, ?)', [
    ...[randomUUID(), accountA, 'Чужая строка'],
  ])
  const before = await countsIn(guest)
  await expect(finishGuestImport({ guest, account })).rejects.toThrow(
    'Аккаунт получил не все данные',
  )
  expect(await countsIn(guest)).toEqual(before)
  // One without the account as its owner is new, and stays when the others go.
  await guest.execute('UPDATE tasks SET owner_id = NULL WHERE title = ?', ['Чужая строка'])
  await finishGuestImport({ guest, account })
  expect(await countsIn(guest)).toEqual({ ...none, tasks: 1 })
})

test('a move into one account is not ended in another one', async () => {
  const dir = await folder()
  const [guest, account] = [file(dir, 'guest'), file(dir, 'account')]
  const process = interrupted(30)
  await expect(move(process.watched(guest), process.watched(account))).rejects.toThrow(
    stopped.message,
  )
  expect(await countsIn(account)).toEqual(none)
  const other = file(await folder(null), 'account')
  await expect(move(guest, other, accountB)).rejects.toThrow('Перенос уже начат в другой аккаунт.')
  expect(await countsIn(other)).toEqual(none)
  // The space of the guest gives it up, and then another account may be chosen.
  const before = await countsIn(guest)
  await finishGuestImport({ guest, account })
  await move(guest, other, accountB)
  expect(await countsIn(other)).toEqual(before)
  expect(await countsIn(guest)).toEqual(none)
  // Without the file of the account there is nothing it could have taken.
  const third = file(await folder(), 'guest')
  const again = interrupted(30)
  await expect(
    move(again.watched(third), again.watched(file(await folder(null), 'account'))),
  ).rejects.toThrow(stopped.message)
  await finishGuestImport({ guest: third, account: null })
  expect(await countsIn(third)).toEqual(before)
})

test('the settings of the account and its labels with the same names stay', async () => {
  const dir = await folder()
  const [guest, focus] = [file(dir, 'guest'), fakeFocus()]
  const mac = device('mac', focus)
  const design = await mac.createLabel({ name: 'Дизайн' })
  const studio = await mac.createProject({ name: 'Студия' })
  const own = await mac.createTask({ title: 'Своя', day: today, labels: [design.id] })
  await mac.savePomodoroPlan({ ...defaultPlan, work: 20 })
  await sync(mac, focus)
  const account = databases.get(mac)!
  const files = { guest, account }
  expect(await guestImportOffer(files)).toMatchObject({ tasks: 4, results: 3, settings: false })
  await move(guest, account)
  const items = await itemsOf(mac, today, { label: design.id })
  expect(items.map(({ title }) => title).sort()).toEqual(['Макет', 'Своя'])
  expect(await when<{ name: string }[]>((...on) => mac.watchLabels(...on))).toMatchObject([
    { name: 'Дизайн' },
  ])
  // Two projects of one name are two: nobody could take them apart later.
  const projects = await when<{ id: string; name: string }[]>((...on) =>
    mac.watchProjects({}, ...on),
  )
  expect(projects.filter(({ name }) => name === 'Студия')).toHaveLength(2)
  expect(projects.map(({ id }) => id)).toContain(studio.id)
  expect(await when((...on) => mac.watchPomodoroSettings(...on))).toMatchObject({
    plan: { work: 20 },
  })
  expect(await countsIn(guest)).toEqual(none)
  expect(await guest.getAll('SELECT work FROM pomodoro_settings')).toEqual([{ work: 50 }])
  expect(await guestImportOffer(files)).toBeNull()
  await sync(mac, focus)
  expect(await mac.unsentChanges()).toBe(0)
  expect(await itemsOf(mac, today, { label: design.id })).toHaveLength(2)
  expect(own.id).toBeTruthy()
})

/** What a space shows of everything a guest had. */
async function shownIn(tasks: TaskSpace) {
  const lists = ['all', 'completed', 'deleted'] as const
  const shown = await Promise.all(lists.map((list) => itemsOf(tasks, today, list)))
  const plain = (item: TaskListItem) => [
    ...[item.scheduledOn, item.plannedTime, item.priority, item.completed, item.skipped],
    ...[item.project?.name, item.labels.map(({ name }) => name).join(), item.completedAt],
    item.children.map((child) => [child.title, child.completed]),
  ]
  const week = await periodOf(tasks, today, addDays(today, 7))
  const results = await when<TimeResult[]>((...on) => tasks.watchTimeResults({}, ...on))
  return {
    outline: shown.map(outline),
    items: shown.map((items) => items.map(plain)),
    week: week.map((item) => [item.title, item.scheduledOn, item.completed, item.skipped]),
    results: results.map(({ tool, title, owner, startedAt, activeSeconds }) => ({
      ...{ tool, title, owner, startedAt, activeSeconds },
    })),
  }
}

test('the account and its other device show what the guest had, and Focus takes each row once', async () => {
  const dir = await folder()
  const focus = fakeFocus()
  const guest = openGuestTasks({ database: file(dir, 'guest'), newId: randomUUID })
  const had = await shownIn(guest)
  await guest.close()
  opened = []
  const mac = device('mac', focus)
  await sync(mac, focus)
  const received = focus.received.length
  await move(file(dir, 'guest'), databases.get(mac)!)
  expect(await shownIn(mac)).toEqual(had)
  // A change made before Focus has answered follows the row it is of.
  const [, moved] = (await periodOf(mac, today, addDays(today, 7))).filter(
    ({ title, completed }) => title === 'Чтение' && completed,
  )
  await mac.setCompleted(moved!.id, false)
  await sync(mac, focus)
  const sent = focus.received.slice(received)
  expect(new Set(sent.map(({ id }) => id)).size).toBe(sent.length)
  expect(await detailsOf(mac, moved!.id)).toMatchObject({
    completed: false,
    deliveries: { completed: { state: 'confirmed' }, schedule: { state: 'confirmed' } },
  })
  await mac.setCompleted(moved!.id, true)
  await sync(mac, focus)
  const phone = device('phone', focus)
  await sync(phone, focus)
  const seen = await shownIn(phone)
  expect(seen.outline).toEqual(had.outline)
  expect(seen.results).toEqual(had.results)
  expect(await mac.unsentChanges()).toBe(0)
})

test('the session of the guest goes on without its task, which has moved', async () => {
  const dir = await folder()
  await move(file(dir, 'guest'), file(dir, 'account'))
  await closeAll()
  let moment = Date.parse(today + 'T09:00:00.000Z')
  const guest = openGuestTasks({
    database: file(dir, 'guest'),
    newId: randomUUID,
    now: () => new Date(moment),
  })
  opened = []
  const session = await when<{ id: string; title: string | null } | null>((...on) =>
    guest.watchSession(...on),
  )
  expect(session).toMatchObject({ title: 'Макет', running: false })
  await guest.resumeSession(session!.id)
  moment += 60_000
  await guest.stopSession(session!.id)
  expect(await when<TimeResult[]>((...on) => guest.watchTimeResults({}, ...on))).toMatchObject([
    { owner: null, title: 'Макет', activeSeconds: 180 },
  ])
  await guest.close()
})

test('many tasks go to Focus in parts, and a failure repeats only the ones without an answer', async () => {
  const dir = await folder(null)
  const guest = openGuestTasks({ database: file(dir, 'guest'), newId: randomUUID })
  opened = []
  for (let count = 0; count < 300; count += 1)
    await guest.createTask({ title: 'Дело ' + count, day: today })
  await guest.close()
  const focus = fakeFocus()
  const mac = device('mac', focus)
  await sync(mac, focus)
  const parts: number[] = []
  let failures = 1
  focus.respond = (operations) => {
    // The fourth part gets no answer once.
    if (parts.length === 3 && failures-- > 0) throw new Error('timeout')
    parts.push(operations.length)
    return null
  }
  const begun = performance.now()
  await move(file(dir, 'guest'), databases.get(mac)!)
  expect(performance.now() - begun).toBeLessThan(20_000)
  await sync(mac, focus)
  expect(parts).toEqual([100, 100, 100, 100, 100, 100])
  expect(new Set(focus.received.map(({ id }) => id)).size).toBe(600)
  expect(focus.received).toHaveLength(600)
  expect(await itemsOf(mac, today, 'today')).toHaveLength(300)
}, 60_000)

test('the same guest moved again, as from a copy of the file, doubles nothing', async () => {
  const [first, second] = [await folder(), await folder()]
  const account = file(first, 'account')
  await move(file(first, 'guest'), account)
  const [rows, queue] = [await rowsIn(account), await queueOf(account)]
  const copy = file(second, 'guest')
  await move(copy, account)
  expect(await rowsIn(account)).toEqual(rows)
  expect(await queueOf(account)).toEqual(queue)
  expect(await countsIn(copy)).toEqual(none)
})

test('the space of the guest opens only once a move that was interrupted is settled', async () => {
  const dir = await folder()
  /** Ends the process at the last write of a move, with the rows in both files. */
  const breakOff = async () => {
    const [guest, account] = [file(dir, 'guest'), file(dir, 'account')]
    let writes = 0
    const ends = new Proxy(guest, {
      get(target, name) {
        const value = Reflect.get(target, name) as unknown
        if (typeof value !== 'function') return value
        if (name !== 'writeTransaction') return value.bind(target)
        return (...args: unknown[]) =>
          ++writes > 1 ? Promise.reject(stopped) : value.apply(target, args)
      },
    })
    await expect(move(ends, account)).rejects.toThrow(stopped.message)
    await closeAll()
  }
  await breakOff()
  const open = (accountFile?: (account: string) => Promise<AccountFile | null>) => {
    const guest = openGuestTasks({
      database: file(dir, 'guest'),
      newId: randomUUID,
      ...(accountFile ? { accountFile } : {}),
    })
    opened.pop()
    return guest
  }
  // Without the file of the account nobody can tell whose the tasks are: they are neither shown nor changed.
  for (const broken of [undefined, () => Promise.reject(new Error('database is locked'))]) {
    const guest = open(broken)
    await expect(itemsOf(guest, today, 'all')).rejects.toThrow()
    await expect(guest.createTask({ title: 'Новая', day: today })).rejects.toThrow()
    await guest.close().catch(() => {})
  }
  const asked: string[] = []
  let closed = 0
  const guest = open(async (account) => {
    asked.push(account)
    const database = file(dir, 'account')
    opened.pop()
    return { database, close: () => database.close().then(() => void (closed += 1)) }
  })
  expect(await itemsOf(guest, today, 'all')).toEqual([])
  expect([asked, closed]).toEqual([[accountA], 1])
  await guest.createTask({ title: 'Новая', day: today })
  expect(await itemsOf(guest, today, 'all')).toHaveLength(1)
  await guest.close()
})

test('the offer reads as in the design, and names whatever the guest has', () => {
  const nothing = { tasks: 0, deleted: 0, projects: 0, labels: 0, results: 0, settings: false }
  const lines = (offer: Partial<GuestImportOffer>) =>
    guestImportLines({ ...nothing, ...offer }).map(({ name, value }) => `${name}: ${value}`)
  expect(
    lines({ tasks: 16, projects: 3, labels: 3, deleted: 1, results: 4, settings: true }),
  ).toEqual(['Задачи: 16 задач', 'Результаты: 4 результата', 'Настройки помодоро: Перенести'])
  expect(lines({ projects: 2, labels: 5, deleted: 1 })).toEqual([
    'Проекты: 2 проекта',
    'Метки: 5 меток',
    'Удалённые: 1 задача',
  ])
  expect(lines({ results: 21 })).toEqual(['Результаты: 21 результат'])
})

test('a guest with a project and a label alone is offered to move as well', async () => {
  const dir = await folder(null)
  const guest = openGuestTasks({ database: file(dir, 'guest'), newId: randomUUID })
  opened = []
  await guest.createProject({ name: 'Студия' })
  await guest.createLabel({ name: 'дизайн' })
  await guest.close()
  const files = { guest: file(dir, 'guest'), account: file(dir, 'account') }
  expect(await guestImportOffer(files)).toMatchObject({ tasks: 0, projects: 1, labels: 1 })
  await move(files.guest, files.account)
  expect(await countsIn(files.account)).toEqual({ ...none, projects: 1, labels: 1 })
  expect(await guestImportOffer(files)).toBeNull()
})

test('two moves at once are one, and what the guest makes after them moves the next time', async () => {
  for (const connections of [1, 2]) {
    const dir = await folder()
    const [guest, account] = [file(dir, 'guest'), file(dir, 'account')]
    const before = await countsIn(guest)
    const second = connections === 1 ? guest : file(dir, 'guest')
    await Promise.all([move(guest, account), move(second, account)])
    expect(await countsIn(account)).toEqual(before)
    expect(await countsIn(guest)).toEqual(none)
    expect(await readGuestImport(guest)).toBeNull()
    const queue = await queueOf(account)
    expect(new Set(queue).size).toBe(queue.length)
    await guest.execute('INSERT INTO tasks (id, title) VALUES (?, ?)', [randomUUID(), 'Новая'])
    await move(guest, account)
    expect(await countsIn(account)).toEqual({ ...before, tasks: before.tasks! + 1 })
    await closeAll()
  }
})

test('a row made between the consent and the account stays with the guest', async () => {
  const dir = await folder()
  const [guest, account] = [file(dir, 'guest'), file(dir, 'account')]
  const before = await countsIn(guest)
  const add = () =>
    guest.execute('INSERT INTO tasks (id, title) VALUES (?, ?)', [randomUUID(), 'Новая'])
  await importGuest({
    ...{ guest, account, owner: accountA, newId: randomUUID },
    ready: async () => void (await add()),
  })
  expect(await countsIn(account)).toEqual(before)
  expect(await guest.getAll('SELECT title, owner_id FROM tasks')).toEqual([
    { title: 'Новая', owner_id: null },
  ])
})

test('a consent is kept from its first moment, and the same account goes on without asking', async () => {
  const dir = await folder()
  const [guest, account] = [file(dir, 'guest'), file(dir, 'account')]
  const files = { guest, account }
  const before = await countsIn(guest)
  expect(await guestImportStatus(files)).toMatchObject({ begun: null, offer: { tasks: 4 } })
  // The app ends while it waits for the labels of the account.
  await expect(
    importGuest({
      ...files,
      owner: accountA,
      newId: randomUUID,
      ready: () => Promise.reject(stopped),
    }),
  ).rejects.toThrow(stopped.message)
  expect(await guestImportStatus(files)).toMatchObject({ begun: 'agreed', offer: { tasks: 4 } })
  await move(guest, account)
  expect(await countsIn(account)).toEqual(before)
  expect(await guestImportStatus(files)).toEqual({ begun: null, offer: null })
})

test('a rule Focus would refuse is written anew on the way', async () => {
  const dir = await folder(null)
  const guest = openGuestTasks({ database: file(dir, 'guest'), newId: randomUUID })
  await addSeries(guest, 'Чтение', { day: today, repeat: { kind: 'daily' } })
  // As an earlier version left it.
  const rule =
    '[{"from":"2026-12-24","kind":"daily"},{"from":"2026-12-26","kind":"none","last":"day"},{"from":"2026-12-28","kind":"daily"}]'
  await opened[0]!.execute('UPDATE tasks SET recurrence = ?', [rule])
  await guest.close()
  opened = []
  const account = file(dir, 'account')
  await move(file(dir, 'guest'), account)
  const { recurrence } = await account.get<{ recurrence: string }>('SELECT recurrence FROM tasks')
  expect(JSON.parse(recurrence)).toEqual([
    { from: '2026-12-24', kind: 'daily' },
    { from: '2026-12-27', kind: 'none' },
    { from: '2026-12-28', kind: 'daily' },
  ])
})

test('one row Focus does not take keeps none of the others in the account alone', async () => {
  const dir = await folder(null)
  const guest = openGuestTasks({ database: file(dir, 'guest'), newId: randomUUID })
  for (let count = 0; count < 60; count += 1)
    await guest.createTask({ title: 'Дело ' + count, day: today })
  await opened[0]!.execute("UPDATE tasks SET title = '' WHERE title = 'Дело 7'")
  await guest.close()
  opened = []
  const focus = fakeFocus()
  const mac = device('mac', focus)
  await sync(mac, focus)
  focus.respond = (operations) =>
    operations.some((each) => 'data' in each && (each.data as Row).title === '') ? 'invalid' : null
  await move(file(dir, 'guest'), databases.get(mac)!)
  await sync(mac, focus)
  const items = await itemsOf(mac, today, 'all')
  expect(items).toHaveLength(60)
  expect(items.filter(({ delivery }) => delivery.state === 'rejected')).toHaveLength(1)
  expect(items.filter(({ delivery }) => delivery.state === 'confirmed')).toHaveLength(59)
})
