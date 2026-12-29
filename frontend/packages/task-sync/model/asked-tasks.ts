import { addDays, deviceDay, deviceDayAndTime, isCalendarDay } from './calendar-day.ts'
import type { SeriesSource } from './derived-id.ts'
import type { LabelMatch } from './list-filter.ts'
import { mondayOf } from './recurrence.ts'
import { until } from './series.ts'
import { isOpen } from './subtask.ts'
import { isDeleted, matchesLabels, type TaskListItem } from './task-lists.ts'
import { isOverdue } from './task-row.ts'
import { searchKey, type SearchedText } from './task-search.ts'
import type { TaskOccurrence } from './task-schema.ts'
import { inboxProject } from './time-report.ts'

// What the Assistant asks of the tasks (ADR-0016): the lists of Steady, narrowed further, and one occurrence by a
// name that every device reads the same. Pure: no database, no platform. `@steady/task-sync/asked-tasks` exports
// it for every client.

/**
 * Where to look: a list of the sidebar, `overdue` and `undated` out of them, `calendar` for each occurrence planned
 * for a day, or `everywhere` as «Искать во всех задачах», where a series is one task.
 */
export const askedLists = [
  ...(['all', 'today', 'tomorrow', 'next7', 'inbox', 'overdue', 'undated', 'calendar'] as const),
  ...(['completed', 'deleted', 'everywhere'] as const),
] as const
export type AskedList = (typeof askedLists)[number]

export type AskedDays = { from: string; through: string }

export type TaskQuery = {
  list: AskedList
  /**
   * The days, both included: the planned ones, but in `completed` the ones of the marks and in `deleted` of the
   * deletions. `calendar` is of these days, so it needs them.
   */
  days: AskedDays | null
  state: 'any' | 'open' | 'done'
  /** The id of a project, or `inboxProject`; null is any. */
  project: string | null
  labels: readonly string[]
  match: LabelMatch
  /** Each of them is in the title or in the note, as the search finds it. */
  words: readonly string[]
}

export type FoundTask = {
  item: TaskListItem
  /** Whether some of the words are in the note alone. */
  isByNote: boolean
}
export type FoundTasks = {
  /** The first of them, `mostFound` at most. */
  found: FoundTask[]
  total: number
}

/** The most tasks the model gets at once. */
export const mostFound = 50
/** The most days «Календарь» is asked for at once: a year. */
export const longestAsked = 366

/** What is wrong in the days, for the model; null for valid ones. */
export function daysProblem({ list, days }: Pick<TaskQuery, 'list' | 'days'>): string | null {
  if (!days) return list === 'calendar' ? 'Для calendar нужны первый и последний день.' : null
  const { from, through } = days
  const wrong = [from, through].find((day) => !isCalendarDay(day))
  if (wrong !== undefined) return `Дня ${wrong} нет.`
  if (through < from) return 'Последний день раньше первого.'
  return list === 'calendar' && through >= addDays(from, longestAsked)
    ? 'Период должен быть не длиннее года.'
    : null
}

/** The day `query` narrows an occurrence by; null without one. */
function dayOf({ completedAt, deletedAt, scheduledOn }: TaskListItem, list: AskedList) {
  if (list === 'completed') return completedAt && deviceDay(completedAt)
  return list === 'deleted' ? deletedAt && deviceDay(deletedAt) : scheduledOn
}

function isIn(item: TaskListItem, { list, days }: TaskQuery): boolean {
  if (!days) return true
  const { from, through } = days
  const day = dayOf(item, list)
  if (day) return day >= from && day <= through
  // A week whose day is not chosen is of each day of it.
  const { series } = item
  const isUndatedWeek = dayOf(item, 'all') === null && series?.period === 'week'
  return isUndatedWeek && series.on <= through && addDays(series.on, 6) >= from
}

/** The lists of what is still to do: a done task is there only for its open subtasks. */
const listsOfOpen: readonly AskedList[] = ['all', 'inbox', 'overdue', 'undated']

const isOfState = {
  any: () => true,
  open: isOpen,
  done: ({ completed }: TaskListItem) => completed,
}

/**
 * The tasks of `query` among the items of its list. Without words a task stands for its subtasks; a subtask is a
 * task of its own where words or labels find it, and where it is what is left to do of a done task. With words the ones that have them in the title go first, and the
 * open ones before the done, as in the search. `isFiltered` tells that the list has taken the labels already.
 */
export function askedTasks(
  items: readonly TaskListItem[],
  query: TaskQuery,
  { textOf, isFiltered }: { textOf: (task: string) => SearchedText; isFiltered: boolean },
): FoundTasks {
  const { project, labels, match, state } = query
  const words = query.words.map((word) => searchKey(word.trim())).filter(Boolean)
  const fits = (item: TaskListItem) => isFiltered || matchesLabels(item.labels, labels, match)
  const isOfOpen = listsOfOpen.includes(query.list) || state === 'open'
  const places = items
    .filter((item) => {
      const own = item.project?.id ?? null
      return project === null || own === (project === inboxProject ? null : project)
    })
    .filter((item) => isIn(item, query))
    .flatMap((item) => {
      const kept = item.contextOnly || !fits(item) ? item.children.filter(fits) : null
      if (kept) return kept
      return words.length > 0 ? [item, ...item.children] : [item]
    })
    .flatMap((item) => {
      if (!isOfOpen || isOpen(item)) return [item]
      // With words its subtasks are among the places already.
      return words.length > 0 ? [] : item.children.filter((child) => fits(child) && isOpen(child))
    })
    .filter(isOfState[state])
  const groups: FoundTask[][] = [[], [], [], []]
  for (const item of places) {
    const { title, note } = words.length > 0 ? textOf(item.taskId) : { title: '', note: '' }
    const isByNote = !words.every((word) => title.includes(word))
    if (isByNote && !words.every((word) => title.includes(word) || note.includes(word))) continue
    const isLater = words.length > 0 && !isOpen(item)
    groups[Number(isByNote) * 2 + Number(isLater)]!.push({ item, isByNote })
  }
  const found = groups.flat()
  return { found: found.slice(0, mostFound), total: found.length }
}

export type TaskState = 'open' | 'overdue' | 'missed' | 'done' | 'skipped' | 'deleted'

/** What has become of an occurrence by `today`. A missed day or week of a series is no debt, so it is not overdue. */
export function taskState(item: TaskListItem, today: string): TaskState {
  if (isDeleted(item)) return 'deleted'
  if (item.completed) return 'done'
  if (item.skipped) return 'skipped'
  if (isOverdue(item, today)) return 'overdue'
  return item.series && until(item) < today ? 'missed' : 'open'
}

/** When an occurrence was marked, by the clock of the device: «2026-12-28 14:05»; null for an open one. */
export function markedAt({ completed, completedAt }: TaskListItem): string | null {
  const at = completed && completedAt ? deviceDayAndTime(completedAt) : null
  return at && `${at.day} ${at.time}`
}

/** One occurrence by the task and the day or week of its series; without one, a one-off task or the current one. */
export type TaskReference = { task: string; source: SeriesSource | null }

/**
 * The name of an occurrence for the model: the id of the task, with the day or the week it is of in a series,
 * «…@2026-12-28» and «…@week-2026-12-28». The id of an occurrence is no such name: nothing tells after a restart
 * or on another device which day it was made of.
 */
export function taskReference({ taskId, series }: Pick<TaskOccurrence, 'taskId' | 'series'>) {
  if (!series) return taskId
  return `${taskId}@${series.period === 'week' ? 'week-' : ''}${series.on}`
}

/** What a name is of; null for a text that is none. */
export function readTaskReference(text: string): TaskReference | null {
  const [, task, day, week] =
    /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?:@(\d{4}-\d\d-\d\d)|@week-(\d{4}-\d\d-\d\d))?$/i.exec(
      text.trim(),
    ) ?? []
  const on = day ?? week
  if (!task || (on !== undefined && !isCalendarDay(on))) return null
  if (on === undefined) return { task: task.toLowerCase(), source: null }
  return {
    task: task.toLowerCase(),
    source: day ? { period: 'day', on } : { period: 'week', on: mondayOf(on) },
  }
}
