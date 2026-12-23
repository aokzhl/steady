import { addDays, isCalendarDay } from './calendar-day.ts'

// The repeat of a task and the days it gives, the same on every client (spec #141, «Модель повтора»).
// Days are calendar dates without a time zone, so a change to summer time neither skips nor repeats
// one. Pure: no database, no platform. `@steady/task-sync/recurrence` exports it for every client.

/** How often a task repeats; `days` are the days of the week from 1, Monday, in order, at least one. */
export type Repeat =
  | { kind: 'daily' }
  | { kind: 'weekdays' }
  | { kind: 'days'; days: readonly number[] }

export type RepeatKind = Repeat['kind']

/**
 * What the rule gives from a day on, until the next segment. The planned time is one for every
 * occurrence of the segment, in minutes since midnight. Without a `repeat` it gives no days: a later
 * version wrote one this version does not know.
 */
export type RuleSegment = { from: string; repeat: Repeat | null; time: number | null }

/** The rule of a repeating task: its segments by their days. The first one begins the series. */
export type Recurrence = readonly RuleSegment[]

/** The choices of «Повтор» in their order; null is «Не повторять». */
export const repeatChoices: readonly (RepeatKind | null)[] = [null, 'daily', 'weekdays', 'days']

export function repeatLabel(kind: RepeatKind | null): string {
  if (kind === null) return 'Не повторять'
  return { daily: 'Каждый день', weekdays: 'По будням', days: 'По дням недели' }[kind]
}

/** The days of the week for the switches of «По дням недели», Monday first. */
export const weekDays: readonly { day: number; short: string; label: string }[] = [
  'понедельник',
  'вторник',
  'среда',
  'четверг',
  'пятница',
  'суббота',
  'воскресенье',
].map((label, index) => ({
  day: index + 1,
  short: ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'][index]!,
  label,
}))

/** The day of the week of `day`, 1 is Monday. */
export function weekDay(day: string): number {
  return new Date(day + 'T00:00:00Z').getUTCDay() || 7
}

function gives(repeat: Repeat | null, day: string): boolean {
  if (repeat === null) return false
  if (repeat.kind === 'daily') return true
  if (repeat.kind === 'weekdays') return weekDay(day) <= 5
  return repeat.days.includes(weekDay(day))
}

/** The segment `day` is in; none before the series begins. */
const segmentOf = (rule: Recurrence, day: string) => rule.filter(({ from }) => from <= day).at(-1)

/** The day a series begins on, whether the rule gives it or not. */
export const seriesStart = (rule: Recurrence): string => rule[0]?.from ?? ''

/** Whether the rule gives an occurrence on `day`. */
export const givesDay = (rule: Recurrence, day: string): boolean =>
  gives(segmentOf(rule, day)?.repeat ?? null, day)

/** The repeat and the planned time of the occurrence of `day`. */
export function ruleOn(rule: Recurrence, day: string): Pick<RuleSegment, 'repeat' | 'time'> {
  return segmentOf(rule, day) ?? { repeat: null, time: null }
}

/** The days the rule gives from `from` to `through`, both included. */
export function givenDays(rule: Recurrence, from: string, through: string): string[] {
  const days: string[] = []
  const start = seriesStart(rule)
  for (let day = from < start ? start : from; day <= through; day = addDays(day, 1))
    if (givesDay(rule, day)) days.push(day)
  return days
}

/**
 * The first day the rule gives from `from` on that is not among `except`; null if there is none. Each
 * week of the last segment gives a day, so it looks through no more weeks than `except` can fill.
 */
export function nextGivenDay(
  rule: Recurrence,
  from: string,
  except: ReadonlySet<string> = new Set(),
): string | null {
  const last = rule.at(-1)
  if (!last) return null
  const start = seriesStart(rule)
  const first = from < start ? start : from
  const end = addDays(first > last.from ? first : last.from, 7 * (except.size + 1))
  for (let day = first; day <= end; day = addDays(day, 1))
    if (givesDay(rule, day) && !except.has(day)) return day
  return null
}

/** The rule of a series that begins on `from`. */
export const newRule = (from: string, repeat: Repeat, time: number | null): Recurrence => [
  { from, repeat, time },
]

export const sameRepeat = (a: Repeat | null, b: Repeat | null): boolean =>
  JSON.stringify(a && writtenRepeat(a)) === JSON.stringify(b && writtenRepeat(b))

const writtenRepeat = (repeat: Repeat) =>
  repeat.kind === 'days'
    ? { kind: repeat.kind, days: [...new Set(repeat.days)].sort((a, b) => a - b) }
    : { kind: repeat.kind }

/** The repeat with its days in order, or why it cannot be one. */
export function assertRepeat(repeat: Repeat): void {
  const known = repeatChoices.includes(repeat.kind)
  const days = repeat.kind === 'days' ? repeat.days : [1]
  if (!known || days.length === 0 || days.some((day) => !weekDays.some((week) => week.day === day)))
    throw new Error('Выберите хотя бы один день недели.')
}

/**
 * The text of `tasks.recurrence`, one for one rule: Focus and the devices compare rules by it. Focus
 * checks its form (`focus/recurrence.py`).
 */
export function storedRule(rule: Recurrence): string {
  return JSON.stringify(
    rule.map(({ from, repeat, time }) => ({
      from,
      ...(repeat ? writtenRepeat(repeat) : {}),
      ...(time !== null ? { time } : {}),
    })),
  )
}

/** The rule of a stored text; null is a one-off task. What cannot be read gives no days. */
export function readRule(text: unknown): Recurrence | null {
  if (typeof text !== 'string' || text === '') return null
  let segments: unknown
  try {
    segments = JSON.parse(text)
  } catch {
    segments = null
  }
  return (Array.isArray(segments) ? segments : []).flatMap((segment: Record<string, unknown>) => {
    const { from, time } = segment ?? {}
    if (typeof from !== 'string' || !isCalendarDay(from)) return []
    return [{ from, repeat: readRepeat(segment), time: typeof time === 'number' ? time : null }]
  })
}

export function readRepeat(value: Record<string, unknown> | null): Repeat | null {
  const { kind, days } = value ?? {}
  if (kind === 'daily' || kind === 'weekdays') return { kind }
  if (kind !== 'days' || !Array.isArray(days) || days.length === 0) return null
  return { kind, days: days.map(Number) }
}
