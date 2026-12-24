import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test, vi } from 'vitest'
import type { TaskDetails as Details, TaskListItem } from '@/shared/api'

vi.mock('@/shared/api', () => ({ setUnsavedInput: vi.fn() }))
// The editor of the note works only in a window.
vi.mock('./note-field', () => ({ TaskNote: () => null }))
vi.mock('./schedule-picker', () => ({ SchedulePicker: () => null }))
vi.mock('./time-tools-menu', () => ({ TimeToolsMenu: () => null }))

import { createSubtaskKeeper } from '@steady/task-sync/subtask-keeper'
import { createNotes } from '../model/notes'
import { TaskDetails } from './task-details'

const delivery = { state: 'rejected', reason: 'refused' } as const
const refused: TaskListItem = {
  id: 'occurrence',
  taskId: 'task',
  title: 'Собрать макет',
  completed: false,
  skipped: false,
  delivery,
  priority: null,
  labels: [],
  contextOnly: false,
  keptForChildren: false,
  parent: null,
  series: null,
  ended: null,
  children: [],
  progress: null,
  project: { id: 'studio', name: 'Студия', color: null, archived: true, createdAt: null },
  scheduledOn: '2026-12-23',
  plannedTime: null,
  completedAt: null,
  deletedAt: null,
  group: { kind: 'project', project: 'studio' },
}
const every = (state: Details['delivery']): Details['deliveries'] => ({
  title: state,
  recurrence: state,
  pomodoro_plan: state,
  schedule: state,
  priority: state,
  labels: state,
  project: state,
  note: state,
  completed: state,
  deleted: state,
})

/** The details of `refused` with `deliveries` and `changes`, as markup. */
function details(
  deliveries: Details['deliveries'],
  changes: { task?: Partial<TaskListItem>; skipProblem?: string; notDeleted?: string } = {},
) {
  const command = { run: vi.fn(), failure: null }
  const save = async () => true
  return renderToStaticMarkup(
    createElement(TaskDetails, {
      task: { ...refused, ...changes.task },
      today: '2026-12-23',
      fields: {
        deliveries,
        title: { revision: 1, save, onEdit: vi.fn() },
        schedule: { revisions: { schedule: 1, recurrence: 1 }, save, failure: null },
        priority: { save, failed: false },
        project: { save, failed: false },
        labels: { save, failed: false },
        subtasks: { typed: createSubtaskKeeper({ add: async () => {} }), setCompleted: vi.fn() },
        note: { notes: createNotes(async () => {}), stored: { note: null, revision: 1 } },
        hold: vi.fn(),
      },
      projects: [],
      labels: { offered: [], create: vi.fn() },
      open: true,
      focusRequest: 0,
      takeFocus: () => false,
      setCompleted: vi.fn(),
      setSkipped: vi.fn(),
      skipProblem: changes.skipProblem ?? null,
      openSubtask: vi.fn(),
      openParent: null,
      markFailed: null,
      skipFailure: null,
      remove: { ...command, failure: changes.notDeleted ?? null },
      discard: { run: save, failure: null },
      restore: command,
      tools: null,
      history: null,
      onEnter: vi.fn(),
      onExit: vi.fn(),
      onLeave: vi.fn(),
    }),
  )
}

/** The names of the buttons in the details of `refused` with `deliveries`. */
function buttons(deliveries: Details['deliveries']) {
  return [...details(deliveries).matchAll(/<button[^>]*aria-label="([^"]+)"/g)].map(
    ([, name]) => name,
  )
}

test('a refused task of an archived project can only be removed from this Mac', () => {
  expect(buttons(every(delivery))).toEqual(['Закрыть панель', 'Удалить задачу'])
  expect(buttons(every({ state: 'confirmed' }))).toEqual(['Закрыть панель'])
})

test('a week of the session is not skipped, and one skipped on the phone meanwhile can be brought back', () => {
  const task: Partial<TaskListItem> = {
    project: null,
    series: {
      rule: [{ from: '2026-12-21', repeat: { kind: 'weekly' }, time: null }],
      period: 'week',
      on: '2026-12-21',
    },
  }
  const confirmed = every({ state: 'confirmed' })
  const skipProblem = 'Сначала нажмите «Стоп».'
  expect(details(confirmed, { task, skipProblem })).toContain('Пропустить неделю нельзя')
  const skipped = details(confirmed, { task: { ...task, skipped: true }, skipProblem })
  expect(skipped).toMatch(/Вернуть<\/button>/)
  expect(skipped).not.toContain('aria-disabled=')
  expect(skipped).not.toContain('Пропустить неделю нельзя')
})

test('the details tell why the task was not deleted', () => {
  const notDeleted = 'Проект в архиве. Восстановите его, чтобы изменить задачу.'
  const shown = details(every({ state: 'confirmed' }), { task: { project: null }, notDeleted })
  expect(shown).toContain(notDeleted)
})
