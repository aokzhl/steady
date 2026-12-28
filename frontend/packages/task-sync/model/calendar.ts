import { addDays, isCalendarDay, monthAndDate } from './calendar-day.ts'
import { mondayOf } from './recurrence.ts'
import { hasOpen } from './subtask.ts'
import { taskCountLabel, type TaskListItem } from './task-lists.ts'

// The month of «Календарь» and how its days read, the same on every client (spec #141). A month is
// `YYYY-MM`. Pure: no database, no platform. `@steady/task-sync/calendar` exports it for every client.

/** What `TaskSpace.watchPeriod` shows, all of one moment: a moved task is in one place only. */
export type PeriodTasks = {
  /** The occurrences planned for the days of the period, in the order of the lists. */
  planned: TaskListItem[]
  /** «Без даты»: the open one-off tasks without a day. */
  undated: TaskListItem[]
  /** «На этой неделе · день не выбран»: the open weeks of today whose day is not chosen. */
  week: TaskListItem[]
}

const months = [
  'январь',
  'февраль',
  'март',
  'апрель',
  'май',
  'июнь',
  'июль',
  'август',
  'сентябрь',
  'октябрь',
  'ноябрь',
  'декабрь',
]
const genitiveMonths = [
  'января',
  'февраля',
  'марта',
  'апреля',
  'мая',
  'июня',
  'июля',
  'августа',
  'сентября',
  'октября',
  'ноября',
  'декабря',
]

export const isMonth = (text: string): boolean => isCalendarDay(text + '-01')

/** The month `day` is in. */
export const monthOf = (day: string): string => day.slice(0, 7)

/** The month on screen: the one the user chose, else of today, and always the one of the open day. */
export function shownMonth(
  { month, day }: { month: string | null; day: string | null },
  today: string,
): string {
  const shown = month ?? monthOf(today)
  return day !== null && !monthDays(shown).includes(day) ? monthOf(day) : shown
}

/** The month `count` months after `month`, before it for a negative count. */
export function shiftMonth(month: string, count: number): string {
  const [year, number] = month.split('-').map(Number)
  const moved = new Date(Date.UTC(year!, number! - 1 + count, 1))
  return moved.toISOString().slice(0, 7)
}

/**
 * The days of the grid of `month`: whole weeks from Monday, four to six of them, so the first and the
 * last one may have days of the months beside it. `watchPeriod` takes them all.
 */
export function monthDays(month: string): string[] {
  const from = mondayOf(month + '-01')
  const through = addDays(mondayOf(addDays(shiftMonth(month, 1) + '-01', -1)), 6)
  const days = []
  for (let day = from; day <= through; day = addDays(day, 1)) days.push(day)
  return days
}

/** «Ноябрь 2026». */
export function monthTitle(month: string): string {
  const name = months[Number(month.slice(5)) - 1]!
  return name[0]!.toUpperCase() + name.slice(1) + ' ' + month.slice(0, 4)
}

/** «20 ноября», and «1 января 2027» when it is not of the year of `today`. */
export function dayTitle(day: string, today: string): string {
  const [month, date] = monthAndDate(day)
  const year = day.slice(0, 4)
  return `${date} ${genitiveMonths[month - 1]}` + (year === today.slice(0, 4) ? '' : ' ' + year)
}

/** The accessible name of a day: «Задачи на 21 декабря: 3 задачи». */
export const dayTasksLabel = (day: string, today: string, count: number): string =>
  `Задачи на ${dayTitle(day, today)}: ` + (count === 0 ? 'нет' : taskCountLabel(count))

/** The accessible name of «+» of a day: «Добавить задачу на 21 декабря». */
export const addToDayLabel = (day: string, today: string): string =>
  'Добавить задачу на ' + dayTitle(day, today)

/**
 * Whether the calendar shows an occurrence: with «Показывать выполненные» every one, else the ones with
 * something to do. A missed day of a series is such, and so is a done task with an open subtask
 * (Q5 (#136) (а)); a skipped week is not.
 */
export const isInCalendar = (
  item: Parameters<typeof hasOpen>[0],
  showCompleted: boolean,
): boolean => showCompleted || hasOpen(item)

/** The planned occurrences by their days, each in the order of `planned`. */
export function byDay(planned: readonly TaskListItem[]): ReadonlyMap<string, TaskListItem[]> {
  const days = new Map<string, TaskListItem[]>()
  for (const item of planned) {
    if (item.scheduledOn === null) continue
    const day = days.get(item.scheduledOn)
    if (day) day.push(item)
    else days.set(item.scheduledOn, [item])
  }
  return days
}
