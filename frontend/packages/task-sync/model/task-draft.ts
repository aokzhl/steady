import { readIds } from './stored-ids.ts'
import { quickAddDay, quickAddLabels, quickAddProject, type ListContext } from './task-lists.ts'
import { noteProblem } from './task-note.ts'
import { readRepeat, sameRepeat, type Repeat } from './recurrence.ts'
import { readPriority, type TaskPriority } from './task-priority.ts'
import { readPlan, samePlan, storedPlan, type PomodoroPlan } from './pomodoro.ts'
import type { StoredValue } from './task-tables.ts'
import { normalTitle, titleProblem } from './task-title.ts'

/**
 * The unfinished «Новая задача» of a space: one draft, on this device only (spec #3, decision 1).
 * It holds what the user entered as entered, so it may have no valid title yet. A column of
 * `task_draft` that is newer than the file reads as null. Pure: no database, no platform.
 * `@steady/task-sync/task-draft` exports it for every client.
 */
export type TaskDraft = {
  title: string
  priority: TaskPriority | null
  /** The text of the note as entered; the task gets a valid one, see `task-note.ts`. */
  note: string | null
  /** The id of the project; null is «Без проекта». See `chosenProjectProblem` for an archived one. */
  project: string | null
  /** The ids of the labels; the task gets the ones that are still there. */
  labels: readonly string[]
  /** The planned day, `YYYY-MM-DD`; null is «Без даты». */
  day: string | null
  /** Minutes since midnight; null is no time, the only value without a day. */
  plannedTime: number | null
  /** How the task repeats from its day on; null is a one-off task, the only value without a day. */
  repeat: Repeat | null
  /** The pomodoro settings of its own; without them it goes by the general ones, «Общие». */
  pomodoroPlan?: PomodoroPlan | null | undefined
  /** The subtasks in their order. */
  children: readonly DraftChild[]
  /** The title being typed for the next one, see `withTypedChild`; the task gets it as the last. */
  newChild: string
}

/** A subtask of a task that is not created yet; its project and day will be the ones of the task. */
export type DraftChild = {
  /** Tells it from the others of the draft; the created subtask gets another one. */
  id: string
  title: string
  note: string | null
  labels: readonly string[]
  /** The pomodoro settings of its own; without them it goes by the ones of the task, «Как у родителя». */
  pomodoroPlan?: PomodoroPlan | null | undefined
}

/** What to correct in a subtask of the draft before the task can be created; null for a valid one. */
export function draftChildProblem({ title, note }: Pick<DraftChild, 'title' | 'note'>) {
  return titleProblem(title) ?? noteProblem(note)
}

/** The same for the title being typed for the next one (`TaskDraft.newChild`), which may be empty. */
export function newChildProblem(typed: string): string | null {
  return typed.trim() === '' ? null : titleProblem(typed)
}

/**
 * The draft with the title typed for a subtask as one of its subtasks, `id` in the draft. The same
 * draft is returned when nothing is typed or the title cannot be kept, see `titleProblem`.
 */
export function withTypedChild(draft: TaskDraft, id: string): TaskDraft {
  if (titleProblem(draft.newChild) !== null) return draft
  const child = { id, title: normalTitle(draft.newChild), note: null, labels: [] }
  return { ...draft, children: [...draft.children, child], newChild: '' }
}

/**
 * The untouched form opened in `list`: Today and Tomorrow give their day, a project and a label
 * themselves, the others nothing (#7).
 */
export function newDraft(list: ListContext, today: string): TaskDraft {
  return {
    title: '',
    priority: null,
    note: null,
    project: quickAddProject(list),
    labels: quickAddLabels(list),
    day: quickAddDay(list, today),
    plannedTime: null,
    repeat: null,
    pomodoroPlan: null,
    children: [],
    newChild: '',
  }
}

/**
 * Whether the form holds nothing worth keeping. Its day, project and label come from the list by
 * themselves, so they alone are not input: such a form keeps no draft, and a draft that became empty is deleted.
 */
export function isEmptyDraft(draft: TaskDraft): boolean {
  return (
    draft.title.trim() === '' &&
    draft.priority === null &&
    !draft.note?.trim() &&
    draft.plannedTime === null &&
    !draft.repeat &&
    !draft.pomodoroPlan &&
    draft.children.length === 0 &&
    draft.newChild.trim() === ''
  )
}

/** Whether two forms hold the same. */
export function sameDraft(a: TaskDraft, b: TaskDraft): boolean {
  return (
    a.title === b.title &&
    a.priority === b.priority &&
    a.note === b.note &&
    a.project === b.project &&
    a.labels.join() === b.labels.join() &&
    a.day === b.day &&
    a.plannedTime === b.plannedTime &&
    sameRepeat(a.repeat, b.repeat) &&
    samePlan(a.pomodoroPlan ?? null, b.pomodoroPlan ?? null) &&
    a.newChild === b.newChild &&
    storedChildren(a.children) === storedChildren(b.children)
  )
}

/** The row of `task_draft`; see `task-schema.ts`. */
export type StoredDraft = {
  title: string | null
  priority: string | null
  note: string | null
  project_id: string | null
  labels: string | null
  scheduled_on: string | null
  planned_time: number | null
  repeat: string | null
  pomodoro_plan: string | null
  children: string | null
  new_child: string | null
}

/** The subtasks as `task_draft` holds them. */
const storedChildren = (children: readonly DraftChild[]) =>
  JSON.stringify(
    children.map(({ id, title, note, labels, pomodoroPlan }) => ({
      id,
      title,
      note,
      labels,
      ...(pomodoroPlan ? { pomodoroPlan } : {}),
    })),
  )

const readChildren = (stored: string | null): DraftChild[] =>
  stored === null ? [] : (JSON.parse(stored) as DraftChild[])

export function readDraft(row: StoredDraft): TaskDraft {
  return {
    title: row.title ?? '',
    priority: readPriority(row.priority),
    note: row.note,
    project: row.project_id,
    labels: readIds(row.labels),
    day: row.scheduled_on,
    plannedTime: row.planned_time,
    repeat: row.repeat === null ? null : readRepeat(JSON.parse(row.repeat)),
    pomodoroPlan: readPlan(row.pomodoro_plan),
    children: readChildren(row.children),
    newChild: row.new_child ?? '',
  }
}

export function storedDraft(draft: TaskDraft): Record<keyof StoredDraft, StoredValue> {
  return {
    title: draft.title,
    priority: draft.priority,
    note: draft.note,
    project_id: draft.project,
    labels: JSON.stringify(draft.labels),
    scheduled_on: draft.day,
    planned_time: draft.plannedTime,
    repeat: draft.repeat ? JSON.stringify(draft.repeat) : null,
    pomodoro_plan: draft.pomodoroPlan ? storedPlan(draft.pomodoroPlan) : null,
    children: storedChildren(draft.children),
    new_child: draft.newChild,
  }
}
