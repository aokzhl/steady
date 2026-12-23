import { randomUUID } from 'node:crypto'
import { describe, expect, test } from 'vitest'

import type {
  LabelListItem,
  ListContext,
  ListFilter,
  TaskDetails,
  TaskLabel,
  TaskListItem,
  TaskOccurrence,
  TaskSpace,
} from '@steady/task-sync'
import {
  labelChoices,
  labelDeliveryNote,
  labelNameProblem,
  rowLabels,
  withTaskLabel,
} from '@steady/task-sync/label'
import { isEmptyDraft, newDraft } from '@steady/task-sync/task-draft'
import { quickAddContext, quickAddLabels } from '@steady/task-sync/task-list'
import { accountA, testSpaces } from './tooling/test-spaces.ts'

const today = '2026-12-23'
const { open, closeAll } = testSpaces()

/** The first value of a watch. */
function first<T>(
  watch: (listener: (value: T) => void, onError: (error: Error) => void) => () => void,
) {
  return new Promise<T>((resolve, reject) => {
    const stop = watch((value) => {
      stop()
      resolve(value)
    }, reject)
  })
}
const labelsOf = (tasks: TaskSpace) => first<LabelListItem[]>((...on) => tasks.watchLabels(...on))
const names = (labels: readonly TaskLabel[]) => labels.map(({ name }) => name)
const itemsOf = (tasks: TaskSpace, list: ListContext, filter?: ListFilter) =>
  first<TaskListItem[]>((listener, onError) =>
    tasks.watchList(list, today, listener, onError, filter),
  )
const titles = async (...of: Parameters<typeof itemsOf>) =>
  (await itemsOf(...of)).map(({ title }) => title)
const detailsOf = (tasks: TaskSpace, task: TaskOccurrence) =>
  first<TaskDetails | null>((...on) => tasks.watchTask(task.id, ...on)).then((found) => found!)

describe.each(['guest', accountA])('the labels of %s', (owner) => {
  test('are given to tasks of any project and stay after reopening the file', async () => {
    const tasks = open(owner)
    const studio = await tasks.createProject({ name: 'Студия' })
    const design = await tasks.createLabel({ name: '  дизайн \n ' })
    const urgent = await tasks.createLabel({ name: 'важное' })
    expect(design).toMatchObject({ name: 'дизайн', color: null })
    const mock = await tasks.createTask({
      title: 'Макет',
      day: today,
      project: studio.id,
      labels: [urgent.id, design.id],
    })
    // In the order the labels were created in, whatever order they were given in.
    expect(mock.labels).toEqual([design, urgent])
    const call = await tasks.createTask({ title: 'Звонок', day: null })
    await tasks.setTaskLabel(call.taskId, design.id, true)

    await closeAll()
    const reopened = open(owner)
    expect(names(await labelsOf(reopened))).toEqual(['дизайн', 'важное'])
    expect(await titles(reopened, { label: design.id })).toEqual(['Макет', 'Звонок'])
    expect(await titles(reopened, { label: urgent.id })).toEqual(['Макет'])
    expect((await detailsOf(reopened, mock)).labels).toEqual([design, urgent])
    const [item] = await itemsOf(reopened, 'inbox')
    expect(item).toMatchObject({ title: 'Звонок', labels: [design], contextOnly: false })

    await reopened.setTaskLabel(mock.taskId, design.id, false)
    expect(await titles(reopened, { label: design.id })).toEqual(['Звонок'])
    await reopened.setTaskLabel(mock.taskId, urgent.id, false)
    expect((await detailsOf(reopened, mock)).labels).toEqual([])
    // Two choices from the same state are both kept, and a repeated one changes nothing.
    await Promise.all([
      reopened.setTaskLabel(mock.taskId, design.id, true),
      reopened.setTaskLabel(mock.taskId, urgent.id, true),
      reopened.setTaskLabel(mock.taskId, urgent.id, true),
    ])
    expect((await detailsOf(reopened, mock)).labels).toEqual([design, urgent])
  })

  test('have one name whatever its case', async () => {
    const tasks = open(owner)
    const design = await tasks.createLabel({ name: 'Дизайн' })
    expect(await tasks.createLabel({ name: ' дИЗАЙН ' })).toEqual(design)
    // Neither do inner spaces nor the way «й» is composed tell two names apart; «ё» does.
    const walk = await tasks.createLabel({ name: 'мой дом' })
    expect(await tasks.createLabel({ name: 'МОЙ   дом'.normalize('NFD') })).toEqual(walk)
    const tree = await tasks.createLabel({ name: 'ёлка' })
    expect((await tasks.createLabel({ name: 'елка' })).id).not.toBe(tree.id)
    const urgent = await tasks.createLabel({ name: 'важное' })
    await expect(tasks.renameLabel(urgent.id, 'ДИЗАЙН')).rejects.toThrow('Метка «Дизайн» уже есть.')
    // Its own name in another case is another name.
    await tasks.renameLabel(design.id, 'дизайн')
    expect(names(await labelsOf(tasks))).toEqual(['дизайн', 'мой дом', 'ёлка', 'елка', 'важное'])
    for (const name of ['', ' ', 'я'.repeat(101), 'диз\0айн']) {
      await expect(tasks.createLabel({ name })).rejects.toThrow(labelNameProblem(name, [])!)
      await expect(tasks.renameLabel(design.id, name)).rejects.toThrow()
    }
    await tasks.createLabel({ name: 'я'.repeat(100) })
  })

  test('read everywhere as they are renamed', async () => {
    const tasks = open(owner)
    const design = await tasks.createLabel({ name: 'дизайн' })
    const task = await tasks.createTask({ title: 'Макет', day: today, labels: [design.id] })
    await tasks.renameLabel(design.id, 'макеты')
    expect(names(await labelsOf(tasks))).toEqual(['макеты'])
    expect(names((await itemsOf(tasks, 'today'))[0]!.labels)).toEqual(['макеты'])
    expect(names((await detailsOf(tasks, task)).labels)).toEqual(['макеты'])
  })

  test('are deleted from every task, and the undo gives them back to the same ones', async () => {
    const tasks = open(owner)
    const design = await tasks.createLabel({ name: 'дизайн' })
    const urgent = await tasks.createLabel({ name: 'важное' })
    const create = (title: string, labels: string[]) =>
      tasks.createTask({ title, day: today, labels })
    const open_ = await create('Открытая', [design.id, urgent.id])
    const done = await create('Выполненная', [design.id])
    const removed = await create('Удалённая', [design.id])
    const undone = await create('Отменённая', [design.id])
    const other = await create('Другая', [urgent.id])
    await tasks.setNote(open_.taskId, 'Заметка')
    await tasks.setCompleted(done.id, true)
    await tasks.deleteTask(removed.taskId)

    const deleted = await tasks.deleteLabel(design.id)
    expect([...deleted.tasks].sort()).toEqual(
      [open_, done, removed, undone].map(({ taskId }) => taskId).sort(),
    )
    expect(names(await labelsOf(tasks))).toEqual(['важное'])
    expect(await titles(tasks, { label: design.id })).toEqual([])
    expect(await detailsOf(tasks, open_)).toMatchObject({ labels: [urgent], note: 'Заметка' })
    expect(await titles(tasks, 'completed')).toEqual(['Выполненная'])
    await expect(tasks.deleteLabel(design.id)).rejects.toThrow('Метка удалена')
    await expect(tasks.renameLabel(design.id, 'другая')).rejects.toThrow('Метка удалена')
    // A deleted label is left out, as when another device deleted it a moment ago.
    await tasks.setTaskLabel(other.taskId, design.id, true)
    expect((await detailsOf(tasks, other)).labels).toEqual([urgent])

    // The tasks go on meanwhile: one is deleted, one changed, one is gone for good.
    await tasks.deleteTask(open_.taskId)
    await tasks.renameTask(done.taskId, 'Выполненная вчера')
    await tasks.undoCreation(undone.taskId)
    await tasks.undoDeleteLabel(deleted)
    await tasks.undoDeleteLabel(deleted)
    expect(names(await labelsOf(tasks))).toEqual(['дизайн', 'важное'])
    expect((await detailsOf(tasks, open_)).labels).toEqual([design, urgent])
    expect((await detailsOf(tasks, done)).labels).toEqual([design])
    expect((await detailsOf(tasks, removed)).labels).toEqual([design])
    expect((await detailsOf(tasks, other)).labels).toEqual([urgent])
    await tasks.restoreTask(removed.taskId)
    expect(await titles(tasks, { label: design.id })).toEqual(['Удалённая'])
  })

  test('narrow a list as they are asked to, and one deleted meanwhile narrows nothing', async () => {
    const tasks = open(owner)
    const design = await tasks.createLabel({ name: 'дизайн' })
    const urgent = await tasks.createLabel({ name: 'важное' })
    await tasks.createTask({ title: 'Обе', day: today, labels: [design.id, urgent.id] })
    await tasks.createTask({ title: 'Одна', day: null, labels: [design.id] })
    await tasks.createTask({ title: 'Ни одной', day: today })
    const filter = (change: Partial<ListFilter> = {}): ListFilter => ({
      period: 'all',
      labels: [design.id, urgent.id],
      match: 'any',
      ...change,
    })
    expect(await titles(tasks, 'all', filter())).toEqual(['Обе', 'Одна'])
    expect(await titles(tasks, 'all', filter({ match: 'all' }))).toEqual(['Обе'])
    expect(await titles(tasks, { label: design.id }, filter({ period: 'undated' }))).toEqual([
      'Одна',
    ])
    expect(await titles(tasks, 'all', filter({ labels: [randomUUID()] }))).toHaveLength(3)
    // An open list follows a label given to a task.
    const seen: string[][] = []
    const stop = tasks.watchList(
      'all',
      today,
      (items) => void seen.push(items.map(({ title }) => title)),
      undefined,
      filter({ labels: [urgent.id] }),
    )
    await expect.poll(() => seen.at(-1)).toEqual(['Обе'])
    const [one] = (await itemsOf(tasks, 'all')).filter(({ title }) => title === 'Одна')
    await tasks.setTaskLabel(one!.taskId, urgent.id, true)
    await expect.poll(() => seen.at(-1)).toEqual(['Обе', 'Одна'])
    stop()
  })

  test('of a task of an archived project or a deleted one can only be read', async () => {
    const tasks = open(owner)
    const design = await tasks.createLabel({ name: 'дизайн' })
    const project = await tasks.createProject({ name: 'Студия' })
    const task = await tasks.createTask({ title: 'Макет', day: today, project: project.id })
    await tasks.archiveProject(project.id)
    await expect(tasks.setTaskLabel(task.taskId, design.id, true)).rejects.toThrow(
      'Проект в архиве',
    )
    await tasks.restoreProject(project.id)
    await tasks.deleteTask(task.taskId)
    await expect(tasks.setTaskLabel(task.taskId, design.id, true)).rejects.toThrow('Задача удалена')
    await expect(tasks.setTaskLabel(randomUUID(), design.id, true)).rejects.toThrow('не найдена')
  })

  test('wait in the draft of a new task, which gets the ones still there', async () => {
    const tasks = open(owner)
    const design = await tasks.createLabel({ name: 'дизайн' })
    const urgent = await tasks.createLabel({ name: 'важное' })
    const draft = { ...newDraft({ label: design.id }, today), title: 'Макет' }
    expect(draft.labels).toEqual([design.id])
    await tasks.saveDraft({ ...draft, labels: [design.id, urgent.id] })
    await closeAll()
    const reopened = open(owner)
    expect((await reopened.readDraft())?.labels).toEqual([design.id, urgent.id])
    await reopened.deleteLabel(urgent.id)
    expect((await reopened.createTaskFromDraft()).labels).toEqual([design])
    expect(await titles(reopened, { label: design.id })).toEqual(['Макет'])
  })
})

test('the list of a label gives it to a new task, and alone it is no input', () => {
  expect(quickAddLabels({ label: 'a' })).toEqual(['a'])
  expect(quickAddLabels({ project: 'a' })).toEqual([])
  expect(quickAddLabels('today')).toEqual([])
  expect(quickAddContext({ label: 'a' }, today)).toBe('Входящие · Без даты')
  expect(isEmptyDraft(newDraft({ label: 'a' }, today))).toBe(true)
})

const label = (name: string): TaskLabel => ({ id: name, name, color: null, createdAt: null })

test('a row shows two labels and the number of the others, and names every one', () => {
  const [a, b, c, d] = ['дизайн', 'важное', 'чтение', 'дом'].map(label) as TaskLabel[]
  expect(rowLabels([])).toEqual({ shown: [], more: 0, label: null })
  expect(rowLabels([a!])).toEqual({ shown: [a], more: 0, label: 'Метка: дизайн' })
  expect(rowLabels([a!, b!])).toEqual({ shown: [a, b], more: 0, label: 'Метки: дизайн, важное' })
  expect(rowLabels([a!, b!, c!, d!])).toEqual({
    shown: [a, b],
    more: 2,
    label: 'Метки: дизайн, важное, чтение, дом',
  })
})

test('a picker offers the names with the typed text, and a new label under a new name', () => {
  const labels = ['дизайн', 'Важное', 'неважное'].map(label)
  const offered = (typed: string) => {
    const { matches, create } = labelChoices(labels, typed)
    return [names(matches), create]
  }
  expect(offered('')).toEqual([['дизайн', 'Важное', 'неважное'], null])
  expect(offered(' ВАЖН ')).toEqual([['Важное', 'неважное'], 'ВАЖН'])
  expect(offered('важное')).toEqual([['Важное', 'неважное'], null])
  expect(offered('работа')).toEqual([[], 'работа'])
  expect(offered('я'.repeat(101))).toEqual([[], null])
})

test('a change of a label Focus did not accept is told, a waiting one is not', () => {
  expect(labelDeliveryNote({ state: 'pending' })).toBeNull()
  expect(labelDeliveryNote({ state: 'conflict', group: 'name' })).toBe(
    'Конфликт: на сервере другое название',
  )
  expect(labelDeliveryNote({ state: 'rejected', reason: 'refused' })).toBe(
    'Не отправлено: сервер отклонил изменение',
  )
})

test('a label joins the ones of a task in its place, once, and leaves them', () => {
  const [a, b, c] = ['a', 'b', 'c'].map((name) => ({ ...label(name), createdAt: name })) as [
    TaskLabel,
    TaskLabel,
    TaskLabel,
  ]
  expect(withTaskLabel([a, c], b, true)).toEqual([a, b, c])
  expect(withTaskLabel([a, b], b, true)).toEqual([a, b])
  expect(withTaskLabel([a, b], a, false)).toEqual([b])
})
