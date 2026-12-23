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

/**
 * Which task or subtask the details show, given the last selected `occurrence` and the `items` of the
 * list.
 * The list decides: without the selected task the first one takes its place. A task the user still
 * works with stands in for its row while the list does not show it: one whose title is being
 * edited (`editing`), one just created or opened from elsewhere, and one that is held. So does the
 * selected one while the items are still of the previous filter (`narrowing`). A task the user removed
 * leaves nothing selected.
 */
export function useSelection(
  occurrence: string | null,
  items: TaskListItem[] | null,
  editing: boolean,
  narrowing = false,
) {
  /** The selected task as the list last showed it, or as it was created. */
  const [last, setLast] = useState<TaskListItem | null>(null)
  /** The occurrence that stands until the list shows it: just created, or opened from elsewhere. */
  const [awaited, setAwaited] = useState<string | null>(null)
  const [held, setHeld] = useState(none)
  const [removed, setRemoved] = useState<string | null>(null)
  const inList = (id: string | null) =>
    items?.flatMap((item) => [item, ...item.children]).find((item) => item.id === id) ?? null
  const listed = inList(occurrence)
  if (listed && last !== listed) setLast(listed)
  // From now on it is like any other of its list.
  if (listed && awaited !== null) setAwaited(null)

  const stands =
    occurrence !== null && (editing || narrowing || awaited === occurrence || held.has(occurrence))
  const standIn = !listed && stands && last?.id === occurrence ? last : null
  // A subtask goes with its task.
  const parent = last?.id === occurrence ? last?.parent?.id : undefined
  const cleared =
    occurrence !== null && removed !== null && (removed === occurrence || removed === parent)
  return {
    selected: cleared ? null : (listed ?? standIn ?? items?.[0] ?? null),
    /** Whether the selected task is not of the list, so the list does not follow its changes. */
    standsIn: !cleared && standIn !== null,
    /**
     * The user chose `next`, or a list with null. One the list does not have, as a subtask its filter
     * leaves out, is selected all the same, and with `keep` one that is about to leave it.
     */
    choose(next: TaskListItem | null, keep = false) {
      setRemoved(null)
      if (next !== null && next.id === occurrence && (listed || standIn)) return
      setHeld(next !== null && keep ? new Set([next.id]) : none)
      const stands = next !== null && !inList(next.id)
      setAwaited(stands ? next.id : null)
      if (stands || keep) setLast(next)
    },
    /** Selects a task just created, which the list may not show yet. */
    create(task: TaskListItem) {
      setRemoved(null)
      setHeld(none)
      setLast(task)
      setAwaited(task.id)
    },
    /** Keeps `id` selected, if it is, also once the list no longer shows it. */
    hold: (id: string) => setHeld((ids) => (ids.has(id) ? ids : new Set([...ids, id]))),
    /** Leaves nothing selected if `id`, which is gone, was, or a subtask of it. */
    remove(id: string) {
      setRemoved(id)
      setHeld((ids) => new Set([...ids].filter((other) => other !== id)))
    },
  }
}
