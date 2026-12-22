import { randomUUID } from 'node:crypto'
import { describe, expect, test } from 'vitest'

import type { TaskDetails, TaskPriority, TaskSpace } from '@steady/task-sync'
import {
  priorityFlagLabel,
  priorityLabel,
  priorityToken,
  taskPriorities,
} from './model/task-priority.ts'
import { noteProblem } from './model/task-note.ts'
import { titleProblem } from './model/task-title.ts'
import { accountA, testSpaces } from './tooling/test-spaces.ts'

const today = '2026-12-10'
const { open, closeAll } = testSpaces()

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

describe.each(['guest', accountA])('the title and the priority of %s', (owner) => {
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

  test('the note is kept exactly, also after reopening the file, and no list carries it', async () => {
    const tasks = open(owner)
    const task = await tasks.createTask({ title: 'Позвонить врачу', day: today })
    expect((await detailsWhen(tasks, task.id))!.note).toBeNull()
    const note = '  Взять **справку**\n\n- 健康保険証 😀\n# не разметка\n'
    await tasks.setNote(task.taskId, note)
    await tasks.renameTask(task.taskId, 'Позвонить врачу утром')
    await closeAll()
    const reopened = open(owner)
    expect(await detailsWhen(reopened, task.id)).toMatchObject({
      note,
      title: 'Позвонить врачу утром',
    })
    const [item] = await new Promise<object[]>((resolve, reject) => {
      const stop = reopened.watchList(
        'today',
        today,
        (items) => {
          stop()
          resolve(items)
        },
        reject,
      )
    })
    expect(item).not.toHaveProperty('note')
    await reopened.setNote(task.taskId, ' \n')
    expect((await detailsWhen(reopened, task.id))!.note).toBeNull()
  })

  test('a note that is too long or has a NUL is refused, and the saved one stays', async () => {
    const tasks = open(owner)
    const task = await tasks.createTask({ title: 'Позвонить врачу', day: null })
    const longest = '😀'.repeat(50_000)
    await tasks.setNote(task.taskId, longest)
    for (const note of [longest + 'я', 'a\0b'])
      await expect(tasks.setNote(task.taskId, note)).rejects.toThrow(noteProblem(note)!)
    expect((await detailsWhen(tasks, task.id))!.note).toBe(longest)
  })

  test('changing a missing task fails, and it has no details', async () => {
    const tasks = open(owner)
    await expect(tasks.renameTask(randomUUID(), 'Дело')).rejects.toThrow('Задача не найдена.')
    await expect(tasks.setPriority(randomUUID(), 'low')).rejects.toThrow('Задача не найдена.')
    await expect(tasks.setNote(randomUUID(), 'Текст')).rejects.toThrow('Задача не найдена.')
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
  // Focus and PostgreSQL count code points, and so does the limit.
  expect(titleProblem('😀'.repeat(500))).toBeNull()
  expect(titleProblem('😀'.repeat(501))).toBe('Сократите название до 500 символов. Сейчас 501.')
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
