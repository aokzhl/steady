import { column, Table } from '@powersync/common'

import { isTaskList, type TaskList } from './task-lists.ts'
import type { StoredValue } from './task-tables.ts'

/** A module of Steady with a place to return to; the calendar, focus and report come later. */
export type ViewModule = 'tasks'

const viewModules: readonly ViewModule[] = ['tasks']

/**
 * The place the user left a space at, which the next start returns to. A client restores the
 * parts its screen has: the phone only the list. A new part, such as the month of the calendar,
 * is a new column of `view_state` with its first value in `readView`.
 */
export type ViewState = {
  module: ViewModule
  list: TaskList
  /** The occurrence the user selected, which its list may no longer show; null for none. */
  occurrence: string | null
  sidebarHidden: boolean
}

/** Local only, in the file of the guest and of each account: one row, never sent. */
export const viewStateTable = new Table(
  {
    module: column.text,
    list: column.text,
    occurrence: column.text,
    sidebar_hidden: column.integer,
  },
  { localOnly: true },
)

export type StoredView = {
  module: string | null
  list: string | null
  occurrence: string | null
  sidebar_hidden: number | null
}

/**
 * The view state a stored row reads as. The first run has none and opens Today; so does a list
 * or a module only a later version knows.
 */
export function readView(row: StoredView | null): ViewState {
  const module = viewModules.find((known) => known === row?.module)
  return {
    module: module ?? 'tasks',
    list: isTaskList(row?.list) ? row.list : 'today',
    occurrence: row?.occurrence ?? null,
    sidebarHidden: row?.sidebar_hidden === 1,
  }
}

/** The columns a change of the view state writes: only of the parts it names. */
export function storedView(change: Partial<ViewState>): Record<string, StoredValue> {
  const { module, list, occurrence, sidebarHidden } = change
  if (module !== undefined && !viewModules.includes(module))
    throw new Error('Неизвестный раздел Steady.')
  if (list !== undefined && !isTaskList(list)) throw new Error('Неизвестный список задач.')
  return {
    ...(module !== undefined ? { module } : {}),
    ...(list !== undefined ? { list } : {}),
    ...(occurrence !== undefined ? { occurrence } : {}),
    ...(sidebarHidden !== undefined ? { sidebar_hidden: sidebarHidden ? 1 : 0 } : {}),
  }
}
