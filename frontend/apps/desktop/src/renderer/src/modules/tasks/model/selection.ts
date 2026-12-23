import { useState } from 'react'
import type { TaskListItem } from '@/shared/api'

const none: ReadonlySet<string> = new Set()

/**
 * Which task or subtask the details show, given the last selected `occurrence` and the `items` of the
 * list.
 * The list decides: without the selected task the first one takes its place. A task the user still
 * works with stands in for its row while the list does not show it: one whose title is being
 * edited (`editing`), one just created, and one that is held. So does the selected one while the
 * items are still of the previous filter (`narrowing`). A task the user removed leaves nothing
 * selected.
 */
export function useSelection(
  occurrence: string | null,
  items: TaskListItem[] | null,
  editing: boolean,
  narrowing = false,
) {
  /** The selected task as the list last showed it, or as it was created. */
  const [last, setLast] = useState<TaskListItem | null>(null)
  const [created, setCreated] = useState<string | null>(null)
  const [held, setHeld] = useState(none)
  const [removed, setRemoved] = useState<string | null>(null)
  const listed =
    items?.flatMap((item) => [item, ...item.children]).find(({ id }) => id === occurrence) ?? null
  if (listed && last !== listed) setLast(listed)
  // From now on a created task is like any other of its list.
  if (listed && created !== null) setCreated(null)

  const stands =
    occurrence !== null && (editing || narrowing || created === occurrence || held.has(occurrence))
  const standIn = !listed && stands && last?.id === occurrence ? last : null
  // A subtask goes with its task.
  const parent = last?.id === occurrence ? last?.parent?.id : undefined
  const cleared =
    occurrence !== null && removed !== null && (removed === occurrence || removed === parent)
  return {
    selected: cleared ? null : (listed ?? standIn ?? items?.[0] ?? null),
    /** Whether the selected task is not of the list, so the list does not follow its changes. */
    standsIn: !cleared && standIn !== null,
    /** The user chose `next`, or a list with null. */
    choose(next: string | null) {
      setRemoved(null)
      if (next !== null && next === occurrence) return
      setCreated(null)
      setHeld(none)
    },
    /** Selects a task just created, which the list may not show yet. */
    create(task: TaskListItem) {
      setRemoved(null)
      setHeld(none)
      setLast(task)
      setCreated(task.id)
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
