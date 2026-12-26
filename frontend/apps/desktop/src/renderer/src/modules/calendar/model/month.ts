import { monthOf } from '@steady/task-sync/calendar'

/** How `month` is kept: the one of today as such, so it goes on with the days. */
export const keptMonth = (month: string, today: string) => (month === monthOf(today) ? null : month)

/**
 * What a month without tasks says, by how many it has and how many of them show, whatever the days beside
 * it have; null for any other month.
 */
export function emptyMonthNote({ all, shown }: { all: number; shown: number }): string | null {
  if (shown > 0) return null
  return all === 0 ? 'Задач в этом месяце нет' : 'Открытых задач в этом месяце нет'
}
