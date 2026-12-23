import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PowerSyncDatabase } from '@powersync/node'
import { afterEach, beforeEach, expect, test } from 'vitest'

import {
  openAccountTasks,
  taskSchema,
  type ProjectListItem,
  type TaskChangeOperation,
  type TaskChangeOutcome,
  type TaskDetails,
  type TaskSpace,
} from '@steady/task-sync'
import { chosenProjectProblem, projectDeliveryNote, takesTasks } from '@steady/task-sync/project'
import { hasQuickAdd } from '@steady/task-sync/task-list'
import { taskTables } from './model/task-tables.ts'
import { accountA } from './tooling/test-spaces.ts'

const day = '2026-12-23'
const access = ['', Buffer.from(JSON.stringify({ sub: accountA })).toString('base64url'), ''].join(
  '.',
)
let dir: string
let opened: TaskSpace[] = []

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'steady-project-sync-'))
})
afterEach(async () => {
  await Promise.all(opened.map((tasks) => tasks.close()))
  opened = []
  await rm(dir, { recursive: true, force: true })
})

type Row = Record<string, string | number | boolean | null>

/** Focus with the rows of one account: it changes a group from its revision alone (ADR-0012). */
function fakeFocus() {
  const rows = new Map<string, { table: keyof typeof taskTables; values: Row }>()
  const received: TaskChangeOperation[] = []
  const groupsOf = (table: keyof typeof taskTables) =>
    Object.entries(taskTables[table].groups) as [string, { revision: string; columns: string[] }][]
  function apply(operation: TaskChangeOperation): TaskChangeOutcome {
    const { id, row_id: rowId, table } = operation
    received.push(operation)
    if (operation.op === 'put') {
      const revisions = Object.fromEntries(groupsOf(table).map(([, group]) => [group.revision, 1]))
      rows.set(rowId, { table, values: { ...(operation.data as Row), ...revisions } })
      return { id, status: 'applied', revisions: {} }
    }
    const row = rows.get(rowId)
    if (operation.op === 'delete' || !row) return { id, status: 'rejected', reason: 'refused' }
    const data = operation.data as Row
    const [name, group] = groupsOf(table).find(([, each]) =>
      each.columns.some((column) => column in data),
    )!
    const revision = Number(row.values[group.revision])
    if ((operation.expected as Record<string, number>)[name] !== revision)
      return {
        id,
        status: 'conflict',
        confirmed: Object.fromEntries(group.columns.map((c) => [c, row.values[c] ?? null])),
        revisions: { [name]: revision },
      }
    Object.assign(row.values, data, { [group.revision]: revision + 1 })
    return { id, status: 'applied', revisions: { [name]: revision + 1 } }
  }
  return { rows, received, apply, online: true, respond: null as null | (() => 'invalid') }
}
type Focus = ReturnType<typeof fakeFocus>

const databases = new WeakMap<TaskSpace, PowerSyncDatabase>()

/** One device of the account with a file of its own. */
function device(name: string, focus: Focus) {
  const database = new PowerSyncDatabase({
    schema: taskSchema,
    database: {
      dbFilename: name + '.sqlite',
      dbLocation: dir,
      implementation: { type: 'node:sqlite' },
    },
  })
  const tasks = openAccountTasks({
    database,
    owner: accountA,
    endpoint: 'https://steady.test/sync',
    issueSyncToken: async () => null,
    newId: randomUUID,
    authorized: (request) => request(access),
    async applyTaskChanges(_access, operations) {
      if (!focus.online) throw new Error('offline')
      return focus.respond?.() ?? operations.map(focus.apply)
    },
    syncDelays: { retryDelayMs: 50, crudUploadThrottleMs: 10 },
    // oxlint-disable-next-line no-restricted-globals -- the pause of the package, shortened
    sleep: () => new Promise((resolve) => setTimeout(resolve, 5)),
  })
  databases.set(tasks, database)
  opened.push(tasks)
  return tasks
}

/** Brings what Focus holds once the queue is sent, as a PowerSync checkpoint does. */
async function sync(tasks: TaskSpace, focus: Focus) {
  await expect.poll(() => tasks.unsentChanges(), { timeout: 15_000 }).toBe(0)
  await databases.get(tasks)!.writeTransaction(async (tx) => {
    for (const table of Object.keys(taskTables)) await tx.execute(`DELETE FROM ps_data__${table}`)
    for (const [id, { table, values }] of focus.rows)
      await tx.execute(`INSERT INTO ps_data__${table} (id, data) VALUES (?, ?)`, [
        id,
        JSON.stringify(
          Object.fromEntries(
            Object.entries(values).map(([name, value]) => [
              name,
              typeof value === 'boolean' ? Number(value) : value,
            ]),
          ),
        ),
      ])
  })
}

function projectsWhen(tasks: TaskSpace, expected: (projects: ProjectListItem[]) => boolean) {
  return new Promise<ProjectListItem[]>((resolve, reject) => {
    const stop = tasks.watchProjects(
      {},
      (projects) => {
        if (!expected(projects)) return
        stop()
        resolve(projects)
      },
      reject,
    )
  })
}
const state = (expected: ProjectListItem['delivery']['state']) => (projects: ProjectListItem[]) =>
  projects[0]?.delivery.state === expected

function detailsWhen(
  tasks: TaskSpace,
  occurrence: string,
  expected: (details: TaskDetails) => boolean,
) {
  return new Promise<TaskDetails>((resolve, reject) => {
    const stop = tasks.watchTask(
      occurrence,
      (details) => {
        if (!details || !expected(details)) return
        stop()
        resolve(details)
      },
      reject,
    )
  })
}

test('a project and its task reach the other device of the account', async () => {
  const focus = fakeFocus()
  const mac = device('mac', focus)
  const phone = device('phone', focus)
  const project = await mac.createProject({ name: 'Студия', color: 'studio' })
  const task = await mac.createTask({ title: 'Макет', day, project: project.id })
  await projectsWhen(mac, state('pending'))
  await sync(mac, focus)
  await sync(phone, focus)
  await projectsWhen(mac, state('confirmed'))
  expect(focus.received.map(({ table, op }) => [table, op])).toEqual([
    ['projects', 'put'],
    ['tasks', 'put'],
    ['task_occurrences', 'put'],
  ])
  expect(focus.received[0]).toMatchObject({
    row_id: project.id,
    data: { name: 'Студия', color: 'studio', archived: false, created_at: project.createdAt },
  })
  expect(await projectsWhen(phone, state('confirmed'))).toMatchObject([{ ...project, open: 1 }])
  expect((await detailsWhen(phone, task.id, () => true)).project).toEqual(project)
})

test('a rename on one device and the archive on another, both offline, join', async () => {
  const focus = fakeFocus()
  const mac = device('mac', focus)
  const phone = device('phone', focus)
  const project = await mac.createProject({ name: 'Студия' })
  await sync(mac, focus)
  await sync(phone, focus)
  focus.online = false
  // Renamed twice, the second change follows the first in the queue.
  await mac.renameProject(project.id, 'Студия дизайна')
  await mac.renameProject(project.id, 'Студия света')
  await phone.archiveProject(project.id)
  focus.online = true
  await sync(mac, focus)
  await sync(phone, focus)
  await sync(mac, focus)
  for (const tasks of [mac, phone])
    expect(await projectsWhen(tasks, state('confirmed'))).toMatchObject([
      { id: project.id, name: 'Студия света', archived: true },
    ])
})

test('two names conflict: the local one stays here and is not sent, the archive still is', async () => {
  const focus = fakeFocus()
  const mac = device('mac', focus)
  const phone = device('phone', focus)
  const project = await mac.createProject({ name: 'Студия' })
  const task = await mac.createTask({ title: 'Макет', day, project: project.id })
  await sync(mac, focus)
  await sync(phone, focus)
  await mac.renameProject(project.id, 'Студия дизайна')
  await sync(mac, focus)
  await phone.renameProject(project.id, 'Мастерская')
  await sync(phone, focus)
  const [shown] = await projectsWhen(phone, state('conflict'))
  expect(shown).toMatchObject({
    name: 'Мастерская',
    delivery: { state: 'conflict', group: 'name' },
  })
  expect(projectDeliveryNote(shown!.delivery)).toBe('Конфликт: на сервере другое название')
  // Its tasks show the same local name.
  expect((await detailsWhen(phone, task.id, () => true)).project?.name).toBe('Мастерская')
  expect(await projectsWhen(mac, () => true)).toMatchObject([{ name: 'Студия дизайна' }])
  // A later name joins the local side; another group is sent as usual.
  await phone.renameProject(project.id, 'Мастерская света')
  await phone.archiveProject(project.id)
  await sync(phone, focus)
  await sync(mac, focus)
  expect(await projectsWhen(phone, state('conflict'))).toMatchObject([
    { name: 'Мастерская света', archived: true },
  ])
  expect(await projectsWhen(mac, state('confirmed'))).toMatchObject([
    { name: 'Студия дизайна', archived: true },
  ])
  // Once the other device takes the same name, nothing is left to choose.
  await mac.renameProject(project.id, 'Мастерская света')
  await sync(mac, focus)
  await sync(phone, focus)
  await projectsWhen(phone, state('confirmed'))
})

test('a name typed while another device renamed the project conflicts instead of replacing it', async () => {
  const focus = fakeFocus()
  const mac = device('mac', focus)
  const phone = device('phone', focus)
  const project = await mac.createProject({ name: 'Студия' })
  await sync(mac, focus)
  await sync(phone, focus)
  const [seen] = await projectsWhen(phone, state('confirmed'))
  await mac.renameProject(project.id, 'Студия дизайна')
  await sync(mac, focus)
  await sync(phone, focus)
  await phone.renameProject(project.id, 'Мастерская', seen!.revisions.name)
  await sync(phone, focus)
  expect(await projectsWhen(phone, state('conflict'))).toMatchObject([{ name: 'Мастерская' }])
})

test('the project of a task conflicts apart from its other fields', async () => {
  const focus = fakeFocus()
  const mac = device('mac', focus)
  const phone = device('phone', focus)
  const studio = await mac.createProject({ name: 'Студия' })
  const home = await mac.createProject({ name: 'Личное' })
  const task = await mac.createTask({ title: 'Макет', day })
  await sync(mac, focus)
  await sync(phone, focus)
  await mac.setTaskProject(task.taskId, studio.id)
  await mac.renameTask(task.taskId, 'Макет лендинга')
  await sync(mac, focus)
  await phone.setTaskProject(task.taskId, home.id)
  await phone.setPriority(task.taskId, 'high')
  await sync(phone, focus)
  const shown = await detailsWhen(phone, task.id, ({ delivery }) => delivery.state === 'conflict')
  expect(shown).toMatchObject({
    title: 'Макет лендинга',
    priority: 'high',
    project: { id: home.id },
    delivery: { state: 'conflict', group: 'project' },
    deliveries: { project: { state: 'conflict', group: 'project' }, priority: {} },
  })
})

test('a project whose creation Focus refused stays with its name and its reason', async () => {
  const focus = fakeFocus()
  focus.respond = () => 'invalid'
  const mac = device('mac', focus)
  const project = await mac.createProject({ name: 'Студия' })
  await sync(mac, focus)
  const [shown] = await projectsWhen(mac, state('rejected'))
  expect(shown).toMatchObject({ id: project.id, name: 'Студия', open: 0 })
  expect(projectDeliveryNote(shown!.delivery)).toBe('Не отправлено: сервер не принял данные')
  await expect(mac.renameProject(project.id, 'Другое')).rejects.toThrow('этого проекта')
})

test('a project whose creation Focus refused takes no tasks, which would stay here with it', async () => {
  const focus = fakeFocus()
  const mac = device('mac', focus)
  const task = await mac.createTask({ title: 'Макет', day })
  await sync(mac, focus)
  focus.respond = () => 'invalid'
  const project = await mac.createProject({ name: 'Студия' })
  await sync(mac, focus)
  const [shown] = await projectsWhen(mac, state('rejected'))
  const problem = 'Сервер не принял этот проект. Выберите другой.'
  expect(takesTasks(shown!)).toBe(false)
  expect(hasQuickAdd({ project: project.id }, shown)).toBe(false)
  expect(chosenProjectProblem(project.id, [shown!])).toBe(problem)
  await expect(mac.createTask({ title: 'Анкета', day, project: project.id })).rejects.toThrow(
    problem,
  )
  await expect(mac.setTaskProject(task.taskId, project.id)).rejects.toThrow(problem)
  expect(await mac.unsentChanges()).toBe(0)
})

test('a refused change of a project leaves it open to tasks', async () => {
  const focus = fakeFocus()
  const mac = device('mac', focus)
  const project = await mac.createProject({ name: 'Студия' })
  await sync(mac, focus)
  focus.respond = () => 'invalid'
  await mac.renameProject(project.id, 'Студия дизайна')
  await sync(mac, focus)
  const [shown] = await projectsWhen(mac, state('rejected'))
  expect(shown!.delivery).toMatchObject({ group: 'name' })
  expect(takesTasks(shown!)).toBe(true)
  focus.respond = null
  await mac.createTask({ title: 'Макет', day, project: project.id })
})

test('two colours conflict, and so do an archive and a restoration', async () => {
  const focus = fakeFocus()
  const mac = device('mac', focus)
  const phone = device('phone', focus)
  const project = await mac.createProject({ name: 'Студия' })
  await sync(mac, focus)
  await sync(phone, focus)
  await mac.setProjectColor(project.id, 'violet')
  await sync(mac, focus)
  await phone.setProjectColor(project.id, 'teal')
  await sync(phone, focus)
  const [coloured] = await projectsWhen(phone, state('conflict'))
  expect(coloured).toMatchObject({
    color: 'teal',
    delivery: { state: 'conflict', group: 'color' },
  })
  expect(projectDeliveryNote(coloured!.delivery)).toBe('Конфликт: на сервере другой цвет')
  await mac.setProjectColor(project.id, 'teal')
  await sync(mac, focus)
  await sync(phone, focus)
  await projectsWhen(phone, state('confirmed'))

  // The phone sends the archive to the project the Mac has archived and restored meanwhile.
  await mac.archiveProject(project.id)
  await sync(mac, focus)
  await mac.restoreProject(project.id)
  await sync(mac, focus)
  await phone.archiveProject(project.id)
  await sync(phone, focus)
  const [archived] = await projectsWhen(phone, state('conflict'))
  expect(archived).toMatchObject({
    archived: true,
    delivery: { state: 'conflict', group: 'archived', archived: false },
  })
  expect(projectDeliveryNote(archived!.delivery)).toBe('Конфликт: на сервере проект не в архиве')
  expect(await projectsWhen(mac, state('confirmed'))).toMatchObject([{ archived: false }])
})
