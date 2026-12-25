import type { OpenedTask, TasksStore } from '@steady/stores'
import { compareOpened } from '@steady/stores'
import { action, computed, makeObservable, observableRef, reaction } from 'mobx'
import type { ListedRecord } from '@/shared/api'

const none: ReadonlySet<string> = new Set()

/** What the choices of the user left behind for the tasks a list does not show. */
type SelectionState = {
  /** The selected task as the list last showed it, or as it was created. */
  last: OpenedTask | null
  /** The occurrence that stands until the list shows it: just created, or opened from elsewhere. */
  awaited: string | null
  held: ReadonlySet<string>
  /** The occurrence the details showed as the list was chosen anew or narrowed. */
  before: string | null
  removed: string | null
}

const nothingChosen: SelectionState = {
  ...{ last: null, awaited: null, held: none, before: null, removed: null },
}

/** Where the selection is read: the rows of the list and what the user does meanwhile. */
export type SelectionPlace = {
  /** The last selected occurrence. */
  readonly occurrence: string | null
  /** The open list; null until it is read, and in a module without one. */
  readonly rows: readonly ListedRecord[] | null
  /** Whether the title of the selected task is being edited. */
  readonly isEditing: boolean
  /** Whether the rows are still of the previous filter. */
  readonly isNarrowing: boolean
}

type SelectedTasks = Pick<TasksStore, 'openedRow' | 'openedDetails'>

/**
 * Which task or subtask the details show, given the last selected occurrence and the rows of the list.
 * The list decides: without the selected task the first one takes its place. A task the user still
 * works with stands in for its row while the list does not show it: one whose title is being edited, one
 * just created or opened from elsewhere, and one that is held. So does the one the details showed, while
 * the rows are still of the previous filter. A task the user removed leaves nothing selected.
 */
export class SelectionStore {
  private state = nothingChosen
  private readonly place: SelectionPlace
  private readonly tasks: SelectedTasks

  constructor(place: SelectionPlace, tasks: SelectedTasks) {
    this.place = place
    this.tasks = tasks
    makeObservable<this, 'state' | 'index' | 'listed' | 'standIn'>(this, {
      state: observableRef,
      index: computed,
      listed: computed,
      standIn: computed,
      selected: computed({ equals: compareOpened }),
      selectedId: computed,
      choose: action,
      create: action,
      hold: action,
      remove: action,
    })
  }

  /** The rows of the tasks and of their subtasks, by their ids. */
  private get index() {
    const rows = this.place.rows?.flatMap((row) => [row, ...row.children]) ?? []
    // Of two rows with one id the first one counts.
    return new Map(rows.reverse().map((row) => [row.id, row]))
  }
  /** The row of the last selected occurrence. */
  private get listed() {
    const { occurrence } = this.place
    return (occurrence !== null && this.index.get(occurrence)) || null
  }
  /** The task that is selected though the list does not have it. */
  private get standIn() {
    const { last, awaited, held, before } = this.state
    const { occurrence, isEditing, isNarrowing } = this.place
    if (this.listed || occurrence === null || last?.id !== occurrence) return null
    const stands =
      isEditing ||
      // A task this list has not shown does not come up as its filter changes.
      (isNarrowing && before === occurrence) ||
      awaited === occurrence ||
      held.has(occurrence)
    return stands ? last : null
  }

  /** The task of the details; null without one. */
  get selected(): OpenedTask | null {
    const { last, removed } = this.state
    const { occurrence, rows } = this.place
    // A subtask goes with its task.
    const parent = last?.id === occurrence ? last?.parent?.id : undefined
    if (occurrence !== null && removed !== null && (removed === occurrence || removed === parent))
      return null
    const { openedDetails } = this.tasks
    const { standIn } = this
    // The list does not follow a task it does not show; the details do.
    if (standIn) return openedDetails?.id === standIn.id ? openedDetails : standIn
    const row = this.listed ?? rows?.[0]
    if (!row) return null
    // Under a filter that keeps only its subtasks the list has some of them, and the details all.
    if (row.contextOnly && openedDetails?.id === row.id) return openedDetails
    return this.tasks.openedRow(row)
  }
  get selectedId() {
    return this.selected?.id ?? null
  }

  /**
   * The user chose `next`, or a list with null. One the list does not have, as a subtask its filter
   * leaves out, is selected all the same, and with `keep` one that is about to leave it.
   */
  choose(next: OpenedTask | null, keep = false) {
    const { state, listed, standIn } = this
    if (next !== null && next.id === this.place.occurrence && (listed || standIn)) {
      this.state = { ...state, removed: null }
      return
    }
    const stands = next !== null && !this.index.has(next.id)
    this.state = {
      last: stands || keep ? next : state.last,
      awaited: stands ? next.id : null,
      held: next !== null && keep ? new Set([next.id]) : none,
      before: next === null ? this.selectedId : null,
      removed: null,
    }
  }
  /** Selects a task just created, which the list may not show yet. */
  create(task: OpenedTask) {
    this.state = { ...nothingChosen, last: task, awaited: task.id }
  }
  /** Keeps `id` selected, if it is, also once the list no longer shows it. */
  hold(id: string) {
    const { held } = this.state
    if (!held.has(id)) this.state = { ...this.state, held: new Set([...held, id]) }
  }
  /** Leaves nothing selected if `id`, which is gone, was, or a subtask of it. */
  remove(id: string) {
    const held = new Set([...this.state.held].filter((other) => other !== id))
    this.state = { ...this.state, removed: id, held }
  }

  /** Remembers the selected task as the list shows it, for when it does no more, until the stop is called. */
  follow() {
    return reaction(
      // The list may have shown a created task before the space answered that it was created.
      () => ({ row: this.listed, awaited: this.state.awaited }),
      ({ row }) => {
        if (!row) return
        // From now on it goes with its row.
        this.state = { ...this.state, last: this.tasks.openedRow(row), awaited: null }
      },
      {
        equals: (before, next) => before.row === next.row && before.awaited === next.awaited,
        fireImmediately: true,
      },
    )
  }
}
