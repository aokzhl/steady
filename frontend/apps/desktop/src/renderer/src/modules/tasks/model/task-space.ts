import type { SpaceStore, TaskCommandKind } from '@steady/stores'
import { computed, computedStruct, makeObservable } from 'mobx'
import type { TaskListItem } from '@/shared/api'

/**
 * The tasks of the open list as plain items, for the screens that are not on the
 * models yet. A screen that moves to the models takes `useSpace` instead.
 */
export class PlainTasks {
  private readonly space: SpaceStore

  constructor(space: SpaceStore) {
    this.space = space
    makeObservable<this, 'hasRows'>(this, {
      ...{ hasRows: computed, items: computed, isNarrowing: computed, itemsOf: computed },
      ...{ day: computed, isFailed: computed },
      notSaved: computedStruct,
    })
  }

  /** The rows of another list are not shown while the new ones are read. */
  private get hasRows() {
    return this.space.tasks.hasRowsOf(this.space.request)
  }
  /** The open list; null until it is read, and while another module than the tasks is open. */
  get items(): TaskListItem[] | null {
    return this.hasRows ? this.space.tasks.items : null
  }
  /** Whether the items are still of the previous filter, while the ones of this one are read. */
  get isNarrowing() {
    return this.space.tasks.isNarrowing(this.space.request)
  }
  /** Which list, filter and day the items are of. */
  get itemsOf() {
    const { rowsOf } = this.space.tasks
    return this.hasRows && rowsOf ? [rowsOf.list, rowsOf.filter, rowsOf.day].join(' ') : ''
  }
  /** The day the items were read for, which their days read relative to. */
  get day() {
    const { rowsOf } = this.space.tasks
    return this.hasRows && rowsOf ? rowsOf.day : this.space.today
  }
  /** Whether the open list cannot be read. */
  get isFailed() {
    return this.space.isUnreadable && this.space.request.list !== null
  }

  /**
   * The occurrences whose last mark, skip or schedule was not saved, with why the space refused it, if it
   * did; none after a saved one.
   */
  get notSaved() {
    const failed = (kind: TaskCommandKind) => {
      const problem = this.space.tasks.problem(kind)
      return problem
        ? { id: problem.id, refusal: problem.refused ? problem.text : null }
        : undefined
    }
    return {
      completed: failed('completed'),
      skipped: failed('skipped'),
      schedule: failed('schedule'),
    }
  }
}
