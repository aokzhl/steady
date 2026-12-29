import { addDays, isCalendarDay } from './calendar-day.ts'
import type { SeriesSource } from './derived-id.ts'
import { lockedProblem } from './proposed-edits.ts'
import {
  assertRepeat,
  changedRule,
  givesDay,
  givesSource,
  mondayOf,
  newRule,
  nextGiven,
  repeatOn,
  repeatWords,
  ruleOn,
  sameRepeat,
  seriesStart,
  storedRule,
  weekDay,
  weekDays,
  type Recurrence,
  type RuleSegment,
  type Repeat,
} from './recurrence.ts'
import { until } from './series.ts'
import type { TaskListItem } from './task-lists.ts'
import { endedSeriesProblem, ownOfParentProblem, unknownRepeatProblem } from './task-refusal.ts'
import { dayAndMonth, formatPlannedTime, parsePlannedTime, weekLabel } from './task-row.ts'

// The Proposal of the Assistant that changes how a task repeats (#339): another rule from a day on, the end of a
// series, or the beginning of one. What was before that day stays, and so does what is done, skipped or moved. Pure:
// no database, no platform. `@steady/task-sync/proposal` exports it for every client.

/** What the model asks. It names an occurrence as `taskReference` does. */
export type AskedRepeat = {
  kind: 'repeat'
  task: string
  /** The new repeat; null leaves it as it is, for another time alone, and where the series ends. */
  repeat: Repeat | null
  ends: boolean
  /** The first day of the new rule, or the first one without the series; null leaves it to Steady. */
  from: string | null
  /** `HH:MM`, null to take it away; undefined leaves it as it is. */
  time: string | null | undefined
}

export type ProposedRepeat = {
  kind: 'repeat'
  /** The id of the task. */
  task: string
  title: string
  /** The id of the project; null is «Входящие». */
  project: string | null
  turn: 'starts' | 'changes' | 'ends'
  /** The day the new rule holds from, or the first one without the series. */
  from: string
  /** The occurrence a series ends with that is still to do, with its day: it stays as a one-off task. */
  last: (SeriesSource & { day: string | null }) | null
  /** The later changes of the rule that go with this one, which replaces them. */
  dropped: readonly Pick<RuleSegment, 'from' | 'repeat'>[]
  /** How the task repeats from then on; null is not at all. */
  repeat: Repeat | null
  /** `HH:MM`. */
  time: string | null
  /** What is so until then; null when another device has applied it. */
  before: { repeat: Repeat | null; time: string | null } | null
  /** The text of the whole rule the card is over; null for a one-off task. */
  rule: string | null
  /** The day, the time and the mark of a task that is a one-off one now; null for a series. */
  oneOff: Pick<TaskListItem, 'scheduledOn' | 'plannedTime' | 'completed'> | null
  asked: AskedRepeat
  /** Why nothing can be done, for the user. */
  problem: string | null
  /** What this device has left, for «Отменить». */
  left?: LeftRepeat
}

/** What the change of a repeat has left: the text of the rule, and the row of an occurrence if that has changed too. */
export type LeftRepeat = {
  rule: string | null
  occurrence: { id: string; before: OwnSchedule; after: OwnSchedule } | null
}
export type OwnSchedule = { scheduled_on: string | null; planned_time: number | null }

/** What the model is told: `repeat` null is the end of the series, and `from_day` the first day without it. */
export type RepeatApplied = {
  status: 'applied'
  repeated: {
    id: string
    title: string
    repeat: Repeat | null
    from_day: string
    time: string | null
  }
}

export const repeatStaleProblem = 'Задача уже изменилась'
/** Why «Отменить» does not put the old rule over another one. */
export const repeatChangedProblem = 'Повтор уже изменили. Отменить нельзя.'
/** Why the first days of a series do not go with it. */
export const repeatUsedProblem = 'По этому повтору уже есть отметки или время. Отменить нельзя.'
const alreadyProblem = 'Повтор уже такой.'
const endedProblem = 'Повтор уже закончен.'
const notBegunProblem = 'Повтор начинается позже: до его первого дня правило не действует.'
const oneOffProblem = 'Задача и так не повторяется.'
const pastProblem = 'Прошлые дни не меняются: нужен сегодняшний день или позже.'
const nothingBeforeProblem =
  'До этого дня у повтора нет ни одного дня. Можно назвать день позже или удалить задачу.'
const doneProblem = 'Задача уже выполнена. Можно предложить новую, с повтором.'
const nothingAskedProblem = 'Не сказано, как повторять: нужен repeat, time или ends.'

type Problem = { problem: string }

/** The task the model asks of, as it is now. */
export type AskedTask = {
  /** The occurrence it has named, and the one that stands for the task. */
  named: TaskListItem
  current: TaskListItem
  /** Another occurrence by what it is of; null for one that is not there. */
  read: (source: SeriesSource) => Promise<TaskListItem | null>
}

/** Whether an occurrence is still to do: neither marked, nor skipped, nor over. */
const isToDo = (item: TaskListItem, today: string) =>
  !item.completed && !item.skipped && until(item) >= today

/** What the rule has on `day`: the day itself, or for a rule of weeks the first whole week from it on. */
function sourceFrom(rule: Recurrence, day: string): SeriesSource {
  const from = day < seriesStart(rule) ? seriesStart(rule) : day
  if (repeatOn(rule, from)?.kind !== 'weekly') return { period: 'day', on: from }
  const monday = mondayOf(from)
  // The week the series begins in is a whole one for it.
  if (monday === from || from === seriesStart(rule)) return { period: 'week', on: monday }
  return sourceFrom(rule, addDays(monday, 7))
}

/** The last day or week from `today` on that the rule gives before `day`; null without one. */
function lastGivenBefore(rule: Recurrence, day: string, today: string): SeriesSource | null {
  for (let on = addDays(day, -1); on >= today; on = addDays(on, -1)) {
    if (givesDay(rule, on)) return { period: 'day', on }
    const week: SeriesSource = { period: 'week', on: mondayOf(on) }
    if (givesSource(rule, week)) return week
  }
  return null
}

/** The first day and the first week the rule gives from `day` on; none once the series has ended. */
const givenFrom = (rule: Recurrence, day: string) =>
  (['day', 'week'] as const).flatMap((period) => nextGiven(rule, period, day) ?? [])

/** An occurrence of a series as the last one: by what it is of, with the day it has. */
const asLast = (item: TaskListItem, { period, on }: SeriesSource) => ({
  ...{ period, on, day: item.scheduledOn },
})
/** The first day without a series that ends with `last`, which may have been moved to a later one. */
function dayAfter({ period, on, day }: ReturnType<typeof asLast>) {
  const end = addDays(on, period === 'week' ? 6 : 0)
  return addDays(day !== null && day > end ? day : end, 1)
}

/**
 * How a series ends. Without a day it ends as with «Не повторять»: with the occurrence `named`, or the current one if
 * that is over. From a day on it ends with the last one before it, `last`, if that is still to do; one that is done,
 * skipped or missed stays what it is, and the series only gives no more.
 */
async function endOf(
  rule: Recurrence,
  asked: string | null,
  { named, current, read }: AskedTask,
  today: string,
): Promise<Pick<ProposedRepeat, 'from' | 'last'> | Problem> {
  if (asked === null) {
    const given = (['day', 'week'] as const).flatMap((period): SeriesSource[] => {
      const on = nextGiven(rule, period, today)
      return on === null ? [] : [{ period, on }]
    })
    if (given.length === 0) return { problem: endedProblem }
    // The one that stands for the task may be the end of the series, with others before it.
    const next = given.sort((a, b) => a.on.localeCompare(b.on))[0]!
    const items = [named, current, await read(next)]
    const item = items.find((each) => each?.series && isToDo(each, today))
    if (!item?.series) return { problem: endedProblem }
    const last = asLast(item, item.series)
    return { from: dayAfter(last), last }
  }
  const { on: from } = sourceFrom(rule, asked)
  if (givenFrom(rule, from).length === 0) return { problem: endedProblem }
  if (!givenFrom(rule, seriesStart(rule)).some((on) => on < from))
    return { problem: nothingBeforeProblem }
  const last = lastGivenBefore(rule, from, today)
  const item = last && (await read(last))
  return { from, last: item && isToDo(item, today) ? asLast(item, last) : null }
}

/** The rule that gives nothing from `from` on. The occurrences before it stay as they are, none of them as a one-off task. */
export const stoppedRule = (rule: Recurrence, from: string): Recurrence => [
  ...rule.filter((segment) => segment.from < from),
  { from, repeat: null, time: null },
]

/** The occurrence a change of the rule begins with. */
export const sourceOfChange = (rule: Recurrence, { from }: Pick<ProposedRepeat, 'from'>) =>
  sourceFrom(rule, from)

const minutesOf = (time: string | null) => (time === null ? null : parsePlannedTime(time))
const timeOf = (minutes: number | null) => (minutes === null ? null : formatPlannedTime(minutes))

const hasSegment = (rule: Recurrence, segment: RuleSegment) =>
  rule.some((each) => storedRule([each]) === storedRule([segment]))

function changeOf(
  rule: Recurrence,
  { repeat, time, from: asked }: AskedRepeat,
  today: string,
): Pick<ProposedRepeat, 'from' | 'repeat' | 'time' | 'before' | 'dropped'> | Problem {
  if (asked !== null && asked < seriesStart(rule)) return { problem: notBegunProblem }
  const source = sourceFrom(rule, asked ?? today)
  const { repeat: current, time: minutes, unread } = ruleOn(rule, source)
  if (unread) return { problem: unknownRepeatProblem }
  const next = repeat ?? current
  if (next === null) return { problem: endedSeriesProblem }
  const planned = time === undefined ? minutes : minutesOf(time)
  const changed = changedRule(rule, source, { repeat: next, time: planned })
  if (storedRule(changed) === storedRule(rule)) return { problem: alreadyProblem }
  return {
    ...{ from: source.on < seriesStart(rule) ? seriesStart(rule) : source.on },
    ...{ repeat: next, time: timeOf(planned) },
    before: { repeat: current, time: timeOf(minutes) },
    dropped: rule
      .filter((segment) => segment.from > source.on && !hasSegment(changed, segment))
      .map(({ from, repeat: later }) => ({ from, repeat: later })),
  }
}

/** How a one-off task begins to repeat: on the first day the rule gives from its own day on, or from today. */
function startOf(
  item: TaskListItem,
  { repeat, time, from: asked }: AskedRepeat,
  today: string,
): Pick<ProposedRepeat, 'from' | 'repeat' | 'time' | 'before'> | Problem {
  if (repeat === null) return { problem: nothingAskedProblem }
  if (item.completed && !item.ended) return { problem: doneProblem }
  const own = asked ?? item.scheduledOn ?? today
  const end = item.ended?.rule.at(-1)?.from ?? today
  const from = [own, today, end].reduce((a, b) => (a > b ? a : b))
  const first =
    repeat.kind === 'weekly' ? from : nextGiven(newRule(from, repeat, null), 'day', from)!
  const before = timeOf(item.plannedTime)
  return {
    from: first,
    repeat,
    time: time === undefined ? before : time,
    before: { repeat: null, time: before },
  }
}

function askedProblem({ repeat, ends, from, time }: AskedRepeat, today: string): string | null {
  if (ends && repeat) return 'Назови repeat или ends, а не оба.'
  if (ends && time !== undefined) return 'У конца повтора нет времени.'
  if (!ends && !repeat && time === undefined) return nothingAskedProblem
  if (from !== null && !isCalendarDay(from)) return 'Такого дня нет.'
  if (time && parsePlannedTime(time) === null) return 'Такого времени нет.'
  if (from !== null && from < today) return pastProblem
  try {
    if (repeat) assertRepeat(repeat)
  } catch (error) {
    return (error as Error).message
  }
  return null
}

/** What the card shows over the task as it is now, or why there is nothing to propose. */
export async function planRepeat(
  asked: AskedRepeat,
  task: AskedTask,
  today: string,
): Promise<ProposedRepeat | Problem> {
  const { current } = task
  const locked = current.parent
    ? ownOfParentProblem
    : lockedProblem({ item: current, note: null, childNotes: [] }, 'edit')
  const problem = locked ?? askedProblem(asked, today)
  if (problem !== null) return { problem }
  const { taskId, title, series, ended, scheduledOn, plannedTime, completed } = current
  const rule = (series ?? ended)?.rule ?? null
  // One that ends later is a series until then, though its last occurrence stands for the task.
  const isSeries = rule !== null && (series !== null || givenFrom(rule, today).length > 0)
  const card = {
    ...{ kind: 'repeat' as const, task: taskId, title, project: current.project?.id ?? null },
    ...{ last: null, dropped: [], asked, problem: null, rule: rule && storedRule(rule) },
    oneOff: isSeries ? null : { scheduledOn, plannedTime, completed },
  }
  if (!isSeries) {
    if (asked.ends) return { problem: oneOffProblem }
    const start = startOf(current, asked, today)
    return 'problem' in start ? start : { ...card, ...start, turn: 'starts' }
  }
  if (!asked.ends) {
    const change = changeOf(rule, asked, today)
    return 'problem' in change ? change : { ...card, ...change, turn: 'changes' }
  }
  const end = await endOf(rule, asked.from, task, today)
  if ('problem' in end) return end
  // What it was until then, also where nothing is given on the very day.
  const { repeat, time } = ruleOn(rule, end.last ?? { period: 'day', on: addDays(end.from, -1) })
  const before = { repeat, time: timeOf(time) }
  return { ...card, ...end, turn: 'ends', repeat: null, time: null, before }
}

/** Whether a card is over what there is now. */
export const isRepeatAsShown = (shown: ProposedRepeat, now: ProposedRepeat) => {
  const told = ({ left: _left, ...card }: ProposedRepeat) => JSON.stringify(card)
  return told(shown) === told(now)
}

/** What the model is told of the applied card. */
export const repeatedOf = ({ task: id, title, repeat, from, time }: ProposedRepeat) => ({
  ...{ id, title, repeat, from_day: from, time },
})

/** What another device has applied, as the service tells it. */
export const repeatElsewhere = (
  { repeated }: RepeatApplied,
  asked: AskedRepeat,
): ProposedRepeat => {
  const { id: task, title, repeat, from_day: from, time } = repeated
  return {
    ...{ kind: 'repeat', task, title, project: null, turn: repeat ? 'changes' : 'ends', from },
    ...{
      last: null,
      repeat,
      time,
      before: null,
      rule: null,
      oneOff: null,
      asked,
      problem: null,
      dropped: [],
    },
  }
}

const capital = (text: string) => text[0]!.toUpperCase() + text.slice(1)

/** «Сегодня, 20 нояб.», «Понедельник, 23 нояб.»: a day with its name, which tells whether a rule gives it. */
export function namedDay(day: string, today: string) {
  const name = day === today ? 'сегодня' : weekDays[weekDay(day) - 1]!.label
  return `${capital(name)}, ${dayAndMonth(day, today)}`
}

const lastLabel = ({ on, day }: NonNullable<ProposedRepeat['last']>, today: string) =>
  day === null ? weekLabel(on, today) : namedDay(day, today)

/** «По вторникам с 11 янв.», «конец повтора»: a later change that another rule replaces. */
const droppedLabel = ({ from, repeat }: ProposedRepeat['dropped'][number], today: string) =>
  repeat ? `${repeatWords(repeat)} с ${dayAndMonth(from, today)}` : 'конец повтора'

/** «Было → стало» of the card: the repeat, the time if it changes, and the day it is so from. */
export function repeatRows(
  { turn, repeat, time, before, from, last, dropped }: ProposedRepeat,
  today: string,
): { label: string; before: string | null; after: string }[] {
  const named = (value: Repeat | null) => (value ? capital(repeatWords(value)) : 'Не повторяется')
  const clock = (value: string | null) => value ?? 'Без времени'
  const isSame = before !== null && sameRepeat(before.repeat, repeat)
  const timeChanges = turn !== 'ends' && before !== null && before.time !== time
  return [
    {
      ...{ label: 'Повтор', after: named(repeat) },
      before: before === null || isSame ? null : named(before.repeat),
    },
    ...(timeChanges ? [{ label: 'Время', before: clock(before.time), after: clock(time) }] : []),
    { label: 'С какого дня', before: null, after: namedDay(from, today) },
    ...(dropped.length > 0
      ? [
          {
            ...{ label: 'Отменится', before: null },
            after: capital(dropped.map((each) => droppedLabel(each, today)).join(', ')),
          },
        ]
      : []),
    // The day before is not always the last one, and it is a task of its own from then on.
    ...(last ? [{ label: 'Последний раз', before: null, after: lastLabel(last, today) }] : []),
  ]
}
