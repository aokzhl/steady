import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test, vi } from 'vitest'
import type { TaskDetails as Details, TaskListItem } from '@/shared/api'

vi.mock('@/shared/api', () => ({ setUnsavedInput: vi.fn() }))
// The editor of the note works only in a window.
vi.mock('./note-field', () => ({ TaskNote: () => null }))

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

/** The names of the buttons in the details of `refused` with `deliveries`. */
function buttons(deliveries: Details['deliveries']) {
  const command = { run: vi.fn(), failed: false }
  const save = async () => true
  const markup = renderToStaticMarkup(
    createElement(TaskDetails, {
      task: refused,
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
      skipProblem: null,
      openSubtask: vi.fn(),
      openParent: null,
      markFailed: null,
      skipFailure: null,
      remove: command,
      discard: { run: save, failed: false },
      restore: command,
      tools: null,
      history: null,
      onEnter: vi.fn(),
      onExit: vi.fn(),
      onLeave: vi.fn(),
    }),
  )
  return [...markup.matchAll(/<button[^>]*aria-label="([^"]+)"/g)].map(([, name]) => name)
}

test('a refused task of an archived project can only be removed from this Mac', () => {
  expect(buttons(every(delivery))).toEqual(['Удалить задачу'])
  expect(buttons(every({ state: 'confirmed' }))).toEqual([])
})
