import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PowerSyncDatabase } from '@powersync/node'
import { afterEach, beforeEach, describe, expect, test } from 'vitest'

import {
  guestTaskSchema,
  openAccountTasks,
  openGuestTasks,
  taskSchema,
  type TaskDetails,
  type TaskPriority,
  type TaskSpace,
} from '@steady/task-sync'
import {
  priorityFlagLabel,
  priorityLabel,
  priorityToken,
  taskPriorities,
} from './model/task-priority.ts'
import { titleProblem } from './model/task-title.ts'

const account = 'ead06aae-43ad-4178-96e7-9e83d159c4a0'
const today = '2026-12-10'
let dir: string
const opened: TaskSpace[] = []

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'steady-task-fields-'))
})

afterEach(async () => {
  await closeAll()
  await rm(dir, { recursive: true, force: true })
})

/** Opens the space of the guest or of an account without a device session. */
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
      : openAccountTasks({
          database,
          owner,
          endpoint: 'https://steady.test/sync',
          issueSyncToken: async () => null,
          authorized: async () => null,
          applyTaskChanges: async () => null,
          newId: randomUUID,
        })
  opened.push(tasks)
  return tasks
}

async function closeAll() {
  await Promise.all(opened.splice(0).map((tasks) => tasks.close()))
}

/** The details of an occurrence once they satisfy `expected`. */
function detailsWhen(
  tasks: TaskSpace,
  occurrence: string,
  expected: (details: TaskDetails | null) => boolean = () => true,
) {
  return new Promise<TaskDetails | null>((resolve, reject) => {
    const stop = tasks.watchTask(
      occurrence,
      (details) => {
        if (!expected(details)) return
        stop()
        resolve(details)
      },
      reject,
    )
  })
}

function listed(tasks: TaskSpace) {
  return new Promise<{ title: string; priority: TaskPriority | null }[]>((resolve, reject) => {
    const stop = tasks.watchList(
      'today',
      today,
      (items) => {
        stop()
        resolve(items.map(({ title, priority }) => ({ title, priority })))
      },
      reject,
    )
  })
}

describe.each(['guest', account])('the title and the priority of %s', (owner) => {
  test('are changed and kept after reopening the file, the rest of the task stays', async () => {
    const tasks = open(owner)
    const task = await tasks.createTask({
      title: 'Позвонить врачу',
      day: today,
    })
    await tasks.createTask({ title: 'Купить хлеб', day: today })
    await tasks.setPlannedTime(task.id, 540)
    await tasks.setCompleted(task.id, true)
    const before = (await detailsWhen(tasks, task.id))!
    expect(before).toMatchObject({
      title: 'Позвонить врачу',
      priority: null,
    })

    await tasks.renameTask(task.taskId, '  Позвонить врачу утром\n')
    await tasks.setPriority(task.taskId, 'highest')
    await closeAll()
    const reopened = open(owner)
    expect(await detailsWhen(reopened, task.id)).toMatchObject({
      id: task.id,
      taskId: task.taskId,
      title: 'Позвонить врачу утром',
      priority: 'highest',
      scheduledOn: today,
      plannedTime: 540,
      completed: true,
      completedAt: before.completedAt,
    })
    // The order of the list is by time and creation, whatever the priority.
    await reopened.setPriority(
      (await reopened.createTask({ title: 'Ещё', day: today })).taskId,
      'low',
    )
    expect(await listed(reopened)).toEqual([
      { title: 'Позвонить врачу утром', priority: 'highest' },
      { title: 'Купить хлеб', priority: null },
      { title: 'Ещё', priority: 'low' },
    ])
    await reopened.setPriority(task.taskId, null)
    expect((await detailsWhen(reopened, task.id))!.priority).toBeNull()
  })

  test('an empty, blank, long or NUL title is refused and the saved one stays', async () => {
    const tasks = open(owner)
    const task = await tasks.createTask({
      title: 'Позвонить врачу',
      day: null,
    })
    for (const title of ['', ' \n ', 'я'.repeat(501), 'Позвонить\0врачу']) {
      await expect(tasks.renameTask(task.taskId, title)).rejects.toThrow(titleProblem(title)!)
      await expect(tasks.createTask({ title, day: null })).rejects.toThrow(titleProblem(title)!)
    }
    await expect(tasks.setPriority(task.taskId, 'critical' as 'high')).rejects.toThrow()
    expect(await detailsWhen(tasks, task.id)).toMatchObject({
      title: 'Позвонить врачу',
      priority: null,
    })
    const long = '長い名前'.repeat(125)
    await tasks.renameTask(task.taskId, long)
    expect((await detailsWhen(tasks, task.id))!.title).toBe(long)
  })

  test('a title is one line', async () => {
    const tasks = open(owner)
    const task = await tasks.createTask({
      title: 'Позвонить\nврачу',
      day: null,
    })
    expect(task.title).toBe('Позвонить врачу')
    await tasks.renameTask(task.taskId, 'Купить \r\n  хлеб')
    expect((await detailsWhen(tasks, task.id))!.title).toBe('Купить хлеб')
  })

  test('changing a missing task fails, and it has no details', async () => {
    const tasks = open(owner)
    await expect(tasks.renameTask(randomUUID(), 'Дело')).rejects.toThrow('Задача не найдена.')
    await expect(tasks.setPriority(randomUUID(), 'low')).rejects.toThrow('Задача не найдена.')
    expect(await detailsWhen(tasks, randomUUID())).toBeNull()
  })

  test('open details follow every change', async () => {
    const tasks = open(owner)
    const task = await tasks.createTask({
      title: 'Позвонить врачу',
      day: today,
    })
    const renamed = detailsWhen(tasks, task.id, (details) => details?.title === 'Утром')
    await tasks.renameTask(task.taskId, 'Утром')
    expect((await renamed)!.id).toBe(task.id)
  })
})

test('a title tells what to correct', () => {
  expect(titleProblem('Позвонить врачу')).toBeNull()
  expect(titleProblem('  ')).toBe('Введите название задачи.')
  expect(titleProblem('я'.repeat(500) + '  ')).toBeNull()
  expect(titleProblem('я'.repeat(512))).toBe('Сократите название до 500 символов. Сейчас 512.')
  expect(titleProblem('a\0b')).toBe('Удалите из названия недопустимый символ (NUL).')
})

test('the priorities have the labels, the order and the colours of the MVP', () => {
  expect(taskPriorities.map((value) => [priorityLabel(value), priorityToken(value)])).toEqual([
    ['Без приоритета', null],
    ['Самый высокий', 'priority-critical'],
    ['Высокий', 'priority-urgent'],
    ['Средний', 'priority-high'],
    ['Низкий', 'priority-medium'],
    ['Самый низкий', 'priority-low'],
  ])
  expect(priorityFlagLabel('high')).toBe('Приоритет: Высокий')
  expect(priorityFlagLabel(null)).toBe('Приоритет: Без приоритета')
})
