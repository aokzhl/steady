import { isListContext, isTaskList, type ListContext, type TaskList } from './task-lists.ts'
import type { StoredValue } from './task-tables.ts'

/** A module of Steady with a place to return to; the calendar, focus and report come later. */
export type ViewModule = 'tasks'

const viewModules: readonly ViewModule[] = ['tasks']

/**
 * The place the user left a space at, which the next start returns to. A client restores the
 * parts its screen has: the phone only the list. A new part, such as the month of the calendar,
 * is a new column of `view_state` with its first value in `firstView`; `docs/task-sync.md` lists
 * every step. Pure: no database, no platform. `@steady/task-sync/view-state` exports it for every
 * client.
 */
export type ViewState = {
  module: ViewModule
  /** The open list: a shared one or the list of a project. */
  list: ListContext
  /** The occurrence the user selected, which its list may no longer show; null for none. */
  occurrence: string | null
  sidebarHidden: boolean
}

/** The place of the first run: Today with nothing selected. */
export const firstView: ViewState & { list: TaskList } = {
  module: 'tasks',
  list: 'today',
  occurrence: null,
  sidebarHidden: false,
}

/** The row of `view_state`; see `task-schema.ts`. */
export type StoredView = {
  module: string | null
  list: string | null
  project: string | null
  occurrence: string | null
  sidebar_hidden: number | null
}

/**
 * The view state a stored row reads as. The first run has none and opens Today; so does a list
 * or a module only a later version knows.
 */
export function readView(row: StoredView | null): ViewState {
  if (!row) return firstView
  const module = viewModules.find((known) => known === row.module)
  return {
    module: module ?? firstView.module,
    list:
      row.project !== null
        ? { project: row.project }
        : isTaskList(row.list)
          ? row.list
          : firstView.list,
    occurrence: row.occurrence,
    sidebarHidden: row.sidebar_hidden === null ? firstView.sidebarHidden : row.sidebar_hidden === 1,
  }
}

/** The columns a change of the view state writes: only of the parts it names. */
export function storedView(change: Partial<ViewState>): Record<string, StoredValue> {
  const { module, list, occurrence, sidebarHidden } = change
  if (module !== undefined && !viewModules.includes(module))
    throw new Error('Неизвестный раздел Steady.')
  if (list !== undefined && !isListContext(list)) throw new Error('Неизвестный список задач.')
  return {
    ...(module !== undefined ? { module } : {}),
    // The shared list stays behind the project, for a version that does not know projects.
    ...(list === undefined
      ? {}
      : typeof list === 'string'
        ? { list, project: null }
        : { project: list.project }),
    ...(occurrence !== undefined ? { occurrence } : {}),
    ...(sidebarHidden !== undefined ? { sidebar_hidden: sidebarHidden ? 1 : 0 } : {}),
  }
}
