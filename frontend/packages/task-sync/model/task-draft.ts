import { quickAddDay, type TaskList } from './task-lists.ts'
import { readPriority, type TaskPriority } from './task-priority.ts'
import type { StoredValue } from './task-tables.ts'

/**
 * The unfinished «Новая задача» of a space: one draft, on this device only (spec #3, decision 1).
 * It holds what the user entered as entered, so it may have no valid title yet. The project, the
 * labels, the repeat and the pomodoro settings of later slices are new columns of `task_draft`,
 * which read as null in earlier files. Pure: no database, no platform.
 * `@steady/task-sync/task-draft` exports it for every client.
 */
export type TaskDraft = {
  title: string
  priority: TaskPriority | null
  /** The text of the note as entered; the task gets a valid one, see `task-note.ts`. */
  note: string | null
  /** The planned day, `YYYY-MM-DD`; null is «Без даты». */
  day: string | null
  /** Minutes since midnight; null is no time, the only value without a day. */
  plannedTime: number | null
}

/** The untouched form opened in `list`: Today and Tomorrow give their day, the others none (#7). */
export function newDraft(list: TaskList, today: string): TaskDraft {
  return {
    title: '',
    priority: null,
    note: null,
    day: quickAddDay(list, today),
    plannedTime: null,
  }
}

/**
 * Whether the form holds nothing worth keeping. Its day comes from the list by itself, so a day
 * alone is not input: such a form keeps no draft, and a draft that became empty is deleted.
 */
export function isEmptyDraft(draft: TaskDraft): boolean {
  return (
    draft.title.trim() === '' &&
    draft.priority === null &&
    !draft.note?.trim() &&
    draft.plannedTime === null
  )
}

/** Whether two forms hold the same. */
export function sameDraft(a: TaskDraft, b: TaskDraft): boolean {
  return (
    a.title === b.title &&
    a.priority === b.priority &&
    a.note === b.note &&
    a.day === b.day &&
    a.plannedTime === b.plannedTime
  )
}

/** The row of `task_draft`; see `task-schema.ts`. */
export type StoredDraft = {
  title: string | null
  priority: string | null
  note: string | null
  scheduled_on: string | null
  planned_time: number | null
}

export function readDraft(row: StoredDraft): TaskDraft {
  return {
    title: row.title ?? '',
    priority: readPriority(row.priority),
    note: row.note,
    day: row.scheduled_on,
    plannedTime: row.planned_time,
  }
}

export function storedDraft(draft: TaskDraft): Record<keyof StoredDraft, StoredValue> {
  return {
    title: draft.title,
    priority: draft.priority,
    note: draft.note,
    scheduled_on: draft.day,
    planned_time: draft.plannedTime,
  }
}
