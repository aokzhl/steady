import { randomUUID } from 'node:crypto'
import { describe, expect, test } from 'vitest'

import type { TaskList, TaskListCounts, TaskListItem, TaskSpace } from '@steady/task-sync'
import { taskLists } from './model/task-lists.ts'
import { accountA, testSpaces } from './tooling/test-spaces.ts'

const today = '2026-12-10'
const { open, closeAll } = testSpaces()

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

const titles = async (tasks: TaskSpace, list: TaskList) =>
  (await first<TaskListItem[]>((...on) => tasks.watchList(list, today, ...on))).map(
    ({ title }) => title,
  )

const counts = (tasks: TaskSpace) =>
  first<TaskListCounts>((...on) => tasks.watchCounts(today, ...on))

describe.each(['guest', accountA])('undoing the creation of a task of %s', (owner) => {
  test('leaves nothing of the task in any list, also after reopening the file', async () => {
    const tasks = open(owner)
    await tasks.createTask({ title: 'Купить хлеб', day: today })
    const added = await tasks.createTask({ title: 'Позвонить в банк', day: today })
    // What was changed before the undo goes with the task.
    await tasks.renameTask(added.taskId, 'Позвонить в банк утром')
    await tasks.setCompleted(added.id, true)

    await tasks.undoCreation(added.taskId)
    // Repeating it, as after a lost answer, changes nothing.
    await tasks.undoCreation(added.taskId)
    const gone = async (space: TaskSpace) => {
      for (const list of taskLists)
        expect(await titles(space, list)).not.toContain('Позвонить в банк утром')
      expect(await titles(space, 'today')).toEqual(['Купить хлеб'])
      expect(await counts(space)).toMatchObject({ all: 1, today: 1, inbox: 1 })
      expect(await first((...on) => space.watchTask(added.id, ...on))).toBeNull()
    }
    await gone(tasks)
    await closeAll()
    await gone(open(owner))
  })

  test('leaves the storage empty after its only task', async () => {
    const tasks = open(owner)
    await tasks.saveDraft({
      title: 'Из формы',
      priority: 'high',
      note: '',
      project: null,
      labels: [],
      day: today,
      plannedTime: 540,
      repeat: null,
      children: [],
      newChild: '',
    })
    const added = await tasks.createTaskFromDraft()
    await tasks.undoCreation(added.taskId)
    expect(await first<boolean>((...on) => tasks.watchEmpty(...on))).toBe(true)
    // The form starts anew: the draft became the task and went with it.
    expect(await tasks.readDraft()).toBeNull()
  })

  test('of a task the space does not have changes nothing', async () => {
    const tasks = open(owner)
    await tasks.createTask({ title: 'Купить хлеб', day: today })
    await tasks.undoCreation(randomUUID())
    expect(await titles(tasks, 'today')).toEqual(['Купить хлеб'])
    await tasks.close()
    await expect(tasks.undoCreation(randomUUID())).rejects.toThrow('Пространство задач закрыто.')
  })
})

test('the guest has no task that the server refused', async () => {
  const tasks = open('guest')
  const added = await tasks.createTask({ title: 'Купить хлеб', day: today })
  await expect(tasks.discardRefused(added.taskId)).rejects.toThrow('Сервер не отклонял')
  expect(await titles(tasks, 'today')).toEqual(['Купить хлеб'])
})
