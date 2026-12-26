import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test, vi } from 'vitest'
import { occurrence, project, row, snapshot, task } from '@steady/stores/testing'
import type { ActiveSession, TaskDetails as Details } from '@/shared/api'

vi.mock('@/shared/api', () => ({ setUnsavedInput: vi.fn() }))
// The editor of the note works only in a window.
vi.mock('@/modules/task-note', async (original) => ({
  ...(await original<object>()),
  TaskNote: () => null,
}))
vi.mock('@/modules/task-schedule', () => ({ SchedulePicker: () => null }))
vi.mock('../commons/ui/time-tools-menu', () => ({ TimeToolsMenu: () => null }))
vi.mock('@/modules/focus', () => ({ FocusHistory: () => null, TaskPlanSection: () => null }))

import { openWindow } from '../model/fake-window'
import { TaskDetails } from '../task-details'

const rejected = { state: 'rejected', reason: 'refused' } as const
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

type Changes = {
  /** Null is «Входящие», else its project is in the archive. */
  projectId?: string | null
  occurrence?: Parameters<typeof occurrence>[2]
}

/** The window with one task of an archived project, whose fields got as far as `deliveries`. */
async function windowOf(
  deliveries: Details['deliveries'],
  { projectId = 'studio', occurrence: changes = {} }: Changes = {},
) {
  const opened = await openWindow()
  const revisions = { title: 1, schedule: 1, recurrence: 1, note: 1, pomodoroPlan: 1 }
  opened.send(
    snapshot({
      projects: [project('studio', 'Студия', { archived: true })],
      tasks: [task('task', 'Собрать макет', { projectId })],
      occurrences: [occurrence('one', 'task', { delivery: deliveries.title, ...changes })],
      list: [row('one')],
      details: {
        ...{ id: 'one', note: null, pomodoroPlan: null, parentPlan: null, subtasks: [] },
        ...{ deliveries, revisions },
      },
    }),
  )
  return opened
}

/** The details of the task of the window, as markup. */
const details = ({ space }: Awaited<ReturnType<typeof windowOf>>) =>
  renderToStaticMarkup(
    createElement(TaskDetails, {
      ...{ space, task: space.selection.selected!, today: '2026-12-23', open: true },
      ...{ focusRequest: 0, takeFocus: () => false },
      ...{ openTask: { current: vi.fn() }, openParent: null },
      ...{ onRemove: vi.fn(), onDiscard: async () => true },
      ...{ onEnter: vi.fn(), onExit: vi.fn(), onLeave: vi.fn() },
    }),
  )

/** The names of the buttons in the details. */
const buttons = (markup: string) =>
  [...markup.matchAll(/<button[^>]*aria-label="([^"]+)"/g)].map(([, name]) => name)

test('a refused task of an archived project can only be removed from this Mac', async () => {
  const refused = details(await windowOf(every(rejected)))
  expect(buttons(refused)).toEqual(['Закрыть панель', 'Удалить задачу'])
  const confirmed = details(await windowOf(every({ state: 'confirmed' })))
  expect(buttons(confirmed)).toEqual(['Закрыть панель'])
})

test('a week of the session is not skipped, and one skipped on the phone meanwhile can be brought back', async () => {
  const week = {
    series: {
      rule: [{ from: '2026-12-21', repeat: { kind: 'weekly' as const }, time: null }],
      period: 'week' as const,
      on: '2026-12-21',
    },
  }
  const session = { id: 's', owner: { task: 'task', occurrence: 'one' }, parent: null }
  const shown = async (skipped: boolean) => {
    const changes = { projectId: null, occurrence: { ...week, skipped } }
    const opened = await windowOf(every({ state: 'confirmed' }), changes)
    opened.sendSession({ session: session as ActiveSession })
    return details(opened)
  }
  expect(await shown(false)).toContain('Пропустить неделю нельзя')
  const skipped = await shown(true)
  expect(skipped).toMatch(/Вернуть<\/button>/)
  expect(skipped).not.toContain('aria-disabled=')
  expect(skipped).not.toContain('Пропустить неделю нельзя')
})

test('the details tell why the task was not deleted', async () => {
  const refusal = 'Проект в архиве. Восстановите его, чтобы изменить задачу.'
  const opened = await windowOf(every({ state: 'confirmed' }), { projectId: null })
  opened.api.deleteTask.mockRejectedValueOnce(new Error(refusal))
  await opened.space.commands.remove.run(opened.space.selection.selected!)
  expect(details(opened)).toContain(refusal)
})

test('what was not saved of a field is told of its task alone', async () => {
  const opened = await windowOf(every({ state: 'confirmed' }), { projectId: null })
  const notSaved = 'Не удалось сохранить приоритет. Повторите попытку.'
  opened.storesApi.tasks.setPriority.mockRejectedValue(new Error('disk'))
  await opened.stores.tasks.taskFor('other').setPriority('high')
  expect(details(opened)).not.toContain(notSaved)
  await opened.stores.tasks.task('task')!.setPriority('high')
  expect(details(opened)).toContain(notSaved)
})
