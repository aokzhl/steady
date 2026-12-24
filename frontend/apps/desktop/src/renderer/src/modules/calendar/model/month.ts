import { isInCalendar, monthOf } from '@steady/task-sync/calendar'
import type { TaskListItem } from '@/shared/api'

/** How `month` is kept: the one of today as such, so it goes on with the days. */
export const keptMonth = (month: string, today: string) => (month === monthOf(today) ? null : month)

/** What a month without tasks says, whatever the days beside it have; null for any other month. */
export function emptyMonthNote(
  planned: readonly TaskListItem[],
  month: string,
  showCompleted: boolean,
): string | null {
  const own = planned.filter(
    ({ scheduledOn }) => scheduledOn !== null && monthOf(scheduledOn) === month,
  )
  if (own.some((item) => isInCalendar(item, showCompleted))) return null
  return own.length === 0 ? 'Задач в этом месяце нет' : 'Открытых задач в этом месяце нет'
}
