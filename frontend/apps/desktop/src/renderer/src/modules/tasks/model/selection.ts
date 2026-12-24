import { useState } from 'react'
import type { TaskListItem } from '@/shared/api'

const none: ReadonlySet<string> = new Set()

/**
 * The task of a subtask as far as the subtask tells of it: its own details bring the rest. A list
 * under a filter, or one the task has left, does not have it.
 */
export function parentOf({ parent, ...subtask }: TaskListItem): TaskListItem | null {
  if (!parent) return null
  return {
    ...subtask,
    ...parent,
    parent: null,
    priority: null,
    labels: [],
    completedAt: null,
    children: [],
    progress: null,
    contextOnly: false,
    keptForChildren: false,
  }
}

/** What the choices of the user left behind for the tasks a list does not show. */
export type SelectionState = {
  /** The selected task as the list last showed it, or as it was created. */
  last: TaskListItem | null
  /** The occurrence that stands until the list shows it: just created, or opened from elsewhere. */
  awaited: string | null
  held: ReadonlySet<string>
  /** The occurrence the details showed as the list was chosen anew or narrowed. */
  before: string | null
  removed: string | null
}

export const nothingChosen: SelectionState = {
  ...{ last: null, awaited: null, held: none, before: null, removed: null },
}

/** Where the selection is read: the `items` of the list and what the user does meanwhile. */
type Place = {
  /** The last selected occurrence. */
  occurrence: string | null
  items: readonly TaskListItem[] | null
  /** Whether the title of the selected task is being edited. */
  editing: boolean
  /** Whether the items are still of the previous filter. */
  narrowing: boolean
}

const inItems = (items: Place['items'], id: string | null) =>
  items?.flatMap((item) => [item, ...item.children]).find((item) => item.id === id) ?? null

/** The task `state` selects at a place, and whether it stands in for its row. */
export function selectionAt(state: SelectionState, { occurrence, items, ...doing }: Place) {
  const { last, awaited, held, before, removed } = state
  const listed = inItems(items, occurrence)
  const stands =
    occurrence !== null &&
    (doing.editing ||
      // A task this list has not shown does not come up as its filter changes.
      (doing.narrowing && before === occurrence) ||
      awaited === occurrence ||
      held.has(occurrence))
  const standIn = !listed && stands && last?.id === occurrence ? last : null
  // A subtask goes with its task.
  const parent = last?.id === occurrence ? last?.parent?.id : undefined
  const cleared =
    occurrence !== null && removed !== null && (removed === occurrence || removed === parent)
  return {
    listed,
    standIn,
    selected: cleared ? null : (listed ?? standIn ?? items?.[0] ?? null),
    /** Whether the selected task is not of the list, so the list does not follow its changes. */
    standsIn: !cleared && standIn !== null,
  }
}

/** The state once the list has shown its items: from then on a task is like any other of it. */
export function afterItems(state: SelectionState, place: Place): SelectionState {
  const listed = inItems(place.items, place.occurrence)
  if (!listed || (state.last === listed && state.awaited === null)) return state
  return { ...state, last: listed, awaited: null }
}

/** The state once the user chose `next`, or a list with null; see `choose`. */
export function afterChoice(
  state: SelectionState,
  place: Place,
  next: TaskListItem | null,
  keep: boolean,
): SelectionState {
  const { selected, listed, standIn } = selectionAt(state, place)
  if (next !== null && next.id === place.occurrence && (listed || standIn))
    return { ...state, removed: null }
  const stands = next !== null && !inItems(place.items, next.id)
  return {
    last: stands || keep ? next : state.last,
    awaited: stands ? next.id : null,
    held: next !== null && keep ? new Set([next.id]) : none,
    before: next === null ? (selected?.id ?? null) : null,
    removed: null,
  }
}

/**
 * Which task or subtask the details show, given the last selected `occurrence` and the `items` of the
 * list.
 * The list decides: without the selected task the first one takes its place. A task the user still
 * works with stands in for its row while the list does not show it: one whose title is being
 * edited (`editing`), one just created or opened from elsewhere, and one that is held. So does the
 * one the details showed, while the items are still of the previous filter (`narrowing`). A task the user removed
 * leaves nothing selected.
 */
export function useSelection(
  occurrence: string | null,
  items: TaskListItem[] | null,
  editing: boolean,
  narrowing = false,
) {
  const [state, setState] = useState(nothingChosen)
  const place = { occurrence, items, editing, narrowing }
  const seen = afterItems(state, place)
  if (seen !== state) setState(seen)
  const { selected, standsIn } = selectionAt(seen, place)
  return {
    selected,
    /** Whether the selected task is not of the list, so the list does not follow its changes. */
    standsIn,
    /**
     * The user chose `next`, or a list with null. One the list does not have, as a subtask its filter
     * leaves out, is selected all the same, and with `keep` one that is about to leave it.
     */
    choose: (next: TaskListItem | null, keep = false) =>
      setState((current) => afterChoice(current, place, next, keep)),
    /** Selects a task just created, which the list may not show yet. */
    create: (task: TaskListItem) => setState({ ...nothingChosen, last: task, awaited: task.id }),
    /** Keeps `id` selected, if it is, also once the list no longer shows it. */
    hold: (id: string) =>
      setState((current) =>
        current.held.has(id) ? current : { ...current, held: new Set([...current.held, id]) },
      ),
    /** Leaves nothing selected if `id`, which is gone, was, or a subtask of it. */
    remove: (id: string) =>
      setState((current) => ({
        ...current,
        removed: id,
        held: new Set([...current.held].filter((other) => other !== id)),
      })),
  }
}
