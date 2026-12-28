import { randomUUID } from 'node:crypto'
import { describe, expect, test } from 'vitest'

import type { TaskList, TaskSpace } from '@steady/task-sync'
import { taskLists } from './model/task-lists.ts'
import { accountA, testSpaces } from './tooling/test-spaces.ts'
import { countsOf, detailsOf, isEmpty, itemsOf } from './tooling/watches.ts'

const today = '2026-12-10'
const { open, closeAll } = testSpaces()

const titles = async (tasks: TaskSpace, list: TaskList) =>
  (await itemsOf(tasks, today, list)).map(({ title }) => title)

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
      expect(await countsOf(space, today)).toMatchObject({ all: 1, today: 1, inbox: 1 })
      expect(await detailsOf(space, added.id)).toBeNull()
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
    expect(await isEmpty(tasks)).toBe(true)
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
