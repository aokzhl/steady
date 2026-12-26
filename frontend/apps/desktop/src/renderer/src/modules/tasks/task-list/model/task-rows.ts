import type { SpaceStore } from '@steady/stores'
import { isInCalendar } from '@steady/task-sync/calendar'
import { inList } from '@steady/task-sync/task-list'
import { firstView } from '@steady/task-sync/view-state'
import { computed, makeObservable } from 'mobx'
import type { ListFilter, TaskListItem } from '@/shared/api'
import type { SelectionStore } from '../../commons/model/selection'
import type { TaskCommands } from '../../commons/model/task-commands'

type TaskRowsProps = {
  stores: SpaceStore
  selection: SelectionStore
  commands: TaskCommands
  /** What narrows the open list. */
  filter: () => ListFilter
}

/** The rows of the tasks wherever they are listed, in the open list and in the calendar. */
export class TaskRows {
  private readonly parts: TaskRowsProps

  constructor(parts: TaskRowsProps) {
    this.parts = parts
    makeObservable(this, { marked: computed })
  }

  private get view() {
    return this.parts.stores.place.view ?? firstView
  }
  /** The occurrence whose row stands out: with its details closed none does. */
  get marked() {
    const { module, detailsHidden } = this.view
    return module === 'tasks' && detailsHidden ? null : this.parts.selection.selectedId
  }

  readonly setCompleted = (id: string, completed: boolean) =>
    this.parts.stores.tasks.occurrenceFor({ id }).setCompleted(completed)
  /** Skips an occurrence of a week, or takes the skip back: one choice with its mark. */
  readonly setSkipped = (id: string, skipped: boolean) =>
    this.parts.stores.tasks.occurrenceFor({ id }).setSkipped(skipped)
  /**
   * Skips a week from its row; a list that shows it no more tells it with «Отменить», and its details
   * stay open.
   */
  async skip(item: TaskListItem) {
    const { selection, commands } = this.parts
    // The next week takes its row, which may leave the list with the menu that had the focus: the
    // details do not jump to another task.
    if (selection.selectedId === item.id) selection.hold(item.id)
    if ((await this.setSkipped(item.id, true)) && this.leavesSkipped(item))
      commands.tellSkipped(item.id)
  }
  /** Whether what is open shows the week no more once it is skipped. */
  leavesSkipped(item: TaskListItem) {
    const { module, calendar, list } = this.view
    const skipped = { ...item, skipped: true }
    return module === 'calendar'
      ? !isInCalendar(skipped, calendar.completed)
      : !inList(list, this.parts.stores.today, skipped, this.parts.filter())
  }
  /**
   * Moves an occurrence as it shows now to `day`, null for none, and tells it with «Отменить»; the rest of
   * its schedule and its mark stay. Why it was not moved is in `TasksStore.problem`.
   */
  async move(item: TaskListItem, day: string | null) {
    const { stores, selection, commands } = this.parts
    // It may leave the open list, but not the details.
    selection.hold(item.id)
    const moved = await stores.tasks.occurrenceFor(item).move(day)
    if (moved) commands.tellMoved(moved)
  }
  /** «Восстановить» of a deleted one; true once it is back. */
  restore(item: TaskListItem) {
    return this.parts.commands.restore.run(item)
  }
}
