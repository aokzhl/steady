import type { ListContext, ListFilter } from '@steady/task-sync'
import type { PhoneStore } from '@/modules/space'

// What a row and the screen around it know of each other.

/** What is around the rows of a screen, as far as one of them asks. */
export type RowsPlace = {
  readonly stores: PhoneStore
  /** The day they were read for. */
  readonly day: string
  /** The list that has them: a row names the project no heading over it tells. */
  readonly list: ListContext
  /** What narrows it, as far as it works there. */
  readonly filter: ListFilter
}

/** A row of a screen as far as it is asked whose it is, with its subtasks. */
export type ShownRow = { id: string; children: readonly { id: string }[] }

/** Whether `rows` have the task or the subtask `id`. */
export const hasRow = (rows: readonly ShownRow[], id: string) =>
  rows.some((row) => row.id === id || row.children.some((child) => child.id === id))

/** The rows of a screen and all the tasks it is of, if some have no row; null until they are read. */
export type ShownRows = {
  readonly rows: readonly ShownRow[] | null
  readonly all: readonly ShownRow[] | null
}

/** What the rows of tasks do; the same object as long as their screen is there. */
export type RowActions = {
  /** Tells whether the mark was written; null if the tap was not meant for this row. */
  mark: (id: string, completed: boolean) => Promise<boolean> | null
  /** Takes the skip of a week back. */
  unskip: (id: string) => void
  /** Brings a deleted task back by its `taskId`. */
  restore: (taskId: string) => void
  open: (id: string) => void
  /** Shows the subtasks of a task (`taskId`) under it, or hides them. */
  expand: (taskId: string, shown: boolean) => void
  /** Other rows came under the finger: a second quick tap must not mark one of them. */
  moved: () => void
}
