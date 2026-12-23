import { randomUUID } from 'node:crypto'
import { describe, expect, test } from 'vitest'

import type { TaskDraft, TaskSpace } from '@steady/task-sync'
import {
  childrenShown,
  pathLabel,
  restoreProblem,
  subtaskProgress,
  withExpanded,
} from '@steady/task-sync/subtask'
import {
  draftChildProblem,
  isEmptyDraft,
  newChildProblem,
  newDraft,
  withTypedChild,
} from '@steady/task-sync/task-draft'
import { foundCount, listSections } from '@steady/task-sync/task-list'
import { noFilter } from '@steady/task-sync/list-filter'
import { childOccurrenceId } from './model/derived-id.ts'
import { accountA, testSpaces } from './tooling/test-spaces.ts'
import { countsOf, detailsOf, itemsOf, outline, ticking, when } from './tooling/watches.ts'

const today = '2026-12-23'
const { open, closeAll } = testSpaces()

const outlineOf = async (...of: Parameters<typeof itemsOf>) => outline(await itemsOf(...of))

/** «Макет» of today with the subtasks «Черновик» and «Ревью». */
async function parentWithTwo(tasks: TaskSpace, project: string | null = null) {
  const parent = await tasks.createTask({ title: 'Макет', day: today, project })
  const draft = await tasks.addChild(parent.taskId, { title: 'Черновик' })
  const review = await tasks.addChild(parent.taskId, { title: 'Ревью' })
  return { parent, draft, review }
}

describe.each(['guest', accountA])('the subtasks of %s', (owner) => {
  test('show under their parent in its project and on its day, after reopening too', async () => {
    let tasks = open(owner, ticking())
    const studio = await tasks.createProject({ name: 'Студия' })
    const { parent, draft } = await parentWithTwo(tasks, studio.id)
    expect(draft).toMatchObject({
      title: 'Черновик',
      project: studio,
      scheduledOn: today,
      parent: { id: parent.id, taskId: parent.taskId, title: 'Макет' },
    })
    // The occurrence of a step is one, whatever device makes it: its id is of the pair.
    expect(draft.id).toBe(childOccurrenceId(draft.taskId, parent.id))
    await tasks.setCompleted(draft.id, true)
    await tasks.setNote(draft.taskId, 'Две версии')

    await closeAll()
    tasks = open(owner, ticking())
    const [item, ...others] = await itemsOf(tasks, today, 'today')
    expect(others).toEqual([])
    expect(item).toMatchObject({ id: parent.id, completed: false, parent: null })
    expect(item!.children).toMatchObject([
      { id: draft.id, title: 'Черновик', completed: true, project: studio, scheduledOn: today },
      { title: 'Ревью', completed: false },
    ])
    expect(item!.progress).toEqual({ done: 1, total: 2 })
    expect(await detailsOf(tasks, draft.id)).toMatchObject({
      note: 'Две версии',
      completed: true,
      project: studio,
      scheduledOn: today,
      parent: { taskId: parent.taskId, title: 'Макет' },
      children: [],
    })
    expect((await detailsOf(tasks, parent.id))!.children.map(({ title }) => title)).toEqual([
      'Черновик',
      'Ревью',
    ])

    // Another project and day of the parent are theirs at once.
    await tasks.setTaskProject(parent.taskId, null)
    await tasks.setSchedule(parent.id, { day: '2026-12-24', plannedTime: 600 })
    expect(await outlineOf(tasks, today, 'today')).toEqual([])
    const [moved] = await itemsOf(tasks, today, 'tomorrow')
    expect(moved!.children[0]).toMatchObject({
      project: null,
      scheduledOn: '2026-12-24',
      plannedTime: 600,
    })
    expect(await detailsOf(tasks, draft.id)).toMatchObject({
      project: null,
      scheduledOn: '2026-12-24',
      plannedTime: 600,
    })
  })

  test('count as nothing of their own in any list', async () => {
    const tasks = open(owner, ticking())
    const studio = await tasks.createProject({ name: 'Студия' })
    await parentWithTwo(tasks, studio.id)
    const { all, today: ofToday } = await countsOf(tasks, today)
    expect([all, ofToday]).toEqual([1, 1])
    const [project] = await when((...on: Parameters<TaskSpace['watchLabels']>) =>
      tasks.watchProjects({}, on[0] as never, on[1]),
    )
    expect(project).toMatchObject({ open: 1 })
    for (const list of ['all', 'today', 'next7', { project: studio.id }] as const)
      expect(await outlineOf(tasks, today, list)).toEqual([
        'Макет',
        'Макет › Черновик',
        'Макет › Ревью',
      ])
    for (const list of ['tomorrow', 'inbox', 'completed', 'deleted'] as const)
      expect(await outlineOf(tasks, today, list)).toEqual([])
    // The list of the installed phone build shows the parent alone.
    const day = await when((...on: Parameters<TaskSpace['watchLabels']>) =>
      tasks.watchDay(today, on[0] as never, on[1]),
    )
    expect(day).toMatchObject([{ title: 'Макет' }])
  })

  test('have no project, day, time, priority or subtasks of their own', async () => {
    const tasks = open(owner, ticking())
    const studio = await tasks.createProject({ name: 'Студия' })
    const { draft } = await parentWithTwo(tasks)
    await expect(tasks.addChild(draft.taskId, { title: 'Внук' })).rejects.toThrow(
      'У подзадачи не бывает своих подзадач.',
    )
    await expect(tasks.setTaskProject(draft.taskId, studio.id)).rejects.toThrow()
    await expect(tasks.setPriority(draft.taskId, 'high')).rejects.toThrow()
    await expect(
      tasks.setSchedule(draft.id, { day: '2026-12-30', plannedTime: null }),
    ).rejects.toThrow()
    await expect(tasks.addChild(randomUUID(), { title: 'Шаг' })).rejects.toThrow('не найдена')
    await expect(tasks.addChild(draft.parent!.taskId, { title: ' ' })).rejects.toThrow()
  })

  test('have their own labels and note', async () => {
    const tasks = open(owner, ticking())
    const design = await tasks.createLabel({ name: 'дизайн' })
    const urgent = await tasks.createLabel({ name: 'важное' })
    const { parent, draft } = await parentWithTwo(tasks)
    await tasks.setTaskLabel(parent.taskId, design.id, true)
    await tasks.setTaskLabel(draft.taskId, urgent.id, true)
    await tasks.setNote(parent.taskId, 'Бриф')
    const [item] = await itemsOf(tasks, today, 'today')
    expect(item!.labels).toEqual([design])
    expect(item!.children.map(({ labels }) => labels)).toEqual([[urgent], []])
    expect(await detailsOf(tasks, draft.id)).toMatchObject({ labels: [urgent], note: null })

    // A filter that keeps the subtask alone brings its parent as context, with that one only.
    const [context] = await itemsOf(tasks, today, 'today', { ...noFilter, labels: [urgent.id] })
    expect(context).toMatchObject({ title: 'Макет', contextOnly: true })
    expect(context!.children.map(({ title }) => title)).toEqual(['Черновик'])
    expect(context!.progress).toEqual({ done: 0, total: 2 })
    expect(foundCount([context!])).toBe(0)
    expect(await outlineOf(tasks, today, { label: urgent.id })).toEqual([
      'Макет',
      'Макет › Черновик',
    ])
    // A parent it keeps shows all of them.
    expect(await outlineOf(tasks, today, 'today', { ...noFilter, labels: [design.id] })).toEqual([
      'Макет',
      'Макет › Черновик',
      'Макет › Ревью',
    ])
  })

  test('are marked apart from their parent, which stays until the last one is done', async () => {
    const tasks = open(owner, ticking())
    const studio = await tasks.createProject({ name: 'Студия' })
    const { parent, draft, review } = await parentWithTwo(tasks, studio.id)
    await tasks.setSchedule(parent.id, { day: '2026-12-20', plannedTime: null })
    await tasks.setCompleted(parent.id, true)
    for (const list of ['all', 'today', { project: studio.id }] as const) {
      const [item, ...others] = await itemsOf(tasks, today, list)
      expect(others).toEqual([])
      expect(item).toMatchObject({ completed: true, keptForChildren: true, contextOnly: false })
      expect(item!.children.map(({ completed }) => completed)).toEqual([false, false])
      // It is context, not an open task.
      expect(foundCount([item!])).toBe(0)
      expect(listSections(list, [item!])[0]!.open).toBe(0)
    }
    expect(listSections('today', await itemsOf(tasks, today, 'today'))[0]!.key).toBe('overdue')
    expect(await countsOf(tasks, today)).toMatchObject({ all: 0, today: 0 })
    expect(await outlineOf(tasks, today, 'completed')).toEqual([])

    await tasks.setCompleted(draft.id, true)
    expect(await outlineOf(tasks, today, 'all')).toHaveLength(3)
    await tasks.setCompleted(review.id, true)
    expect(await outlineOf(tasks, today, 'all')).toEqual([])
    expect(await outlineOf(tasks, today, 'completed')).toEqual([
      'Макет',
      'Макет › Черновик',
      'Макет › Ревью',
    ])
    // All of them done do not mark the parent.
    await tasks.setCompleted(parent.id, false)
    expect((await itemsOf(tasks, today, 'all'))[0]).toMatchObject({
      completed: false,
      progress: { done: 2, total: 2 },
    })
  })

  test('that a filter keeps decide where their done parent is', async () => {
    const tasks = open(owner, ticking())
    const urgent = await tasks.createLabel({ name: 'важное' })
    const { parent, draft } = await parentWithTwo(tasks)
    await tasks.setTaskLabel(draft.taskId, urgent.id, true)
    await tasks.setCompleted(draft.id, true)
    const labelled = { label: urgent.id }
    const completed = { ...noFilter, period: 'completed' } as const
    // While the parent is open its done subtask is where the parent is, not in «Выполненные».
    expect(await outlineOf(tasks, today, labelled)).toEqual(['Макет', 'Макет › Черновик'])
    expect(await outlineOf(tasks, today, labelled, completed)).toEqual([])
    // Once it is done, only the subtask the filter keeps counts, not the open one it leaves out.
    await tasks.setCompleted(parent.id, true)
    expect(await outlineOf(tasks, today, labelled)).toEqual([])
    const [done] = await itemsOf(tasks, today, labelled, completed)
    expect(done).toMatchObject({ contextOnly: true, progress: { done: 1, total: 2 } })
    expect(outline([done!])).toEqual(['Макет', 'Макет › Черновик'])
    // Without the filter it is still in its list for the open one.
    expect(await outlineOf(tasks, today, 'all')).toHaveLength(3)
  })

  test('go to «Удалённые» with their parent and come back with it, but for the ones deleted before', async () => {
    const tasks = open(owner, ticking())
    const { parent, draft, review } = await parentWithTwo(tasks)
    await tasks.deleteTask(draft.taskId)
    expect(await outlineOf(tasks, today, 'all')).toEqual(['Макет', 'Макет › Ревью'])
    const [own] = await itemsOf(tasks, today, 'deleted')
    expect(own).toMatchObject({ id: draft.id, parent: { title: 'Макет', deletedAt: null } })
    expect(pathLabel(own!)).toBe('Макет › Черновик')

    await tasks.deleteTask(parent.taskId)
    expect(await outlineOf(tasks, today, 'all')).toEqual([])
    expect((await outlineOf(tasks, today, 'deleted')).sort()).toEqual([
      'Макет',
      'Макет › Ревью',
      'Макет › Черновик',
    ])
    // The one that went with it can only be read.
    const gone = await detailsOf(tasks, review.id)
    expect(gone!.deletedAt).not.toBeNull()
    await expect(tasks.renameTask(review.taskId, 'Иначе')).rejects.toThrow('Задача удалена')
    await expect(tasks.setCompleted(review.id, true)).rejects.toThrow('Задача удалена')
    await expect(tasks.addChild(parent.taskId, { title: 'Шаг' })).rejects.toThrow('Задача удалена')
    // Neither comes back without the parent.
    for (const { taskId } of [review, draft])
      await expect(tasks.restoreTask(taskId)).rejects.toThrow(
        'Сначала восстановите задачу «Макет».',
      )
    expect(restoreProblem(gone!)).toBe('Сначала восстановите задачу «Макет».')
    expect(restoreProblem({ parent: null })).toBeNull()

    await tasks.restoreTask(parent.taskId)
    expect(await outlineOf(tasks, today, 'all')).toEqual(['Макет', 'Макет › Ревью'])
    expect(await outlineOf(tasks, today, 'deleted')).toEqual(['Макет › Черновик'])
    await tasks.restoreTask(draft.taskId)
    expect(await outlineOf(tasks, today, 'all')).toEqual([
      'Макет',
      'Макет › Черновик',
      'Макет › Ревью',
    ])
    expect(await outlineOf(tasks, today, 'deleted')).toEqual([])
  })

  test('can only be read in an archived project', async () => {
    const tasks = open(owner, ticking())
    const studio = await tasks.createProject({ name: 'Студия' })
    const { parent, draft } = await parentWithTwo(tasks, studio.id)
    await tasks.archiveProject(studio.id)
    expect(await outlineOf(tasks, today, 'all')).toEqual([])
    expect(await outlineOf(tasks, today, { project: studio.id })).toHaveLength(3)
    await expect(tasks.setNote(draft.taskId, 'Иначе')).rejects.toThrow('Проект в архиве')
    await expect(tasks.addChild(parent.taskId, { title: 'Шаг' })).rejects.toThrow('в архиве')
  })

  test('leave nothing when the creation of their parent is undone', async () => {
    const tasks = open(owner, ticking())
    const label = await tasks.createLabel({ name: 'важное' })
    const { parent, draft } = await parentWithTwo(tasks)
    await tasks.setTaskLabel(draft.taskId, label.id, true)
    await tasks.deleteTask(draft.taskId)
    await tasks.undoCreation(parent.taskId)
    for (const list of ['all', 'deleted', 'completed'] as const)
      expect(await outlineOf(tasks, today, list)).toEqual([])
    expect(await detailsOf(tasks, draft.id)).toBeNull()
  })

  test('a storage with only a deleted parent is empty', async () => {
    const tasks = open(owner, ticking())
    const { parent } = await parentWithTwo(tasks)
    const empty = () =>
      when((...on: Parameters<TaskSpace['watchLabels']>) => tasks.watchEmpty(on[0] as never, on[1]))
    expect(await empty()).toBe(false)
    await tasks.deleteTask(parent.taskId)
    expect(await empty()).toBe(true)
  })

  test('of the draft are created with their parent, labels, notes and the title still typed', async () => {
    let tasks = open(owner, ticking())
    const label = await tasks.createLabel({ name: 'важное' })
    const gone = await tasks.createLabel({ name: 'лишнее' })
    const step = (title: string, more: Partial<TaskDraft['children'][number]> = {}) => ({
      id: randomUUID(),
      title,
      note: null,
      labels: [],
      ...more,
    })
    const draft: TaskDraft = {
      ...newDraft('today', today),
      title: 'Макет',
      children: [
        step('Черновик', { note: 'Две **версии**', labels: [label.id, gone.id] }),
        step('  Ревью '),
      ],
      newChild: 'Отправить',
    }
    await tasks.saveDraft(draft)
    await tasks.deleteLabel(gone.id)
    await closeAll()
    tasks = open(owner, ticking())
    expect(await tasks.readDraft()).toEqual(draft)
    const created = await tasks.createTaskFromDraft()
    expect(await tasks.readDraft()).toBeNull()
    expect(created.children!.map(({ title }) => title)).toEqual(['Черновик', 'Ревью', 'Отправить'])
    const [item] = await itemsOf(tasks, today, 'today')
    expect(item!.children).toMatchObject([
      { title: 'Черновик', labels: [label], scheduledOn: today },
      { title: 'Ревью', labels: [] },
      { title: 'Отправить' },
    ])
    expect((await detailsOf(tasks, item!.children[0]!.id))!.note).toBe('Две **версии**')

    // One wrong title creates nothing and keeps the draft.
    await tasks.saveDraft({ ...draft, children: [step('я'.repeat(501))] })
    await expect(tasks.createTaskFromDraft()).rejects.toThrow()
    expect(await itemsOf(tasks, today, 'today')).toHaveLength(1)
    expect((await tasks.readDraft())!.children).toHaveLength(1)
  })
})

test('the form keeps what is typed for a subtask', () => {
  const draft = newDraft('today', today)
  expect(isEmptyDraft({ ...draft, newChild: 'Шаг' })).toBe(false)
  expect(isEmptyDraft({ ...draft, newChild: '  ' })).toBe(true)
  const added = withTypedChild({ ...draft, newChild: ' Шаг ' }, 'child')
  expect(added).toMatchObject({
    newChild: '',
    children: [{ id: 'child', title: 'Шаг', note: null, labels: [] }],
  })
  expect(isEmptyDraft(added)).toBe(false)
  // Nothing typed adds nothing, and a title that cannot be kept stays in its field.
  expect(withTypedChild(draft, 'child')).toBe(draft)
  const long = { ...draft, newChild: 'я'.repeat(501) }
  expect(withTypedChild(long, 'child')).toBe(long)
})

test('the form tells what to correct in a subtask before the task is created', () => {
  const long = 'я'.repeat(501)
  expect(draftChildProblem({ title: 'Шаг', note: null })).toBeNull()
  expect(draftChildProblem({ title: ' ', note: null })).toContain('название')
  expect(draftChildProblem({ title: long, note: null })).toContain('500')
  expect(draftChildProblem({ title: 'Шаг', note: 'я'.repeat(50_001) })).not.toBeNull()
  // Nothing typed for the next one is no problem.
  expect(newChildProblem('  ')).toBeNull()
  expect(newChildProblem(long)).toContain('500')
})

test('the outline of a row: how many are done, and when they show', () => {
  expect(subtaskProgress(null)).toBeNull()
  expect(subtaskProgress({ done: 1, total: 3 })).toEqual({
    short: '1/3',
    label: 'Подзадачи: выполнено 1 из 3',
  })
  const item = {
    taskId: 'parent',
    contextOnly: false,
    completed: false,
    deletedAt: null,
    children: [{ completed: false }],
  }
  expect(childrenShown(item, [])).toEqual({ open: false, fixed: false })
  expect(childrenShown(item, ['parent'])).toEqual({ open: true, fixed: false })
  // A parent that shows only for its subtasks always shows them.
  expect(childrenShown({ ...item, contextOnly: true }, [])).toEqual({ open: true, fixed: true })
  expect(childrenShown({ ...item, completed: true }, [])).toEqual({ open: true, fixed: true })
  const done = { ...item, completed: true, children: [{ completed: true }] }
  expect(childrenShown(done, [])).toEqual({ open: false, fixed: false })
  // «Удалённые» has no arrows, and neither has a task without subtasks.
  expect(childrenShown({ ...item, deletedAt: 'x' }, ['parent'])).toBeNull()
  expect(childrenShown({ ...item, children: [] }, ['parent'])).toBeNull()
})

test('the arrow opens and closes the subtasks of its task alone', () => {
  const opened = withExpanded(['a'], 'b', true)
  expect(opened).toEqual(['a', 'b'])
  expect(withExpanded(opened, 'b', true)).toBe(opened)
  expect(withExpanded(opened, 'a', false)).toEqual(['b'])
})
