import { labelMatches, mainPeriods, morePeriods, noFilter, type ListFilter } from './list-filter.ts'
import { readIds } from './stored-ids.ts'
import { isListContext, isTaskList, type ListContext, type TaskList } from './task-lists.ts'
import type { StoredValue } from './task-tables.ts'

/** A module of Steady with a place to return to; the calendar, focus and report come later. */
export type ViewModule = 'tasks'

const periods = [...mainPeriods, ...morePeriods]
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
  /** The open list: a shared one, or the list of a project or of a label. */
  list: ListContext
  /**
   * What narrows it, as the user chose it; `workingFilter` tells what of it works there. A period
   * is kept by its name, so «Завтра» is of the day the place is opened on.
   */
  filter: ListFilter
  /** The occurrence the user selected, which its list may no longer show; null for none. */
  occurrence: string | null
  sidebarHidden: boolean
  /** The tasks whose subtasks show under them, by the ids of the tasks; see `childrenShown`. */
  expanded: readonly string[]
}

/** The place of the first run: Today with nothing selected. */
export const firstView: ViewState & { list: TaskList } = {
  module: 'tasks',
  list: 'today',
  filter: noFilter,
  occurrence: null,
  sidebarHidden: false,
  expanded: [],
}

/** The row of `view_state`; see `task-schema.ts`. */
export type StoredView = {
  module: string | null
  list: string | null
  project: string | null
  label: string | null
  period: string | null
  filter_labels: string | null
  filter_match: string | null
  occurrence: string | null
  sidebar_hidden: number | null
  expanded: string | null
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
    list: readList(row),
    filter: {
      period: periods.find((known) => known === row.period) ?? noFilter.period,
      labels: readIds(row.filter_labels),
      match: labelMatches.find((known) => known === row.filter_match) ?? noFilter.match,
    },
    occurrence: row.occurrence,
    sidebarHidden: row.sidebar_hidden === null ? firstView.sidebarHidden : row.sidebar_hidden === 1,
    expanded: readIds(row.expanded),
  }
}

function readList({ list, project, label }: StoredView): ListContext {
  if (project !== null) return { project }
  if (label !== null) return { label }
  return isTaskList(list) ? list : firstView.list
}

/** The columns a change of the view state writes: only of the parts it names. */
export function storedView(change: Partial<ViewState>): Record<string, StoredValue> {
  const { module, list, filter, occurrence, sidebarHidden, expanded } = change
  if (module !== undefined && !viewModules.includes(module))
    throw new Error('Неизвестный раздел Steady.')
  if (list !== undefined && !isListContext(list)) throw new Error('Неизвестный список задач.')
  return {
    ...(module !== undefined ? { module } : {}),
    // The shared list stays behind the project or the label, for a version that does not know them.
    ...(list === undefined
      ? {}
      : typeof list === 'string'
        ? { list, project: null, label: null }
        : { project: null, label: null, ...list }),
    ...(filter !== undefined
      ? {
          period: filter.period,
          filter_labels: JSON.stringify(filter.labels),
          filter_match: filter.match,
        }
      : {}),
    ...(occurrence !== undefined ? { occurrence } : {}),
    ...(sidebarHidden !== undefined ? { sidebar_hidden: sidebarHidden ? 1 : 0 } : {}),
    ...(expanded !== undefined ? { expanded: JSON.stringify(expanded) } : {}),
  }
}
