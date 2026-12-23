import { describe, expect, test } from 'vitest'

import type { TaskDraft, TaskListItem, TaskSpace } from '@steady/task-sync'
import { isEmptyDraft, newDraft, sameDraft } from './model/task-draft.ts'
import { accountA, accountB, testSpaces } from './tooling/test-spaces.ts'

const today = '2026-12-22'
const { open, closeAll, databaseOf } = testSpaces()

const draft: TaskDraft = {
  title: '  Позвонить врачу',
  priority: 'high',
  note: 'Взять **полис**\n',
  project: null,
  labels: [],
  day: '2026-12-23',
  plannedTime: 9 * 60 + 30,
  repeat: null,
  pomodoroPlan: null,
  children: [],
  newChild: '',
}

function listed(tasks: TaskSpace) {
  return new Promise<TaskListItem[]>((resolve, reject) => {
    const stop = tasks.watchList(
      'all',
      today,
      (items) => {
        stop()
        resolve(items)
      },
      reject,
    )
  })
}

function noteOf(tasks: TaskSpace, occurrence: string) {
  return new Promise<string | null | undefined>((resolve, reject) => {
    const stop = tasks.watchTask(
      occurrence,
      (details) => {
        stop()
        resolve(details?.note)
      },
      reject,
    )
  })
}

test('a new form takes its day from the list it is opened in', () => {
  const blank = {
    title: '',
    priority: null,
    note: null,
    project: null,
    labels: [],
    plannedTime: null,
    repeat: null,
    pomodoroPlan: null,
    children: [],
    newChild: '',
  }
  expect(newDraft('today', today)).toEqual({ ...blank, day: '2026-12-22' })
  expect(newDraft('tomorrow', today)).toEqual({ ...blank, day: '2026-12-23' })
  for (const list of ['all', 'next7', 'inbox', 'completed'] as const)
    expect(newDraft(list, today)).toEqual({ ...blank, day: null })
})

test('two forms are the same until any of their fields differs', () => {
  const blank = newDraft('today', today)
  expect(sameDraft(blank, { ...blank })).toBe(true)
  for (const change of [
    { title: 'П' },
    { priority: 'low' },
    { note: 'Заметка' },
    { day: null },
    { plannedTime: 540 },
  ] satisfies Partial<TaskDraft>[])
    expect(sameDraft(blank, { ...blank, ...change })).toBe(false)
})

test('a draft without a title, priority, note and time is empty, whatever its day', () => {
  const blank = newDraft('today', today)
  for (const change of [{}, { day: null }, { title: ' ' }, { note: '' }])
    expect(isEmptyDraft({ ...blank, ...change })).toBe(true)
  for (const change of [
    { title: 'П' },
    { priority: 'low' },
    { note: 'Заметка' },
    { plannedTime: 0 },
  ] satisfies Partial<TaskDraft>[])
    expect(isEmptyDraft({ ...blank, ...change })).toBe(false)
})

describe.each(['guest', accountA])('the draft of %s', (owner) => {
  test('is none until saved, then the same after reopening the file', async () => {
    const tasks = open(owner)
    expect(await tasks.readDraft()).toBeNull()
    await tasks.saveDraft({ ...draft, title: 'П' })
    await tasks.saveDraft(draft)
    await closeAll()
    // The text stays as it was typed; it is trimmed when the task is created.
    expect(await open(owner).readDraft()).toEqual(draft)
  })

  test('keeps what is not a task yet: an empty title with a priority', async () => {
    const tasks = open(owner)
    const untitled: TaskDraft = { ...newDraft('inbox', today), priority: 'lowest', note: 'Текст' }
    await tasks.saveDraft(untitled)
    expect(await tasks.readDraft()).toEqual(untitled)
    await expect(tasks.createTaskFromDraft()).rejects.toThrow('Введите название задачи.')
    expect(await tasks.readDraft()).toEqual(untitled)
    expect(await listed(tasks)).toEqual([])
  })

  test('is gone after deleting it, also after reopening the file', async () => {
    const tasks = open(owner)
    await tasks.saveDraft(draft)
    await tasks.deleteDraft()
    await tasks.deleteDraft()
    expect(await tasks.readDraft()).toBeNull()
    await closeAll()
    expect(await open(owner).readDraft()).toBeNull()
  })

  test('becomes exactly one task and is gone', async () => {
    const tasks = open(owner)
    await tasks.saveDraft(draft)
    const created = await tasks.createTaskFromDraft()
    const expected = {
      title: 'Позвонить врачу',
      priority: 'high',
      completed: false,
      scheduledOn: '2026-12-23',
      plannedTime: 570,
      completedAt: null,
    }
    expect(created).toMatchObject(expected)
    // A repeated command, as from a second Enter, has no draft to create from.
    await expect(tasks.createTaskFromDraft()).rejects.toThrow('Черновика нет.')
    await closeAll()
    const reopened = open(owner)
    expect(await reopened.readDraft()).toBeNull()
    expect(await listed(reopened)).toMatchObject([
      { id: created.id, taskId: created.taskId, ...expected },
    ])
    expect(await noteOf(reopened, created.id)).toBe('Взять **полис**\n')
  })

  test('stays for a retry without a duplicate when creating fails halfway', async () => {
    const tasks = open(owner)
    await tasks.saveDraft(draft)
    // The occurrence cannot be written after its task was.
    const table = (owner === 'guest' ? 'ps_data_local__' : 'ps_data__') + 'task_occurrences'
    await databaseOf(tasks).execute(
      `CREATE TRIGGER full_disk BEFORE INSERT ON ${table}
       BEGIN SELECT RAISE(ABORT, 'disk is full'); END`,
    )
    await expect(tasks.createTaskFromDraft()).rejects.toThrow('disk is full')
    expect(await listed(tasks)).toEqual([])
    expect(await tasks.unsentChanges()).toBe(0)
    await databaseOf(tasks).execute('DROP TRIGGER full_disk')
    await closeAll()

    const reopened = open(owner)
    expect(await reopened.readDraft()).toEqual(draft)
    await reopened.createTaskFromDraft()
    expect(await listed(reopened)).toHaveLength(1)
    expect(await reopened.readDraft()).toBeNull()
  })

  test('keeps a note that is too long, which no task gets', async () => {
    const tasks = open(owner)
    const long = { ...draft, note: 'я'.repeat(50_001) }
    await tasks.saveDraft(long)
    await expect(tasks.createTaskFromDraft()).rejects.toThrow('Сократите заметку')
    expect(await tasks.readDraft()).toEqual(long)
    expect(await listed(tasks)).toEqual([])
  })

  test('takes only a real day, time and priority', async () => {
    const tasks = open(owner)
    await tasks.saveDraft(draft)
    for (const change of [
      { day: '23.12.2026' },
      { plannedTime: 1440 },
      { day: null },
      { priority: 'critical' as 'high' },
    ])
      await expect(tasks.saveDraft({ ...draft, ...change })).rejects.toThrow()
    expect(await tasks.readDraft()).toEqual(draft)
  })
})

test('a draft is not a change to send, the task created from it is', async () => {
  const tasks = open(accountA)
  await tasks.saveDraft(draft)
  expect(await tasks.unsentChanges()).toBe(0)
  await tasks.createTaskFromDraft()
  // The task and its occurrence, as one transaction.
  expect(await tasks.unsentChanges()).toBe(2)
  const transaction = await databaseOf(tasks).getNextCrudTransaction()
  expect(transaction?.crud.map(({ table, opData }) => [table, opData?.priority ?? null])).toEqual([
    ['tasks', 'high'],
    ['task_occurrences', null],
  ])
})

test('the guest and each account keep their own draft', async () => {
  await open('guest').saveDraft({ ...draft, title: 'Гость' })
  await open(accountA).saveDraft({ ...draft, title: 'A' })
  expect(await open(accountB).readDraft()).toBeNull()
  await closeAll()
  expect((await open('guest').readDraft())?.title).toBe('Гость')
  expect((await open(accountA).readDraft())?.title).toBe('A')
})
