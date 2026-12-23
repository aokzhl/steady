import { describe, expect, test } from 'vitest'

import type { ActiveSession } from '@steady/task-sync'
import type {
  ListContext,
  ProjectListItem,
  TaskDetails,
  TaskListCounts,
  TaskListItem,
  TaskOccurrence,
  TaskProject,
  TaskSpace,
} from '@steady/task-sync'
import {
  chosenProjectProblem,
  projectColorName,
  projectColors,
  projectColorToken,
  projectLabel,
  projectNameProblem,
} from '@steady/task-sync/project'
import {
  hasQuickAdd,
  listAfterAdding,
  listKey,
  listSections,
  quickAddContext,
  rowProject,
} from '@steady/task-sync/task-list'
import { isEmptyDraft, newDraft } from '@steady/task-sync/task-draft'
import { readProjectColor } from './model/project-values.ts'
import { accountA, testSpaces } from './tooling/test-spaces.ts'
import { when } from './tooling/watches.ts'

const today = '2026-12-23'
const { open, closeAll } = testSpaces()

/** The first value of a watch that satisfies `expected`. */
function first<T>(
  watch: (listener: (value: T) => void, onError: (error: Error) => void) => () => void,
  expected: (value: T) => boolean = () => true,
) {
  return new Promise<T>((resolve, reject) => {
    const stop = watch((value) => {
      if (!expected(value)) return
      stop()
      resolve(value)
    }, reject)
  })
}
const projectsOf = (tasks: TaskSpace, filter: { archived?: boolean } = {}) =>
  first<ProjectListItem[]>((...on) => tasks.watchProjects(filter, ...on))
const numbers = async (tasks: TaskSpace, filter?: { archived?: boolean }) =>
  (await projectsOf(tasks, filter)).map(({ name, open }) => [name, open])
const itemsOf = (tasks: TaskSpace, list: ListContext) =>
  first<TaskListItem[]>((...on) => tasks.watchList(list, today, ...on))
const titles = async (tasks: TaskSpace, list: ListContext) =>
  (await itemsOf(tasks, list)).map(({ title }) => title)
const countsOf = (tasks: TaskSpace) =>
  first<TaskListCounts>((...on) => tasks.watchCounts(today, ...on))
const detailsOf = (tasks: TaskSpace, task: TaskOccurrence) =>
  first<TaskDetails | null>((...on) => tasks.watchTask(task.id, ...on)).then((found) => found!)

describe.each(['guest', accountA])('the projects of %s', (owner) => {
  test('are created by a name and keep their tasks after reopening the file', async () => {
    const tasks = open(owner)
    const studio = await tasks.createProject({ name: '  Студия \n дизайна ' })
    expect(studio).toMatchObject({ name: 'Студия дизайна', color: null, archived: false })
    // Two projects may have the same name; the order is the one they were created in.
    await tasks.createProject({ name: 'Личное', color: 'personal' })
    await tasks.createProject({ name: 'Личное' })
    const task = await tasks.createTask({ title: 'Макет', day: today, project: studio.id })
    expect(task.project).toEqual(studio)
    await tasks.createTask({ title: 'Без проекта', day: null })

    await closeAll()
    const reopened = open(owner)
    expect(await numbers(reopened)).toEqual([
      ['Студия дизайна', 1],
      ['Личное', 0],
      ['Личное', 0],
    ])
    expect(await titles(reopened, { project: studio.id })).toEqual(['Макет'])
    expect(await titles(reopened, 'inbox')).toEqual(['Без проекта'])
    expect((await detailsOf(reopened, task)).project).toEqual(studio)
  })

  test('take a task from another project and give it back to «Входящие»', async () => {
    const tasks = open(owner)
    const studio = await tasks.createProject({ name: 'Студия' })
    const home = await tasks.createProject({ name: 'Личное' })
    const task = await tasks.createTask({ title: 'Макет', day: today })
    await tasks.setTaskProject(task.taskId, studio.id)
    await tasks.setTaskProject(task.taskId, home.id)
    expect(await numbers(tasks)).toEqual([
      ['Студия', 0],
      ['Личное', 1],
    ])
    expect(await titles(tasks, 'inbox')).toEqual([])
    expect(await countsOf(tasks)).toMatchObject({ all: 1, today: 1, inbox: 0 })
    // The number is of the open tasks alone, and the list shows only them.
    await tasks.setCompleted(task.id, true)
    expect(await numbers(tasks)).toEqual([
      ['Студия', 0],
      ['Личное', 0],
    ])
    expect(await titles(tasks, { project: home.id })).toEqual([])
    await tasks.setCompleted(task.id, false)
    await tasks.setTaskProject(task.taskId, null)
    expect(await titles(tasks, 'inbox')).toEqual(['Макет'])
    expect((await detailsOf(tasks, task)).project).toBeNull()
    await expect(tasks.setTaskProject(task.taskId, crypto.randomUUID())).rejects.toThrow(
      'Проект не найден',
    )
  })

  test('refuse an empty, long or NUL name and an unknown colour', async () => {
    const tasks = open(owner)
    const project = await tasks.createProject({ name: 'Студия' })
    for (const name of ['', ' \n ', 'я'.repeat(201), 'Сту\0дия']) {
      await expect(tasks.createProject({ name })).rejects.toThrow(projectNameProblem(name)!)
      await expect(tasks.renameProject(project.id, name)).rejects.toThrow(projectNameProblem(name)!)
    }
    await expect(tasks.setProjectColor(project.id, '#ff0000' as 'rose')).rejects.toThrow()
    expect(await projectsOf(tasks)).toMatchObject([{ name: 'Студия', color: null }])
    await tasks.renameProject(project.id, '😀'.repeat(200))
    expect((await projectsOf(tasks))[0]!.name).toBe('😀'.repeat(200))
  })

  test('are renamed and coloured everywhere at once, the same project with the same tasks', async () => {
    const tasks = open(owner)
    const project = await tasks.createProject({ name: 'Студия' })
    const task = await tasks.createTask({ title: 'Макет', day: today, project: project.id })
    await tasks.renameProject(project.id, 'Студия дизайна')
    await tasks.setProjectColor(project.id, 'violet')
    await closeAll()
    const reopened = open(owner)
    const changed: TaskProject = { ...project, name: 'Студия дизайна', color: 'violet' }
    expect(await projectsOf(reopened)).toMatchObject([changed])
    expect(await itemsOf(reopened, 'all')).toMatchObject([
      { id: task.id, taskId: task.taskId, project: changed },
    ])
    expect((await detailsOf(reopened, task)).project).toEqual(changed)
    await reopened.setProjectColor(project.id, null)
    expect((await projectsOf(reopened))[0]!.color).toBeNull()
  })

  test('go to the archive with their tasks, which show only where the history is', async () => {
    const tasks = open(owner)
    const project = await tasks.createProject({ name: 'Обучение' })
    const create = (title: string, day: string | null) =>
      tasks.createTask({ title, day, project: project.id })
    const open1 = await create('Лекция', today)
    await create('Глава', '2026-12-24')
    await create('Просрочено', '2026-12-20')
    const done = await create('Прочитано', today)
    await tasks.setCompleted(done.id, true)
    const deleted = await create('Лишнее', null)
    await tasks.deleteTask(deleted.taskId)
    await tasks.archiveProject(project.id)

    await closeAll()
    const reopened = open(owner)
    for (const list of ['all', 'today', 'tomorrow', 'next7', 'inbox'] as const)
      expect(await titles(reopened, list)).toEqual([])
    expect(await countsOf(reopened)).toEqual({ all: 0, today: 0, tomorrow: 0, next7: 0, inbox: 0 })
    expect(await first<TaskOccurrence[]>((...on) => reopened.watchDay(today, ...on))).toEqual([])
    expect(await titles(reopened, { project: project.id })).toEqual([
      'Просрочено',
      'Лекция',
      'Глава',
    ])
    expect(await titles(reopened, 'completed')).toEqual(['Прочитано'])
    expect(await titles(reopened, 'deleted')).toEqual(['Лишнее'])
    expect((await detailsOf(reopened, done)).completedAt).not.toBeNull()
    expect(await numbers(reopened, { archived: false })).toEqual([])
    expect(await numbers(reopened, { archived: true })).toEqual([['Обучение', 3]])

    // The tasks can only be read, and the project takes no others.
    const readOnly = 'Проект в архиве'
    const other = await reopened.createTask({ title: 'Другая', day: null })
    await Promise.all(
      [
        reopened.renameTask(open1.taskId, 'Иначе'),
        reopened.setPriority(open1.taskId, 'high'),
        reopened.setNote(open1.taskId, 'Заметка'),
        reopened.setSchedule(open1.id, { day: null, plannedTime: null }),
        reopened.setTaskProject(open1.taskId, null),
        reopened.setCompleted(done.id, false),
        reopened.deleteTask(open1.taskId),
        reopened.setTaskProject(other.taskId, project.id),
        reopened.createTask({ title: 'Новая', day: null, project: project.id }),
      ].map((change) => expect(change).rejects.toThrow(readOnly)),
    )
    // A deleted one comes back into it.
    await reopened.restoreTask(deleted.taskId)
    expect(await titles(reopened, { project: project.id })).toContain('Лишнее')

    await reopened.restoreProject(project.id)
    expect(await titles(reopened, 'today')).toEqual(['Просрочено', 'Лекция', 'Прочитано'])
    expect(await numbers(reopened, { archived: false })).toEqual([['Обучение', 4]])
    await reopened.setCompleted(open1.id, true)
  })

  test.each(['task', 'subtask'] as const)(
    'stay out of the archive while the session is of a %s of it, also on a pause',
    async (of) => {
      const tasks = open(owner)
      const project = await tasks.createProject({ name: 'Студия' })
      const other = await tasks.createProject({ name: 'Личное' })
      const task = await tasks.createTask({ title: 'Макет', day: today, project: project.id })
      const child = await tasks.addChild(task.taskId, { title: 'Черновик' })
      await tasks.startSession({
        tool: 'stopwatch',
        occurrence: of === 'task' ? task.id : child.id,
      })
      await tasks.suspendSession()
      expect(await when<ActiveSession | null>((...on) => tasks.watchSession(...on))).toMatchObject({
        project: project.id,
      })
      await expect(tasks.archiveProject(project.id)).rejects.toThrow(
        'В проекте идёт сессия. Сначала закончите её.',
      )
      await tasks.archiveProject(other.id)
      const session = await when<ActiveSession | null>((...on) => tasks.watchSession(...on))
      await tasks.stopSession(session!.id)
      await tasks.archiveProject(project.id)
      expect(await projectsOf(tasks)).toMatchObject([{ archived: true }, { archived: true }])
    },
  )

  test('are chosen in the draft, which keeps its text when the project was archived since', async () => {
    const tasks = open(owner)
    const project = await tasks.createProject({ name: 'Студия' })
    const draft = { ...newDraft({ project: project.id }, today), title: 'Макет' }
    expect(draft.project).toBe(project.id)
    await tasks.saveDraft(draft)
    await tasks.archiveProject(project.id)
    await closeAll()
    const reopened = open(owner)
    expect(await reopened.readDraft()).toEqual(draft)
    await expect(reopened.createTaskFromDraft()).rejects.toThrow('Проект в архиве')
    expect(await reopened.readDraft()).toEqual(draft)
    await reopened.restoreProject(project.id)
    expect(await reopened.createTaskFromDraft()).toMatchObject({ project: { id: project.id } })
  })

  test('are a place the user returns to, and a shared list leaves them', async () => {
    const tasks = open(owner)
    const project = await tasks.createProject({ name: 'Студия' })
    await tasks.saveViewState({ list: 'next7' })
    await tasks.saveViewState({ list: { project: project.id } })
    await closeAll()
    const reopened = open(owner)
    expect((await reopened.readViewState()).list).toEqual({ project: project.id })
    await reopened.saveViewState({ sidebarHidden: true })
    expect((await reopened.readViewState()).list).toEqual({ project: project.id })
    await reopened.saveViewState({ list: 'inbox' })
    expect((await reopened.readViewState()).list).toBe('inbox')
    await expect(reopened.saveViewState({ list: {} as 'inbox' })).rejects.toThrow()
  })
})

const delivery = { state: 'local' } as const
const project = (name: string, createdAt: string, archived = false): TaskProject => ({
  id: name,
  name,
  color: null,
  archived,
  createdAt,
})
const item = (title: string, of: TaskProject | null, overdue = false): TaskListItem => ({
  id: title,
  taskId: title,
  title,
  priority: null,
  project: of,
  completed: false,
  delivery: { state: 'local' },
  scheduledOn: overdue ? '2026-12-20' : today,
  plannedTime: null,
  skipped: false,
  series: null,
  ended: null,
  completedAt: null,
  deletedAt: null,
  labels: [],
  contextOnly: false,
  keptForChildren: false,
  parent: null,
  children: [],
  progress: null,
  group: overdue ? { kind: 'overdue' } : { kind: 'project', project: of?.id ?? null },
})

test('lists group by project in the order of creation, «Входящие» last', () => {
  const studio = project('Студия', '2026-12-01')
  const home = project('Личное', '2026-12-02')
  const items = [
    item('Без проекта', null),
    item('Врач', home),
    item('Макет', studio),
    item('Анкета', studio, true),
  ]
  const sections = listSections('today', items)
  expect(sections.map(({ title, items }) => [title, items.map((each) => each.title)])).toEqual([
    ['Просроченные', ['Анкета']],
    ['Студия', ['Макет']],
    ['Личное', ['Врач']],
    ['Входящие', ['Без проекта']],
  ])
  expect(sections.map((section) => section.project)).toEqual([null, studio, home, null])
  expect(listSections({ project: studio.id }, [item('Макет', studio)])).toMatchObject([
    { key: 'flat', title: null },
  ])
})

test('a row names its project where nothing else does', () => {
  const studio = project('Студия', '2026-12-01')
  expect(rowProject('all', item('Макет', studio))).toBeNull()
  expect(rowProject({ project: studio.id }, item('Макет', studio))).toBeNull()
  expect(rowProject('today', item('Анкета', studio, true))).toBe(studio)
  for (const list of ['tomorrow', 'next7', 'completed', 'deleted'] as const)
    expect(rowProject(list, item('Макет', studio))).toBe(studio)
  expect(rowProject('next7', item('Без проекта', null))).toBeNull()
  expect(projectLabel(studio)).toBe('Студия')
  expect(projectLabel({ ...studio, archived: true })).toBe('Студия · в архиве')
})

test('the list of a project gives the quick add and the form its project', () => {
  const studio = project('Студия', '2026-12-01')
  const list = { project: studio.id }
  expect(quickAddContext(list, today, studio)).toBe('Студия · Без даты')
  expect(newDraft(list, today)).toMatchObject({ project: studio.id, day: null })
  // The project comes from the list, so it alone is nothing worth keeping.
  expect(isEmptyDraft(newDraft(list, today))).toBe(true)
  expect(hasQuickAdd(list, { archived: false, delivery })).toBe(true)
  expect(hasQuickAdd(list, { archived: true, delivery })).toBe(false)
  expect(hasQuickAdd(list)).toBe(false)
  expect(listKey(list)).toBe(listKey({ project: studio.id }))
  // A task the list does not show opens the list of its project.
  expect(listAfterAdding(list, today, item('Макет', studio))).toBe(list)
  expect(listAfterAdding('tomorrow', today, item('Макет', studio))).toEqual(list)
  expect(listAfterAdding(list, today, item('Без проекта', null))).toBe('inbox')
})

test('the colours have names and tokens, and an unknown one reads as none', () => {
  expect(projectColors.map(projectColorName)).toEqual([
    'Синий',
    'Зелёный',
    'Коричневый',
    'Фиолетовый',
    'Розовый',
    'Бирюзовый',
    'Жёлтый',
    'Без цвета',
  ])
  expect(projectColorToken('studio')).toBe('project-studio')
  expect(projectColorToken(null)).toBeNull()
  expect(readProjectColor('violet')).toBe('violet')
  expect(readProjectColor('toString')).toBeNull()
})

test('a project chosen for a new task has to be there and not in the archive', () => {
  const studio = { ...project('Студия', '2026-12-01'), delivery }
  expect(chosenProjectProblem(null, [])).toBeNull()
  expect(chosenProjectProblem(studio.id, [studio])).toBeNull()
  expect(chosenProjectProblem(studio.id, [{ ...studio, archived: true }])).toContain('в архиве')
  expect(chosenProjectProblem(studio.id, [])).toContain('не найден')
})
