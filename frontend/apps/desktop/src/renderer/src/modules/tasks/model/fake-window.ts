import type { TaskOccurrence, ViewState } from '@/shared/api'
import { createFakeSpace, occurrence, row, snapshot, task, today } from '@steady/stores/testing'
import { firstView } from '@steady/task-sync/view-state'
import { vi } from 'vitest'
import type { WindowApi } from '../commons/api/window-api'
import { OpenSpace } from './open-space'
import { WindowPlace } from '../commons/model/window-place'

/** An answer of the space to a creation. */
export const created = (id: string, more: Partial<TaskOccurrence> = {}): TaskOccurrence => ({
  ...{ id, taskId: 'task-' + id, title: id, completed: false, delivery: { state: 'local' } },
  scheduledOn: today,
  ...more,
})

/** The window of a space with one-off tasks, whose lists the test sends itself. */
export async function openWindow({ view = {} }: { view?: Partial<ViewState> } = {}) {
  const fake = createFakeSpace({ view: { ...firstView, list: 'all', ...view } })
  const resumed = new Set<() => void>()
  const done = () => vi.fn(async (..._args: unknown[]) => {})
  const api = {
    watchFirstLoad(listener) {
      listener('loaded')
      return () => {}
    },
    ...{ reopen: done(), deleteTask: done(), restoreTask: done(), discardRefused: done() },
    ...{ undoCreation: done(), undoSkip: done(), setNote: done() },
    readTask: vi.fn(async () => null),
    createTask: vi.fn(async ({ title }) => created(title)),
    undoMove: vi.fn(async (): Promise<TaskOccurrence | null> => null),
    addChild: vi.fn(async (_task: string, title: string) => created(title)),
    draft: {
      read: vi.fn(async () => null),
      ...{ save: done(), remove: done() },
      create: vi.fn(async () => created('draft')),
    },
    onResumed(listener) {
      resumed.add(listener)
      return () => resumed.delete(listener)
    },
  } satisfies WindowApi
  /** The saves of what is typed and not saved yet. */
  const unsaved = new Set<() => Promise<boolean>>()
  const hold = (save: () => Promise<boolean>) => {
    unsaved.add(save)
    return () => void unsaved.delete(save)
  }
  const { space: stores } = fake
  const space = new OpenSpace({ scope: 'guest', stores, api, hold })
  const window = new WindowPlace({
    ...{ day: stores, place: stores.place, space },
    onResumed: api.onResumed,
  })
  const stops = [window.start(), space.start()]
  const stop = () => stops.reverse().forEach((one) => one())
  await stores.place.restore()
  /** A snapshot whose list has these tasks, `>` before each subtask: `report`, `>text`. */
  const listOf = (...ids: string[]) => {
    const names = ids.map((id) => id.replace('>', ''))
    const rows: ReturnType<typeof row>[] = []
    for (const id of ids)
      if (id.startsWith('>')) {
        const parent = rows.pop()!
        const children = [...parent.children, row(id.slice(1))]
        rows.push({ ...parent, children, progress: { done: 0, total: children.length } })
      } else rows.push(row(id))
    const parents = new Map(rows.flatMap(({ id, children }) => children.map((one) => [one.id, id])))
    const parentOf = (id: string) => {
      const parent = parents.get(id)
      if (!parent) return null
      return {
        ...{ id: parent, taskId: 'task-' + parent, title: parent },
        ...{ completed: false, deletedAt: null },
      }
    }
    return snapshot({
      tasks: names.map((id) => task('task-' + id, id)),
      occurrences: names.map((id) => occurrence(id, 'task-' + id, { parent: parentOf(id) })),
      list: rows,
    })
  }
  return {
    ...{ window, space, stores, api, unsaved, stop, listOf },
    storesApi: fake.api,
    /** What the space was asked to follow. */
    requests: fake.requests,
    send: fake.send,
    sendSession: fake.sendSession,
    /** The Mac woke up. */
    resume: () => resumed.forEach((listener) => listener()),
    /** Lists these tasks, see `listOf`. */
    list: (...ids: string[]) => fake.send(listOf(...ids)),
    /** Selects a task as the search or the calendar has it. */
    item: (id: string) => stores.tasks.itemOf(row(id)),
  }
}
