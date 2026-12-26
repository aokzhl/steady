import type { TasksStore } from '@steady/stores'
import { childrenShown } from '@steady/task-sync/subtask'
import { computed, makeObservable } from 'mobx'
import type { ListedRecord } from '@/shared/api'
import type { SelectionStore } from './selection'

type ShownRowsProps = {
  tasks: TasksStore
  selection: Pick<SelectionStore, 'selected'>
  /** Null until they are read, and while the place is not open. */
  rows: () => readonly ListedRecord[] | null
  /** The tasks whose subtasks show under them; null where none do, as in the month. */
  expanded: () => readonly string[] | null
}

/** The rows of a place beside the details, and which of them the details are about. */
export class ShownRows {
  private readonly parts: ShownRowsProps

  constructor(parts: ShownRowsProps) {
    this.parts = parts
    makeObservable(this, { parent: computed, focused: computed })
  }

  /** Null until they are read, and while the place is not open. */
  get rows() {
    return this.parts.rows()
  }
  /** The row of the task of the selected subtask. */
  get parent() {
    const id = this.parts.selection.selected?.parent?.id
    return (id !== undefined && this.rows?.find((row) => row.id === id)) || null
  }
  /** The occurrence whose row takes the focus back from the details. */
  get focused() {
    const { tasks, selection, expanded } = this.parts
    const { parent } = this
    const id = selection.selected?.id ?? null
    if (!parent) return id
    // Without its own row a subtask has the one of its task to go back to.
    const open = expanded()
    const hasRow =
      open !== null &&
      childrenShown(tasks.itemOf(parent), open)?.open &&
      parent.children.some((child) => child.id === id)
    return hasRow ? id : parent.id
  }
}
