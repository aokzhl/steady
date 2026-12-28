import { mondayOf } from '@steady/task-sync/recurrence'
import { isOfWeek } from '@steady/task-sync/series'
import { isArchived } from '@steady/task-sync/task-list'
import { weekDayProblem } from '@steady/task-sync/task-refusal'
import { isOutsideWeek } from '@steady/task-sync/task-schedule'
import { hasOpen } from '@steady/task-sync/subtask'
import type { CalendarGroup, TaskListItem } from '@/shared/api'

/** Where a task may be dropped: a day, `YYYY-MM-DD`, or a group beside the month. */
export type DropTarget = CalendarGroup | (string & {})

/** Whether a task can be dragged: a deleted one and one of an archived project take no changes. */
export const isMovable = (item: Pick<TaskListItem, 'project' | 'deletedAt'>) =>
  !isArchived(item) && item.deletedAt === null

/**
 * What dropping `item` on `target` does: it moves to `day`, null for none, or is refused with a reason to
 * tell. Null when it means nothing there: it is there already, a day of a series would lose its day
 * (Q8 (#136)), or a done task would go from the calendar, whose groups have the open ones.
 */
export function dropOn(
  item: TaskListItem,
  target: DropTarget,
  today: string,
): { day: string | null } | { refused: string } | null {
  const { scheduledOn, series } = item
  if (target === 'undated' || target === 'week') {
    if (scheduledOn === null || !hasOpen(item) || (series && !isOfWeek(item))) return null
    // A week whose day is taken away shows in its own group, so both take one of this week.
    if (target === 'week' && series?.on !== mondayOf(today)) return null
    return { day: null }
  }
  if (target === scheduledOn) return null
  return isOutsideWeek(target, { series }) ? { refused: weekDayProblem } : { day: target }
}
