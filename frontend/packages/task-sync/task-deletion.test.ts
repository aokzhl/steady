import { randomUUID } from 'node:crypto'
import { describe, expect, test } from 'vitest'

import type {
  TaskDetails,
  TaskList,
  TaskListCounts,
  TaskListItem,
  TaskOccurrence,
  TaskSpace,
} from '@steady/task-sync'
import { emptyListTitle, hasQuickAdd, listItems, listTitle, taskLists } from './model/task-lists.ts'
import { taskRowMeta } from './model/task-row.ts'
import { accountA, testSpaces } from './tooling/test-spaces.ts'

const today = '2026-12-21'
const { open, closeAll, databaseOf } = testSpaces()

/** The first value a watch gives. */
const first = <T>(
  watch: (listener: (value: T) => void, onError: (error: Error) => void) => () => void,
) =>
  new Promise<T>((resolve, reject) => {
    const stop = watch((value) => {
      stop()
      resolve(value)
    }, reject)
  })

const listed = (tasks: TaskSpace, list: TaskList) =>
  first<TaskListItem[]>((...on) => tasks.watchList(list, today, ...on))
const titles = async (tasks: TaskSpace, list: TaskList) =>
  (await listed(tasks, list)).map(({ title }) => title)
const counts = (tasks: TaskSpace) =>
  first<TaskListCounts>((...on) => tasks.watchCounts(today, ...on))
const details = (tasks: TaskSpace, occurrence: string) =>
  first<TaskDetails | null>((...on) => tasks.watchTask(occurrence, ...on))
const isEmpty = (tasks: TaskSpace) => first<boolean>((...on) => tasks.watchEmpty(...on))

/** Every list that shows `title`. */
async function listsWith(tasks: TaskSpace, title: string) {
  const showing: TaskList[] = []
  for (const list of taskLists) if ((await titles(tasks, list)).includes(title)) showing.push(list)
  return showing
}

describe.each(['guest', accountA])('a deleted task of %s', (owner) => {
  async function overdueTask(tasks: TaskSpace) {
    const task = await tasks.createTask({ title: 'Перенести старую папку', day: '2026-12-19' })
    await tasks.setPlannedTime(task.id, 540)
    await tasks.setPriority(task.taskId, 'high')
    await tasks.setNote(task.taskId, 'Код от **замка**: 12')
    return task
  }

  test('is only in «Удалённые» and comes back unchanged, also after reopening the file', async () => {
    let tasks = open(owner)
    const task = await overdueTask(tasks)
    await tasks.createTask({ title: 'Купить хлеб', day: today })
    const before = (await details(tasks, task.id))!
    expect(before.deletedAt).toBeNull()

    await tasks.deleteTask(task.taskId)
    for (const reopened of [false, true]) {
      if (reopened) {
        await closeAll()
        tasks = open(owner)
      }
      expect(await listsWith(tasks, task.title)).toEqual(['deleted'])
      expect(await counts(tasks)).toEqual({ all: 1, today: 1, tomorrow: 0, next7: 1, inbox: 1 })
      const day = await first<TaskOccurrence[]>((...on) => tasks.watchDay('2026-12-19', ...on))
      expect(day).toEqual([])
    }
    const { deletedAt, ...deleted } = (await details(tasks, task.id))!
    expect(deletedAt).toMatch(/^\d{4}-\d{2}-\d{2}T.*Z$/)
    expect(deleted).toMatchObject({ id: task.id, title: task.title, scheduledOn: '2026-12-19' })

    await tasks.restoreTask(task.taskId)
    for (const reopened of [false, true]) {
      if (reopened) {
        await closeAll()
        tasks = open(owner)
      }
      expect(await listsWith(tasks, task.title)).toEqual(['all', 'today', 'inbox'])
      expect((await listed(tasks, 'today'))[0]).toMatchObject({
        id: task.id,
        group: { kind: 'overdue' },
      })
      const { delivery: _, deliveries: _each, ...restored } = (await details(tasks, task.id))!
      expect(before).toMatchObject(restored)
    }
  })

  test('keeps its completion', async () => {
    const tasks = open(owner)
    const task = await overdueTask(tasks)
    await tasks.setCompleted(task.id, true)
    const { completedAt } = (await details(tasks, task.id))!
    await tasks.deleteTask(task.taskId)
    expect(await listsWith(tasks, task.title)).toEqual(['deleted'])
    await tasks.restoreTask(task.taskId)
    expect(await listsWith(tasks, task.title)).toEqual(['completed'])
    expect(await details(tasks, task.id)).toMatchObject({ completed: true, completedAt })
  })

  test('cannot be marked or changed until it is restored', async () => {
    const tasks = open(owner)
    const task = await overdueTask(tasks)
    await tasks.deleteTask(task.taskId)
    const before = await details(tasks, task.id)
    for (const change of [
      () => tasks.setCompleted(task.id, true),
      () => tasks.setPlannedTime(task.id, 600),
      () => tasks.renameTask(task.taskId, 'Другое'),
      () => tasks.setPriority(task.taskId, null),
      () => tasks.setNote(task.taskId, null),
      () => tasks.setSchedule(task.id, { day: null, plannedTime: null }),
    ])
      await expect(change()).rejects.toThrow('Задача удалена. Восстановите её, чтобы изменить.')
    // Deleting it again keeps the moment of the first deletion.
    await tasks.deleteTask(task.taskId)
    expect((await details(tasks, task.id))!.deletedAt).toBe(before!.deletedAt)

    await tasks.restoreTask(task.taskId)
    await tasks.renameTask(task.taskId, 'Другое')
    expect((await details(tasks, task.id))!.title).toBe('Другое')
    await expect(tasks.deleteTask(randomUUID())).rejects.toThrow('Задача не найдена.')
    await expect(tasks.restoreTask(randomUUID())).rejects.toThrow('Задача не найдена.')
  })

  test('keeps its rows with the last title for the focus history', async () => {
    const tasks = open(owner)
    const task = await overdueTask(tasks)
    await tasks.renameTask(task.taskId, 'Последнее название')
    await tasks.deleteTask(task.taskId)
    // The history of #142 and #144 reads them by the occurrence, whatever the lists show.
    expect(
      await databaseOf(tasks).getAll(
        `SELECT o.id, t.title FROM task_occurrences o JOIN tasks t ON t.id = o.task_id`,
      ),
    ).toEqual([{ id: task.id, title: 'Последнее название' }])
  })

  test('leaves the storage without tasks', async () => {
    const tasks = open(owner)
    const task = await overdueTask(tasks)
    expect(await isEmpty(tasks)).toBe(false)
    await tasks.deleteTask(task.taskId)
    expect(await isEmpty(tasks)).toBe(true)
    await tasks.restoreTask(task.taskId)
    expect(await isEmpty(tasks)).toBe(false)
  })
})

test('«Удалённые» puts the last deleted first, whatever its day, synced or not', () => {
  const deleted = (title: string, deletedAt: string | null, scheduledOn: string | null = null) => ({
    id: title,
    taskId: title,
    title,
    completed: false,
    delivery: { state: 'confirmed' } as const,
    scheduledOn,
    deletedAt,
    createdAt: null,
  })
  // This device keeps milliseconds, PowerSync brings microseconds from Focus.
  const items = listItems('deleted', today, [
    deleted('Раньше всех', '2026-12-20T09:00:00.000Z', '2026-12-19'),
    deleted('С другого устройства', '2026-12-21T09:00:00.750000Z', '2026-12-30'),
    deleted('Не удалена', null, today),
    deleted('Здесь', '2026-12-21T09:00:00.500Z'),
  ])
  expect(items.map(({ title }) => title)).toEqual(['С другого устройства', 'Здесь', 'Раньше всех'])
})

test('«Удалённые» has no quick add, its own empty state and rows that are not overdue', () => {
  expect(taskLists.at(-1)).toBe('deleted')
  expect(listTitle('deleted')).toBe('Удалённые')
  expect(hasQuickAdd('deleted')).toBe(false)
  for (const storageEmpty of [false, true])
    expect(emptyListTitle('deleted', storageEmpty)).toBe('Удалённых задач нет')
  const row = { day: '2026-12-19', today, completed: false }
  expect(taskRowMeta({ ...row, deletedAt: '2026-12-21T09:00:00.000Z' })).toEqual({
    schedule: '19 дек.',
    overdue: false,
    note: null,
  })
  expect(taskRowMeta(row).overdue).toBe(true)
})
