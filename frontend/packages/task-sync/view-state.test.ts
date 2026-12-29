import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PowerSyncDatabase } from '@powersync/node'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'

import {
  guestTaskSchema,
  openAccountTasks,
  openGuestTasks,
  taskSchema,
  type TaskSpace,
  type ViewState,
} from '@steady/task-sync'
import { itemsOf, shownEmpty, shownItems, when } from './tooling/watches.ts'

const accountA = 'ead06aae-43ad-4178-96e7-9e83d159c4a0'
const accountB = '0b5e7a52-6d0f-4f3c-8f0e-1b7f6f7f3c11'
const firstView: ViewState = {
  module: 'tasks',
  list: 'today',
  filter: { period: 'all', labels: [], match: 'any' },
  occurrence: null,
  sidebarHidden: false,
  detailsHidden: false,
  expanded: [],
  calendar: { month: null, day: null, completed: false, folded: [] },
  focusTool: 'pomodoro',
  report: {
    ...{ period: 'week', day: null, view: 'summary', group: 'tasks' },
    ...{ tool: null, project: null, labels: [], match: 'any' },
  },
  chat: null,
  assistant: null,
}
let dir: string
const opened: TaskSpace[] = []
const databases = new WeakMap<TaskSpace, PowerSyncDatabase>()

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'steady-view-state-'))
})

afterEach(async () => {
  await closeAll()
  await rm(dir, { recursive: true, force: true })
})

/** Opens the space of the guest or an account, each in a file of its own as on a device. */
function open(owner: string) {
  const database = new PowerSyncDatabase({
    schema: owner === 'guest' ? guestTaskSchema : taskSchema,
    database: {
      dbFilename: owner + '.sqlite',
      dbLocation: dir,
      implementation: { type: 'node:sqlite' },
    },
  })
  const tasks =
    owner === 'guest'
      ? openGuestTasks({ database, newId: randomUUID })
      : // An account without a device session, as on an offline device.
        openAccountTasks({
          database,
          owner,
          endpoint: 'https://steady.test/sync',
          issueSyncToken: async () => null,
          authorized: async () => null,
          applyTaskChanges: async () => null,
          newId: randomUUID,
        })
  opened.push(tasks)
  databases.set(tasks, database)
  return tasks
}

async function closeAll() {
  await Promise.all(opened.splice(0).map((tasks) => tasks.close()))
}

/** Resolves once the space reports that it has no task, or that it has one. */
const emptyWhen = (tasks: TaskSpace, expected: boolean) =>
  when<boolean>(shownEmpty(tasks), (empty) => empty === expected)

describe.each(['guest', accountA])('the view state of %s', (owner) => {
  test('opens Today without a task on the first run', async () => {
    expect(await open(owner).readViewState()).toEqual(firstView)
  })

  test('is the same after reopening the file, a change keeps the rest of it', async () => {
    const tasks = open(owner)
    const occurrence = randomUUID()
    const expanded = [(await tasks.createTask({ title: 'Макет', day: null })).taskId]
    await tasks.saveViewState({ list: 'next7', occurrence, sidebarHidden: true, expanded })
    await closeAll()
    const reopened = open(owner)
    expect(await reopened.readViewState()).toEqual({
      ...firstView,
      list: 'next7',
      occurrence,
      sidebarHidden: true,
      expanded,
    })

    // The phone saves only the list.
    await reopened.saveViewState({ list: 'completed' })
    await reopened.saveViewState({ occurrence: null })
    await closeAll()
    expect(await open(owner).readViewState()).toEqual({
      ...firstView,
      list: 'completed',
      occurrence: null,
      sidebarHidden: true,
      expanded,
    })
  })

  test('keeps the details closed, and a file of the version before opens them', async () => {
    const tasks = open(owner)
    await tasks.saveViewState({ list: 'inbox', detailsHidden: true })
    // Another list says nothing about them.
    await tasks.saveViewState({ list: 'all' })
    await closeAll()
    const reopened = open(owner)
    expect(await reopened.readViewState()).toEqual({
      ...firstView,
      list: 'all',
      detailsHidden: true,
    })
    await databases.get(reopened)!.execute('UPDATE view_state SET details_hidden = NULL')
    expect(await reopened.readViewState()).toEqual({ ...firstView, list: 'all' })
  })

  test('keeps the open chat with the Assistant beside the rest of the place', async () => {
    const chat = 'b1e0a8a4-0f0c-4d39-9f3e-7d2d2f6f5a10'
    const tasks = open(owner)
    await tasks.saveViewState({ chat, assistant: 'off' })
    await tasks.saveViewState({ list: 'inbox' })
    await closeAll()
    const reopened = open(owner)
    expect(await reopened.readViewState()).toEqual({
      ...firstView,
      list: 'inbox',
      chat,
      assistant: 'off',
    })
    await reopened.saveViewState({ chat: null, assistant: null })
    expect(await reopened.readViewState()).toEqual({ ...firstView, list: 'inbox' })
  })

  test('forgets the opened tasks that are gone for good', async () => {
    const tasks = open(owner)
    const [kept, undone] = [
      await tasks.createTask({ title: 'Макет', day: null }),
      await tasks.createTask({ title: 'Ошибка', day: null }),
    ]
    await tasks.deleteTask(kept.taskId)
    await tasks.undoCreation(undone.taskId)
    await tasks.saveViewState({ expanded: [undone.taskId, kept.taskId] })
    expect((await tasks.readViewState()).expanded).toEqual([kept.taskId])
  })

  test('keeps the list of a label and its filter, and a shared list takes the place of both', async () => {
    const tasks = open(owner)
    const [label, other] = [randomUUID(), randomUUID()]
    const filter = { period: 'tomorrow', labels: [other], match: 'all' } as const
    await tasks.saveViewState({ list: { project: randomUUID() } })
    await tasks.saveViewState({ list: { label }, filter })
    await closeAll()
    const reopened = open(owner)
    expect(await reopened.readViewState()).toEqual({ ...firstView, list: { label }, filter })
    await reopened.saveViewState({ list: 'all' })
    expect(await reopened.readViewState()).toEqual({ ...firstView, list: 'all', filter })
    // What only a later version knows narrows nothing.
    await databases
      .get(reopened)!
      .execute("UPDATE view_state SET period = 'month', filter_labels = '{', filter_match = 'none'")
    expect((await reopened.readViewState()).filter).toEqual(firstView.filter)
  })

  test('opens a period on the day it is opened, not on the one it was kept on', async () => {
    const tasks = open(owner)
    const project = (await tasks.createProject({ name: 'Студия' })).id
    for (const day of ['2026-12-24', '2026-12-25'])
      await tasks.createTask({ title: day, day, project })
    const kept = async (period: 'today' | 'tomorrow', today: string) => {
      await tasks.saveViewState({ list: { project }, filter: { ...firstView.filter, period } })
      const { list, filter } = await tasks.readViewState()
      return (await itemsOf(tasks, today, list, filter)).map(({ title }) => title)
    }
    expect(await kept('tomorrow', '2026-12-23')).toEqual(['2026-12-24'])
    expect(await kept('tomorrow', '2026-12-24')).toEqual(['2026-12-25'])
    // A day later the first task is overdue.
    expect(await kept('today', '2026-12-25')).toEqual(['2026-12-24', '2026-12-25'])
  })

  test('refuses an unknown list and reads one of a later version as Today', async () => {
    const tasks = open(owner)
    await tasks.saveViewState({ list: 'tomorrow', sidebarHidden: true })
    await expect(tasks.saveViewState({ list: 'archive' as 'today' })).rejects.toThrow()
    expect((await tasks.readViewState()).list).toBe('tomorrow')
    // What a later version with more modules and lists leaves in the file.
    await databases
      .get(tasks)!
      .execute(
        "UPDATE view_state SET module = 'workouts', report_period = 'year', list = 'project:1'",
      )
    expect(await tasks.readViewState()).toEqual({ ...firstView, sidebarHidden: true })
  })

  test('returns to the period, the view and the tool of the report', async () => {
    const tasks = open(owner)
    const report = {
      period: 'month',
      day: '2026-11-01',
      view: 'timeline',
      group: 'projects',
      tool: 'stopwatch',
      project: 'inbox',
      labels: ['study', 'morning'],
      match: 'all',
    } as const
    await tasks.saveViewState({ module: 'report', report })
    await closeAll()
    const again = open(owner)
    expect(await again.readViewState()).toEqual({ ...firstView, module: 'report', report })
    await again.saveViewState({ report: { ...report, day: null, tool: null } })
    expect((await again.readViewState()).report).toEqual({ ...report, day: null, tool: null })
    await expect(
      again.saveViewState({ report: { ...report, day: '2026-02-31' } }),
    ).rejects.toThrow()
    // A row of the version before has only a part of it.
    await databases
      .get(again)!
      .execute(
        'UPDATE view_state SET report_group = NULL, report_project = NULL, report_labels = NULL, report_match = NULL',
      )
    expect((await again.readViewState()).report).toEqual({
      ...firstView.report,
      ...{ period: 'month', day: null, view: 'timeline' },
    })
  })

  test('is not a change to send', async () => {
    const tasks = open(owner)
    await tasks.saveViewState({ list: 'inbox' })
    expect(await tasks.unsentChanges()).toBe(0)
  })
})

describe.each(['guest', accountA])('the space of %s', (owner) => {
  test('is empty until its first task, whatever list shows it', async () => {
    const tasks = open(owner)
    expect(await emptyWhen(tasks, true)).toBe(true)
    const task = await tasks.createTask({ title: 'Когда-нибудь', day: null })
    expect(await emptyWhen(tasks, false)).toBe(false)
    // A completed task is still a task of the space.
    await tasks.setCompleted(task.id, true)
    await closeAll()
    expect(await emptyWhen(open(owner), false)).toBe(false)
  })

  test('reports a file that cannot be opened, and opens it once it can', async () => {
    const tasks = open(owner)
    await tasks.createTask({ title: 'Позвонить врачу', day: '2026-12-22' })
    await tasks.saveViewState({ list: 'inbox' })
    await closeAll()
    // Another process holds the write lock, which opening the file needs.
    const blocker = new DatabaseSync(join(dir, owner + '.sqlite'))
    blocker.exec('BEGIN IMMEDIATE')

    const broken = open(owner)
    const failure = (start: (fail: (error: unknown) => void) => unknown) =>
      new Promise((resolve) => void start(resolve))
    const failures = await Promise.all([
      failure((fail) => shownItems(broken, '2026-12-22', 'today')(() => {}, fail)),
      failure((fail) => broken.watchOpenTasks('2026-12-22', () => {}, fail)),
      failure((fail) => broken.watchFirstLoad(() => {}, fail)),
      failure((fail) => broken.readViewState().catch(fail)),
      failure((fail) => broken.saveViewState({ list: 'today' }).catch(fail)),
      failure((fail) => broken.createTask({ title: 'Дело', day: null }).catch(fail)),
    ])
    for (const error of failures) expect(error).toBeInstanceOf(Error)
    // Closing it is no failure: nothing was open.
    await closeAll()

    blocker.close()
    const again = open(owner)
    expect((await again.readViewState()).list).toBe('inbox')
    expect(await emptyWhen(again, false)).toBe(false)
  })
})

test('the guest and each account keep their own view state', async () => {
  await open('guest').saveViewState({ list: 'tomorrow' })
  await open(accountA).saveViewState({ list: 'inbox', occurrence: randomUUID() })
  expect(await open(accountB).readViewState()).toEqual(firstView)
  await closeAll()
  expect((await open('guest').readViewState()).list).toBe('tomorrow')
  expect((await open(accountA).readViewState()).list).toBe('inbox')
  expect(await open(accountB).readViewState()).toEqual(firstView)
})
