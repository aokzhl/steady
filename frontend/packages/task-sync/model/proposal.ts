import { addDays, isCalendarDay } from './calendar-day.ts'
import { proposalId } from './derived-id.ts'
import { chosenProjectProblem, type ProjectListItem } from './project.ts'
import type {
  AcceptedDeletion,
  AcceptedEdits,
  AcceptedSubtasks,
  AskedDeletion,
  AskedEdits,
  AskedSubtasks,
  EditsApplied,
  ProposedDeletion,
  ProposedEdits,
  ProposedSubtasks,
  SubtasksAdded,
  TasksDeleted,
} from './proposed-edits.ts'
import type {
  AskedSettings,
  AskedTimer,
  PlanValues,
  ProposedSettings,
  ProposedTimer,
  SettingsValues,
} from './proposed-tools.ts'
import {
  assertRepeat,
  givenDays,
  mondayOf,
  newRule,
  nextGiven,
  weekDay,
  weekDays,
  type Repeat,
} from './recurrence.ts'
import { plannedFor } from './series.ts'
import { newDraft, type TaskDraft } from './task-draft.ts'
import { dayLabel, parsePlannedTime, taskRowMeta, weekLabel } from './task-row.ts'
import { normalTitle, titleProblem } from './task-title.ts'

// The Proposals of the Assistant: what a card offers to change and what the user decided about it (ADR-0016). The
// values are as the function of the model has them, so what it gets back needs no other form. Pure: no
// database, no platform. `@steady/task-sync/proposal` exports it for every client.

export { proposalId }
export * from './proposed-edits.ts'
export * from './proposed-tools.ts'

/** The most tasks one Proposal has, as the service describes the function (`functions.py`). */
export const mostProposed = 50

/** A new task as the model proposes it, or as the user has corrected it. */
export type ProposedTask = {
  title: string
  /** `YYYY-MM-DD`; null is «Без даты». A repeat begins on it. */
  day: string | null
  /** `HH:MM`, only with a day. */
  time: string | null
  /** The id of the project; null is «Входящие». */
  project: string | null
  /** The ids of the labels. */
  labels: readonly string[]
  repeat: Repeat | null
  /** The titles of the subtasks. */
  subtasks: readonly string[]
}

export type NewTasks = { kind: 'create'; tasks: readonly ProposedTask[] }

/** What a function of the model proposes to change. */
export type AskedChange =
  | NewTasks
  | AskedEdits
  | AskedSubtasks
  | AskedDeletion
  | AskedTimer
  | AskedSettings

/** The same with what this device knows of it, as its card shows it. */
export type ProposedChange =
  | NewTasks
  | ProposedEdits
  | ProposedSubtasks
  | ProposedDeletion
  | ProposedTimer
  | ProposedSettings

/** Whether a change is of a time tool or of the settings: it has no parts to choose and changes no tasks. */
export const isOfTools = <Change extends { kind: string }>(
  change: Change,
): change is Extract<Change, { kind: 'timer' | 'settings' }> =>
  change.kind === 'timer' || change.kind === 'settings'

/** A change by its kind, as its card shows it. */
export type ShownChanges = {
  [Kind in ProposedChange['kind']]: Extract<ProposedChange, { kind: Kind }>
}

/**
 * The tasks the user left chosen, as they corrected them. `index` is the place of a task among all the proposed
 * ones: another device that applies the same Proposal makes the same rows.
 */
export type AcceptedTasks = {
  kind: 'create'
  tasks: readonly (ProposedTask & { index: number })[]
}

/** What the user applies of it. A tool and the settings have nothing to correct: they are applied as the card showed them. */
export type AcceptedChange =
  | AcceptedTasks
  | AcceptedEdits
  | AcceptedSubtasks
  | AcceptedDeletion
  | { kind: 'timer' }
  | { kind: 'settings' }

/** A task that a Proposal has created. */
export type CreatedTask = Omit<ProposedTask, 'subtasks'> & {
  id: string
  subtasks: readonly { id: string; title: string }[]
}

/** What was done with a time tool. */
export type AppliedTimer = Pick<ProposedTimer, 'action' | 'tool' | 'task' | 'title' | 'project'> & {
  plan: PlanValues | null
}

/** What the model is told of the decision. */
export type ProposalResult =
  | { status: 'applied'; tasks: readonly CreatedTask[] }
  | EditsApplied
  | SubtasksAdded
  | TasksDeleted
  | { status: 'applied'; timer: AppliedTimer }
  | { status: 'applied'; settings: SettingsValues }
  /** Nothing was changed. The user has declined it, or written the next message instead of deciding. */
  | { status: 'cancelled'; closed_by_message: boolean }

/**
 * What is known of a Proposal: it waits for the user (`pending`, without a result, also after «Отменить»), or
 * they have decided. `isTold` is whether the service of the Assistant has heard of it as it is in `version`,
 * which changes with each decision.
 */
export type ProposalState = {
  result: ProposalResult | null
  version: number
  isTold: boolean
}

export type ProposalStatus = 'pending' | ProposalResult['status']

export const proposalStatus = ({ result }: Pick<ProposalState, 'result'>): ProposalStatus =>
  result?.status ?? 'pending'

/**
 * The answer of a command: what the Proposal is now, or why nothing was changed, for the user. `stale` is when what
 * the card shows has changed since: it has to be read anew before it can be applied.
 */
export type ProposalAnswer = { state: ProposalState } | { problem: string } | { stale: string }

/** Why «Отменить» does not take away tasks the user has worked with since. */
export const proposalChangedProblem = 'Эти задачи уже изменили. Ненужные удалите в списке.'

/** What a task can get, for the check of what the model proposes. */
export type ProposalCatalog = {
  projects: readonly Pick<ProjectListItem, 'id' | 'archived' | 'delivery'>[]
  labels: readonly { id: string }[]
}

/** What is wrong in a task, by its fields; empty for a valid one. */
function taskProblems(task: ProposedTask, { projects, labels }: ProposalCatalog) {
  const { title, day, time, project, repeat, subtasks } = task
  const problems: [field: string, problem: string | null][] = [
    ['title', titleProblem(title)],
    ['day', day !== null && !isCalendarDay(day) ? 'Такого дня нет.' : null],
    ['day', day === null && repeat ? 'Повтору нужен первый день.' : null],
    ['time', time !== null && parsePlannedTime(time) === null ? 'Такого времени нет.' : null],
    ['time', time !== null && day === null ? 'Время без дня не бывает.' : null],
    ['project', chosenProjectProblem(project, projects)],
    ['repeat', repeat && repeatProblem(repeat)],
    ...task.labels.map((label): [string, string | null] => [
      'labels',
      labels.some(({ id }) => id === label) ? null : `Метки ${label} нет.`,
    ]),
    ...subtasks.map((subtask): [string, string | null] => ['subtasks', titleProblem(subtask)]),
  ]
  return problems.flatMap(([field, problem]) => (problem ? [`${field}: ${problem}`] : []))
}

function repeatProblem(repeat: Repeat): string | null {
  try {
    assertRepeat(repeat)
    return null
  } catch (error) {
    return (error as Error).message
  }
}

/** What is wrong in the proposed tasks, for the model to correct; empty for a valid one. */
export const changeProblems = ({ tasks }: NewTasks, catalog: ProposalCatalog): string[] =>
  tasks.flatMap((task, index) =>
    taskProblems(task, catalog).map((problem) => `tasks[${index}].${problem}`),
  )

/** The first day the repeat of a task gives from its day on: the model may name any day before it. */
function firstDay({ day, repeat }: Pick<ProposedTask, 'day' | 'repeat'>) {
  if (day === null || !repeat || repeat.kind === 'weekly') return day
  return nextGiven(newRule(day, repeat, null), 'day', day) ?? day
}

/** Valid tasks as their card shows them and as they will be created. */
export const readChange = ({ kind, tasks }: NewTasks): NewTasks => ({
  kind,
  tasks: tasks.map((task) => ({
    ...task,
    title: normalTitle(task.title),
    day: firstDay(task),
    labels: [...new Set(task.labels)],
    subtasks: task.subtasks.map(normalTitle),
  })),
})

/** The task to create for a proposed one. */
export function draftOf(task: ProposedTask, today: string): TaskDraft {
  const { title, day, time, project, labels, repeat, subtasks } = task
  return {
    ...newDraft('inbox', today),
    ...{ title, day, project, labels, repeat },
    plannedTime: time === null ? null : parsePlannedTime(time),
    children: subtasks.map((subtask, index) => ({
      ...{ id: String(index), title: subtask, note: null, labels: [] },
    })),
  }
}

/** The day of a task with its time as a card shows it: «Завтра, 10:00», «Эта неделя», «Без даты». */
export function proposedDayLabel(
  { day, time, repeat }: Pick<ProposedTask, 'day' | 'time' | 'repeat'>,
  today: string,
): string {
  const minutes = time === null ? null : parsePlannedTime(time)
  const planned = plannedFor({ day, plannedTime: minutes, repeat })
  if (planned.series)
    return weekLabel(planned.series.on, today) + (time === null ? '' : ', ' + time)
  return (
    taskRowMeta({ ...planned, today, minutes, completed: false }).schedule ?? dayLabel(null, today)
  )
}

/** The days of the week the menu of a card names, from Monday. */
const offeredWeekDays = [1, 3, 5]

/**
 * The days the menu of a card offers: today, tomorrow and the next Monday, Wednesday and Friday after it, or
 * «Без даты». A repeating task takes only days its rule gives, and one of a week the week it begins in.
 */
export function proposedDays(
  repeat: Repeat | null,
  today: string,
): { label: string; day: string | null }[] {
  if (repeat?.kind === 'weekly')
    return [today, addDays(mondayOf(today), 7)].map((day) => ({
      ...{ day, label: weekLabel(mondayOf(day), today) },
    }))
  if (repeat)
    return givenDays(newRule(today, repeat, null), today, addDays(today, 28))
      .slice(0, 4)
      .map((day) => ({ day, label: dayLabel(day, today) }))
  const tomorrow = addDays(today, 1)
  const named = Array.from({ length: 7 }, (_, index) => addDays(tomorrow, index + 1)).flatMap(
    (day) => {
      const { label } = weekDays[weekDay(day) - 1]!
      return offeredWeekDays.includes(weekDay(day))
        ? [{ day, label: label[0]!.toUpperCase() + label.slice(1) }]
        : []
    },
  )
  return [
    { day: today, label: 'Сегодня' },
    { day: tomorrow, label: 'Завтра' },
    ...named,
    { day: null, label: 'Без даты' },
  ]
}

const onWeekDays = [
  ...['понедельникам', 'вторникам', 'средам', 'четвергам', 'пятницам', 'субботам', 'воскресеньям'],
]

/** How a proposed task repeats: «по понедельникам», «по вторникам и четвергам», «каждый день». */
export function repeatWords(repeat: Repeat): string {
  if (repeat.kind === 'daily') return 'каждый день'
  if (repeat.kind === 'weekdays') return 'по будням'
  if (repeat.kind === 'weekly') return 'раз в неделю'
  const days = [...new Set(repeat.days)].sort((a, b) => a - b).map((day) => onWeekDays[day - 1]!)
  const last = days.pop()!
  return 'по ' + (days.length > 0 ? `${days.join(', ')} и ${last}` : last)
}
