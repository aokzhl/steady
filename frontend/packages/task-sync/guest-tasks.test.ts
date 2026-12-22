import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PowerSyncDatabase } from '@powersync/node'
import { afterEach, beforeEach, expect, test } from 'vitest'

import {
  guestTaskSchema,
  openGuestTasks,
  type TaskOccurrence,
  type TaskSpace,
} from '@steady/task-sync'

let dir: string
const opened: TaskSpace[] = []
let clock = new Date('2026-12-10T08:15:00.000Z')

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'steady-guest-tasks-'))
  clock = new Date('2026-12-10T08:15:00.000Z')
})

afterEach(async () => {
  await Promise.all(opened.splice(0).map((tasks) => tasks.close()))
  await rm(dir, { recursive: true, force: true })
})

function open() {
  const database = new PowerSyncDatabase({
    schema: guestTaskSchema,
    database: {
      dbFilename: 'tasks.sqlite',
      dbLocation: dir,
      implementation: { type: 'node:sqlite' },
    },
  })
  const tasks = openGuestTasks({ database, newId: randomUUID, now: () => clock })
  opened.push(tasks)
  databases.set(tasks, database)
  return tasks
}

const databases = new WeakMap<TaskSpace, PowerSyncDatabase>()
const databaseOf = (tasks: TaskSpace) => databases.get(tasks)!

async function reopen() {
  await opened.pop()?.close()
  return open()
}

/** The day's tasks once the list satisfies `predicate`. */
function listedWhen(
  tasks: TaskSpace,
  day: string,
  predicate: (list: TaskOccurrence[]) => boolean = () => true,
) {
  return new Promise<TaskOccurrence[]>((resolve, reject) => {
    const stop = tasks.watchDay(
      day,
      (list) => {
        if (!predicate(list)) return
        stop()
        resolve(list)
      },
      reject,
    )
  })
}

const shown = ({
  title,
  completed,
  scheduledOn,
  plannedTime,
  completedAt,
  delivery,
}: TaskOccurrence) => ({
  title,
  completed,
  scheduledOn,
  plannedTime,
  completedAt,
  delivery,
})

test('a guest task is listed on its day at once and after reopening the file', async () => {
  const tasks = open()
  const created = await tasks.createTask({ title: '  Позвонить врачу ', day: '2026-12-10' })
  await tasks.createTask({ title: 'Завтрашнее дело', day: '2026-12-11' })
  const expected = {
    title: 'Позвонить врачу',
    completed: false,
    scheduledOn: '2026-12-10',
    plannedTime: null,
    completedAt: null,
    // A guest task stays on this device: it has nothing to deliver.
    delivery: { state: 'local' },
  }
  expect(shown(created)).toEqual(expected)
  expect((await listedWhen(tasks, '2026-12-10', (list) => list.length > 0)).map(shown)).toEqual([
    expected,
  ])

  const reopened = await reopen()
  const [kept] = await listedWhen(reopened, '2026-12-10', (list) => list.length > 0)
  expect({ id: kept!.id, taskId: kept!.taskId, ...shown(kept!) }).toEqual({
    id: created.id,
    taskId: created.taskId,
    ...expected,
  })
})

test('a guest task without a date has no day and takes no time', async () => {
  const tasks = open()
  const undated = await tasks.createTask({ title: 'Когда-нибудь', day: null })
  expect(shown(undated)).toMatchObject({ scheduledOn: null, plannedTime: null })
  await expect(tasks.setPlannedTime(undated.id, 600)).rejects.toThrow(
    'Время можно задать только задаче с датой.',
  )
  await expect(tasks.createTask({ title: 'Дело', day: '10.12.2026' })).rejects.toThrow()
  await expect(tasks.createTask({ title: '  ', day: null })).rejects.toThrow()
  expect(await listedWhen(tasks, '2026-12-10')).toEqual([])
})

test('the guest file sends nothing: no connection, no upload queue, no unsent changes', async () => {
  const tasks = open()
  const database = databaseOf(tasks)
  const task = await tasks.createTask({ title: 'Позвонить врачу', day: '2026-12-10' })
  await tasks.setCompleted(task.id, true)
  await tasks.setPlannedTime(task.id, 600)
  expect(await tasks.unsentChanges()).toBe(0)
  expect((await database.getUploadQueueStats()).count).toBe(0)
  expect(database.currentStatus.connected).toBe(false)
  expect(database.currentStatus.connecting).toBe(false)
  // The rows have no owner until they move into an account.
  expect(
    await database.getAll(
      'SELECT owner_id FROM tasks UNION ALL SELECT owner_id FROM task_occurrences',
    ),
  ).toEqual([{ owner_id: null }, { owner_id: null }])
})

test('a closed guest space takes no commands', async () => {
  const tasks = open()
  await tasks.close()
  await expect(tasks.createTask({ title: 'Дело', day: '2026-12-10' })).rejects.toThrow(
    'Пространство задач закрыто.',
  )
  await expect(tasks.unsentChanges()).rejects.toThrow('Пространство задач закрыто.')
})

test('a guest mark keeps its moment, and a time is set and cleared, also after reopening', async () => {
  const tasks = open()
  const task = await tasks.createTask({ title: 'Позвонить врачу', day: '2026-12-10' })
  clock = new Date('2026-12-10T09:40:16.377Z')
  await tasks.setCompleted(task.id, true)
  await tasks.setPlannedTime(task.id, 9 * 60 + 30)
  const [marked] = await listedWhen(tasks, '2026-12-10', ([item]) => item?.plannedTime === 570)
  expect(shown(marked!)).toMatchObject({
    completed: true,
    completedAt: '2026-12-10T09:40:16.377Z',
    plannedTime: 570,
  })

  // Marking again keeps the moment of the first mark.
  clock = new Date('2026-12-10T10:00:00.000Z')
  await tasks.setCompleted(task.id, true)
  let reopened = await reopen()
  const [kept] = await listedWhen(reopened, '2026-12-10')
  expect(shown(kept!)).toMatchObject({
    completed: true,
    completedAt: '2026-12-10T09:40:16.377Z',
    plannedTime: 570,
  })

  await reopened.setPlannedTime(task.id, null)
  await reopened.setCompleted(task.id, false)
  reopened = await reopen()
  const [cleared] = await listedWhen(reopened, '2026-12-10')
  expect(shown(cleared!)).toMatchObject({ completed: false, completedAt: null, plannedTime: null })
})
