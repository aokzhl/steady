import { addDays, isCalendarDay } from './calendar-day.ts'
import type { SeriesPeriod, SeriesSource } from './derived-id.ts'

// The repeat of a task and the days it gives, the same on every client (spec #141, «Модель повтора»).
// Days are calendar dates without a time zone, so a change to summer time neither skips nor repeats
// one. Pure: no database, no platform. `@steady/task-sync/recurrence` exports it for every client.

/**
 * How often a task repeats; `days` are the days of the week from 1, Monday, in order, at least one.
 * `weekly` is once a week on any day of it: such an occurrence is of a week, not of a day.
 */
export type Repeat =
  | { kind: 'daily' }
  | { kind: 'weekdays' }
  | { kind: 'days'; days: readonly number[] }
  | { kind: 'weekly' }

export type RepeatKind = Repeat['kind']

/**
 * What the rule gives from a day on, until the next segment. The planned time is one for every
 * occurrence of the segment, in minutes since midnight.
 */
export type RuleSegment = {
  from: string
  /** Null gives nothing: the series ended, pauses, or repeats as only a later version knows. */
  repeat: Repeat | null
  time: number | null
  /**
   * The series ended with the occurrence of the day `from`, or of the week it is in: that one stays, as
   * a one-off task. Only the last segment has it.
   */
  last?: SeriesPeriod
  /** The segment as a later version wrote it, which this one keeps. */
  unread?: Readonly<Record<string, unknown>>
}

/** The rule of a repeating task: its segments by their days. The first one begins the series. */
export type Recurrence = readonly RuleSegment[]

/** The choices of «Повтор» in their order; null is «Не повторять». */
export const repeatChoices: readonly (RepeatKind | null)[] = [
  null,
  'daily',
  'weekdays',
  'days',
  'weekly',
]

export function repeatLabel(kind: RepeatKind | null): string {
  if (kind === null) return 'Не повторять'
  return {
    daily: 'Каждый день',
    weekdays: 'По будням',
    days: 'По дням недели',
    weekly: 'Раз в неделю',
  }[kind]
}

const onWeekDays = [
  ...['понедельникам', 'вторникам', 'средам', 'четвергам', 'пятницам', 'субботам', 'воскресеньям'],
]

/** How a task repeats in a card of the Assistant: «по понедельникам», «по вторникам и четвергам», «каждый день». */
export function repeatWords(repeat: Repeat): string {
  if (repeat.kind === 'daily') return 'каждый день'
  if (repeat.kind === 'weekdays') return 'по будням'
  if (repeat.kind === 'weekly') return 'раз в неделю'
  const days = [...new Set(repeat.days)].sort((a, b) => a - b).map((day) => onWeekDays[day - 1]!)
  const last = days.pop()!
  return 'по ' + (days.length > 0 ? `${days.join(', ')} и ${last}` : last)
}

/** What «Раз в неделю» means, for a client to tell once it is chosen. */
export const weeklyNote = 'Одно дело на неделю пн–вс. День можно выбрать позже внутри недели.'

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

/** The Monday of the week `day` is in. */
export const mondayOf = (day: string): string => addDays(day, 1 - weekDay(day))

function gives(repeat: Repeat | null, day: string): boolean {
  if (repeat === null || repeat.kind === 'weekly') return false
  if (repeat.kind === 'daily') return true
  if (repeat.kind === 'weekdays') return weekDay(day) <= 5
  return repeat.days.includes(weekDay(day))
}

/** The segment `day` is in; none before the series begins. */
const segmentOf = (rule: Recurrence, day: string) => rule.filter(({ from }) => from <= day).at(-1)

/** The segments with a day in the week of `monday` that give it, in order. */
const segmentsOfWeek = (rule: Recurrence, monday: string) =>
  rule.filter(({ from, repeat, last }, index) => {
    const next = rule[index + 1]?.from
    const within = from <= addDays(monday, 6) && (next === undefined || next > monday)
    return within && (repeat?.kind === 'weekly' || last === 'week')
  })

/** How the rule repeats on `day`, whether it gives that day or not; null for nothing. */
export const repeatOn = (rule: Recurrence, day: string): Repeat | null =>
  segmentOf(rule, day)?.repeat ?? null

/** The day a series begins on, whether the rule gives it or not. */
export const seriesStart = (rule: Recurrence): string => rule[0]?.from ?? ''

/** Whether the rule gives an occurrence on `day`; the one of a week is on none. */
export const givesDay = (rule: Recurrence, day: string): boolean => gives(repeatOn(rule, day), day)

/**
 * Whether the rule gives the occurrence of `source`. A week has one as soon as the rule asks for it on
 * any of its days: a series begun in the middle of a week has the one of this week.
 */
export const givesSource = (rule: Recurrence, { period, on }: SeriesSource): boolean =>
  period === 'day' ? givesDay(rule, on) : segmentsOfWeek(rule, on).some(({ repeat }) => repeat)

/**
 * The repeat and the planned time of the occurrence of `source`; `unread` when a later version wrote
 * them. Where nothing is given any more, what is done or moved there keeps the time it had: Focus takes no time
 * without an occurrence.
 */
export function ruleOn(
  rule: Recurrence,
  { period, on }: SeriesSource,
): Pick<RuleSegment, 'repeat' | 'time' | 'unread'> {
  // A week that is not of the rule any more has the last segment of its days.
  const segment =
    period === 'day'
      ? segmentOf(rule, on)
      : (segmentsOfWeek(rule, on).at(-1) ?? segmentOf(rule, addDays(on, 6)))
  if (!segment) return { repeat: null, time: null }
  const { repeat, last, unread } = segment
  if (repeat || last || unread) return segment
  const before = rule
    .slice(0, rule.indexOf(segment))
    .filter((each) => each.repeat)
    .at(-1)
  return { repeat: null, time: before?.time ?? null }
}

/** What the first day of the series has an occurrence of: the day itself, or its week. */
export function firstSource(rule: Recurrence): SeriesSource | null {
  const [first] = rule
  if (!first) return null
  return first.repeat?.kind === 'weekly' || first.last === 'week'
    ? { period: 'week', on: mondayOf(first.from) }
    : { period: 'day', on: first.from }
}

/** The occurrence a series ended with, which stays as a one-off task; null while it goes on. */
export function lastSource(rule: Recurrence): SeriesSource | null {
  const { from, last } = rule.at(-1) ?? {}
  if (!from || !last) return null
  return { period: last, on: last === 'week' ? mondayOf(from) : from }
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
 * The first day, or week, the rule gives from `from` on that is not among `except`; null if there is
 * none. Each week of the last segment gives one, so it looks through no more weeks than `except` can
 * fill.
 */
export function nextGiven(
  rule: Recurrence,
  period: SeriesPeriod,
  from: string,
  except: ReadonlySet<string> = new Set(),
): string | null {
  const last = rule.at(-1)
  if (!last) return null
  const [begun, step] = period === 'day' ? [(day: string) => day, 1] : [mondayOf, 7]
  const start = seriesStart(rule)
  const first = begun(from < start ? start : from)
  const end = addDays(first > last.from ? first : last.from, 7 * (except.size + 1))
  for (let on = first; on <= end; on = addDays(on, step))
    if (givesSource(rule, { period, on }) && !except.has(on)) return on
  return null
}

/**
 * The day a change of the series from the occurrence of `source` begins on: the day of it, or the first
 * day of its week the rule asks for it on. So the days of an earlier rule in this week stay.
 */
export function changeStart(rule: Recurrence, { period, on }: SeriesSource): string {
  const [first] = period === 'week' ? segmentsOfWeek(rule, on) : []
  const from = first?.from ?? seriesStart(rule)
  return from > on ? from : on
}

/** The segments with the ones that go on as the one before them did left out. */
const joined = (rule: Recurrence): Recurrence =>
  rule.filter(({ repeat, time }, index) => {
    const before = rule[index - 1]
    return !(before && repeat && time === before.time && sameRepeat(repeat, before.repeat))
  })

/** The segments that begin after the change of the series from the occurrence of `source`. */
const segmentsAfter = (rule: Recurrence, source: SeriesSource) =>
  rule.filter(({ from }) => from > changeStart(rule, source))

/**
 * The rule with only its last segment ending the series: Focus takes no other. An end the series went on after
 * gives its occurrence as the days around it do, so that a task still to do does not go with it: the
 * segment repeats for this day, or for this week, alone.
 */
const withOneEnd = (rule: Recurrence): Recurrence =>
  rule.flatMap((segment, index): RuleSegment[] => {
    const next = rule[index + 1]
    if (!segment.last || !next) return [segment]
    const { from, time, last } = segment
    const over = last === 'week' ? addDays(mondayOf(from), 7) : addDays(from, 1)
    return [
      { from, repeat: { kind: last === 'week' ? 'weekly' : 'daily' }, time },
      ...(over < next.from ? [{ from: over, repeat: null, time: null }] : []),
    ]
  })

/**
 * The text of a rule as Focus takes it: one an earlier version left with an end in the middle is written anew,
 * see `withOneEnd`. Any other text stays as it is.
 */
export function soundRule(text: string): string {
  const rule = readRule(text)
  const isSound = !rule || !rule.slice(0, -1).some(({ last }) => last)
  return isSound ? text : storedRule(joined(withOneEnd(rule)))
}

/**
 * The rule changed from the occurrence of `source` on (#166): what it gave before stays, the later
 * changes go. A repeat of null ends the series with this occurrence. Another time alone does not begin a
 * series again that ends or pauses later: that stays, with what comes after it.
 */
export function changedRule(
  rule: Recurrence,
  source: SeriesSource,
  { repeat, time }: Pick<RuleSegment, 'repeat' | 'time'>,
): Recurrence {
  const from = changeStart(rule, source)
  const after = segmentsAfter(rule, source)
  const stop = after.findIndex((segment) => segment.repeat === null)
  const sameRepeats = repeat !== null && sameRepeat(repeat, ruleOn(rule, source).repeat)
  return joined(
    withOneEnd([
      ...rule.filter((segment) => segment.from < from),
      { from, repeat, time, ...(repeat ? {} : { last: source.period }) },
      ...(sameRepeats && stop >= 0 ? after.slice(stop) : []),
    ]),
  )
}

/**
 * Whether `changed`, made of `rule` from the occurrence of `source` on, takes away a later change that
 * was not there in `known`, which the user saw: another device made it since.
 */
export function dropsUnseen(
  changed: Recurrence,
  rule: Recurrence,
  source: SeriesSource,
  known: Recurrence | null,
): boolean {
  const has = (segments: Recurrence, segment: RuleSegment) =>
    segments.some((each) => storedRule([each]) === storedRule([segment]))
  return segmentsAfter(rule, source).some(
    (segment) => !has(changed, segment) && !has(known ?? [], segment),
  )
}

/**
 * The rule of a series that ended and repeats again from `day` on, but not before its last occurrence;
 * nothing is given in between.
 */
export function resumedRule(
  rule: Recurrence,
  day: string,
  { repeat, time }: Pick<RuleSegment, 'repeat' | 'time'>,
): Recurrence {
  const end = rule.at(-1)?.from ?? day
  return joined(
    withOneEnd([
      ...rule.slice(0, -1),
      ...(day > end ? [{ from: end, repeat: null, time: null }] : []),
      { from: day > end ? day : end, repeat, time },
    ]),
  )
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
 * checks its form (`focus/task_changes/recurrence.py`).
 */
export function storedRule(rule: Recurrence): string {
  return JSON.stringify(
    rule.map(
      ({ from, repeat, time, last, unread }) =>
        unread ?? {
          from,
          ...(repeat ? writtenRepeat(repeat) : { kind: 'none' }),
          ...(time !== null ? { time } : {}),
          ...(last ? { last } : {}),
        },
    ),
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
    const { from, time, kind, last } = segment ?? {}
    if (typeof from !== 'string' || !isCalendarDay(from)) return []
    const repeat = readRepeat(segment)
    return [
      {
        from,
        repeat,
        time: typeof time === 'number' ? time : null,
        ...(kind === 'none' && (last === 'day' || last === 'week') ? { last } : {}),
        ...(repeat === null && kind !== 'none' ? { unread: segment } : {}),
      },
    ]
  })
}

export function readRepeat(value: Record<string, unknown> | null): Repeat | null {
  const { kind, days } = value ?? {}
  if (kind === 'daily' || kind === 'weekdays' || kind === 'weekly') return { kind }
  if (kind !== 'days' || !Array.isArray(days) || days.length === 0) return null
  return { kind, days: days.map(Number) }
}
