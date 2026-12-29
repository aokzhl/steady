import { taskReference } from './asked-tasks.ts'
import { addDays, isCalendarDay } from './calendar-day.ts'
import { awaitsChoice } from './delivery-note.ts'
import { labelGone } from './label.ts'
import { chosenProjectProblem, type ProjectListItem } from './project.ts'
import { mondayOf, sameRepeat, type Repeat } from './recurrence.ts'
import { repeatOf } from './series.ts'
import { isArchived, isDeleted, type TaskListItem } from './task-lists.ts'
import { normalNote, notePlainText, noteProblem } from './task-note.ts'
import { priorityLabel, type TaskPriority } from './task-priority.ts'
import {
  noChildrenProblem,
  ownOfParentProblem,
  projectArchivedProblem,
  seriesDayProblem,
  skipProblem,
  taskNotAcceptedProblem,
  weekDayProblem,
} from './task-refusal.ts'
import { dayLabel, formatPlannedTime, parsePlannedTime, weekLabel } from './task-row.ts'
import { normalTitle, titleProblem } from './task-title.ts'

// The Proposals of the Assistant that change tasks which are there already: their values, their subtasks and their
// deletion (#338). A card shows what this device has read of a task, never what the model has called it, and is
// applied only over the same. Pure: no database, no platform. `@steady/task-sync/proposal` exports it for every client.

export type TaskMark = 'open' | 'done' | 'skipped'

/** What a card goes by of a task, for one occurrence of it, as the functions of the model have the values. */
export type TaskValues = {
  title: string
  /** `YYYY-MM-DD`; null is «Без даты», and for a week that its day is not chosen. */
  day: string | null
  /** `HH:MM`. */
  time: string | null
  mark: TaskMark
  /** The id of the project; null is «Входящие». */
  project: string | null
  priority: TaskPriority | null
  /** The ids of the labels, in the order of the sidebar. */
  labels: readonly string[]
  note: string | null
  repeat: Repeat | null
  /** The Monday of the week an occurrence «Раз в неделю» is of. */
  week: string | null
  /** What is done with the task goes for its subtasks too, or beside them. */
  subtasks: readonly { title: string; mark: TaskMark; note: string | null }[]
}

/** New values of a task; what is not there stays as it is. */
export type TaskEdit = {
  title?: string
  day?: string | null
  time?: string | null
  mark?: TaskMark
  project?: string | null
  priority?: TaskPriority | null
  add_labels?: readonly string[]
  remove_labels?: readonly string[]
  note?: string | null
  /** A text to put under the note there is. */
  add_to_note?: string
}

/** What the model asks to change. It names an occurrence as `taskReference` does. */
export type AskedEdits = {
  kind: 'edit'
  tasks: readonly { task: string; edit: TaskEdit }[]
}
export type AskedSubtasks = { kind: 'subtasks'; task: string; titles: readonly string[] }
export type AskedDeletion = { kind: 'delete'; tasks: readonly string[] }

/** A task in a card. */
export type CardTask = {
  /** Its name for the model: with the day or the week, unless the change is of the whole series. */
  task: string
  title: string
  /** The title of the task a subtask belongs to. */
  parent: string | null
  /** The task as the card shows it, before the change; null when another device has applied it. */
  before: TaskValues | null
  /** The moment of its mark, which «Отменить» brings back with it. */
  markedAt: string | null
  /** Why nothing can be done with it, for the user; it is not chosen then. */
  problem: string | null
}
export type EditedTask = CardTask & {
  /** What changes now. */
  edit: TaskEdit
  /** What the model has asked, also what is so already. */
  asked: TaskEdit
}

export type ProposedEdits = { kind: 'edit'; tasks: readonly EditedTask[] }
export type ProposedSubtasks = { kind: 'subtasks'; parent: CardTask; titles: readonly string[] }
export type ProposedDeletion = {
  kind: 'delete'
  tasks: readonly CardTask[]
  /** When this device has applied it. */
  deletedAt?: string
}

/** What the user applies: the names of the tasks they left chosen, with the days they have corrected. */
export type AcceptedEdits = {
  kind: 'edit'
  tasks: readonly { task: string; day?: string | null | undefined }[]
}
/** `index` is the place of a subtask among all the proposed ones, as in `AcceptedTasks`. */
export type AcceptedSubtasks = {
  kind: 'subtasks'
  subtasks: readonly { index: number; title: string }[]
}
export type AcceptedDeletion = {
  kind: 'delete'
  tasks: readonly string[]
  /** Whether the user has agreed to stop the session of one of them, see `TaskSpace.deleteTask`. */
  stopSession: boolean
}

/** What the model is told: the title is the one the task has now, beside it are the new values alone. */
export type ChangedTask = Omit<TaskEdit, 'title'> & { id: string; title: string }
export type EditsApplied = { status: 'applied'; changed: readonly ChangedTask[] }
export type SubtasksAdded = {
  status: 'applied'
  parent: { id: string; title: string }
  added: readonly { id: string; title: string }[]
}
export type TasksDeleted = {
  status: 'applied'
  deleted: readonly { id: string; title: string }[]
}

/** Why the card is not applied: a task is not as it shows it. */
export const tasksStaleProblem = 'Задачи уже изменились'
/** Why «Отменить» does not put the old values over the ones a task has got since. */
export const tasksChangedProblem = 'Эти задачи уже изменили. Отменить нельзя.'
/** The same for subtasks, which it would take away for good. */
export const subtasksChangedProblem = 'Эти подзадачи уже изменили. Ненужные удалите в задаче.'
/** Why another device does not take it back: only the one that has applied it knows what was there. */
export const undoElsewhereProblem = 'Отменить можно на том устройстве, где это применили.'
export const goneProblem = 'Задачи больше нет.'
const alreadyProblem = 'Уже так.'
/** The longest part of a note the model gets, in characters. */
export const longestReadNote = 20_000
const cutNoteProblem =
  'Заметка длиннее, чем прочитал Ассистент: замена стёрла бы её конец. Её можно только дополнить.'
/** For the model, when nothing of what it asks is left to do. */
export const allAlreadyProblem = 'Всё уже так, менять нечего.'
const seriesTimeProblem = 'Время у повтора одно на все дни, для одного дня его не изменить.'

type Known = {
  item: TaskListItem
  note: string | null
  /** The notes of its subtasks, in their order. */
  childNotes: readonly (string | null)[]
}
type Catalog = {
  projects: readonly Pick<ProjectListItem, 'id' | 'archived' | 'delivery'>[]
  labels: readonly { id: string }[]
}

const markOf = ({ completed, skipped }: TaskListItem): TaskMark =>
  completed ? 'done' : skipped ? 'skipped' : 'open'

function valuesOf({ item, note, childNotes }: Known): TaskValues {
  const { title, scheduledOn: day, plannedTime, project, priority, labels, series } = item
  return {
    ...{ title, day, time: plannedTime === null ? null : formatPlannedTime(plannedTime) },
    ...{ mark: markOf(item), project: project?.id ?? null, priority },
    ...{ labels: labels.map(({ id }) => id), note, repeat: repeatOf(item) },
    week: series?.period === 'week' ? series.on : null,
    subtasks: item.children.map((child, index) => ({
      ...{ title: child.title, mark: markOf(child), note: childNotes[index] ?? null },
    })),
  }
}

/** The values of a task with a change. */
export function editedValues(values: TaskValues, edit: TaskEdit): TaskValues {
  const { add_labels: added = [], remove_labels: removed = [], add_to_note: text, ...rest } = edit
  const kept = values.labels.filter((label) => !removed.includes(label))
  const note = rest.note === undefined ? values.note : rest.note
  return {
    ...{ ...values, ...rest },
    labels: [...kept, ...added.filter((label) => !kept.includes(label))],
    note: text === undefined ? note : [note, text].filter(Boolean).join('\n\n'),
  }
}

/** The groups of values a change is of: the ones Focus keeps under one revision change together (ADR-0012). */
function valuesIn(edit: TaskEdit): (keyof TaskValues)[] {
  const has = (...names: (keyof TaskEdit)[]) => names.some((name) => edit[name] !== undefined)
  return [
    ...(has('title') ? (['title'] as const) : []),
    ...(has('day', 'time') ? (['day', 'time'] as const) : []),
    ...(has('mark') ? (['mark'] as const) : []),
    ...(has('project') ? (['project'] as const) : []),
    ...(has('priority') ? (['priority'] as const) : []),
    ...(has('add_labels', 'remove_labels') ? (['labels'] as const) : []),
    ...(has('note', 'add_to_note') ? (['note'] as const) : []),
  ]
}

const sameValue = (a: TaskValues, b: TaskValues, name: keyof TaskValues) => {
  if (name === 'repeat') return sameRepeat(a.repeat, b.repeat)
  if (name === 'labels')
    return JSON.stringify([...a.labels].sort()) === JSON.stringify([...b.labels].sort())
  return name === 'subtasks'
    ? JSON.stringify(a.subtasks) === JSON.stringify(b.subtasks)
    : a[name] === b[name]
}
const sameValues = (a: TaskValues, b: TaskValues, names: readonly (keyof TaskValues)[]) =>
  names.every((name) => sameValue(a, b, name))

/** What each row of a card tells of a task, whatever it changes. */
const shownValues = ['title', 'day', 'time', 'mark', 'project', 'repeat', 'week'] as const
/** The ones of one day of a series, which go on with the calendar. */
const valuesOfDay: readonly (keyof TaskValues)[] = ['day', 'mark', 'week']

type Task = Pick<EditedTask, 'before'> & { edit?: TaskEdit }

/** Whether a task is still as its card shows it: what the row tells and what changes. */
export function isAsShown(change: 'edit' | 'subtasks' | 'delete', task: Task, now: Known | null) {
  const { before, edit = {} } = task
  if (!before || !now || isDeleted(now.item)) return false
  const values = valuesOf(now)
  if (change === 'edit') return sameValues(before, values, [...shownValues, ...valuesIn(edit)])
  const names: (keyof TaskValues)[] =
    change === 'subtasks'
      ? ['title', 'mark', 'repeat', 'subtasks']
      : (Object.keys(before) as (keyof TaskValues)[])
  /** The subtasks as far as they matter: a new one goes beside them, and each day of a series has marks of its own. */
  const within = (each: TaskValues): TaskValues => ({
    ...each,
    subtasks: each.subtasks.map(({ title, mark, note }) => ({
      title,
      mark: change === 'subtasks' || before.repeat !== null ? 'open' : mark,
      note: change === 'subtasks' ? null : note,
    })),
  })
  // It is of all the days of a series.
  return sameValues(
    within(before),
    within(values),
    names.filter((name) => before.repeat === null || !valuesOfDay.includes(name)),
  )
}

/**
 * Whether only the day of an occurrence changes, and the time it shows then is of the rule: of a series, also of the
 * last occurrence of one that ended, which shows none while it has no date.
 */
export const isDayAlone = ({ day, time }: TaskEdit, { item }: Pick<Known, 'item'>) =>
  day !== undefined && time === undefined && (item.series ?? item.ended) !== null

/** Whether a task still has what the change `edit` has left. */
export function isAsLeft({ before, edit = {} }: Task, now: Known) {
  if (!before) return false
  const names = valuesIn(edit).filter((name) => name !== 'time' || !isDayAlone(edit, now))
  return sameValues(editedValues(before, edit), valuesOf(now), names)
}

/** `edit` without what is so already. */
function changing(edit: TaskEdit, known: Known): TaskEdit {
  const now = valuesOf(known)
  const { add_labels: added = [], remove_labels: removed = [], ...rest } = edit
  const adds = added.filter((label) => !now.labels.includes(label))
  const removes = removed.filter((label) => now.labels.includes(label))
  const isNew = ([name, value]: [string, unknown]) =>
    name === 'add_to_note' || value !== now[name as keyof TaskValues]
  return {
    ...(Object.fromEntries(Object.entries(rest).filter(isNew)) as TaskEdit),
    ...(adds.length > 0 && { add_labels: adds }),
    ...(removes.length > 0 && { remove_labels: removes }),
  }
}

/** What the model asks, as it will be kept. A one-off task without a date has no time either. */
function readEdit(edit: TaskEdit, { item }: Known): TaskEdit {
  const { title, note, add_to_note: added } = edit
  return {
    ...edit,
    ...(title !== undefined && { title: normalTitle(title) }),
    ...(edit.day === null && !item.series && { time: null }),
    ...(note !== undefined && { note: normalNote(note) }),
    ...(added !== undefined && { add_to_note: added.trim() }),
  }
}

/** Why a task takes no changes at all; null when it does. */
export function lockedProblem(
  { item }: Known,
  change: 'edit' | 'subtasks' | 'delete',
): string | null {
  if (isDeleted(item)) return 'Задача уже удалена.'
  if (isArchived(item)) return projectArchivedProblem
  // Focus has refused its creation, or keeps another decision about it.
  const { delivery } = item
  const isRefused = delivery.state === 'rejected' && delivery.group === undefined
  if (isRefused) return taskNotAcceptedProblem
  return change === 'subtasks' && item.parent ? noChildrenProblem : null
}

type Problem = { name: string; problem: string }

/** What is wrong in the new values, by their names; empty for valid ones. */
function valueProblems(edit: TaskEdit, now: Known, { projects, labels }: Catalog): Problem[] {
  const { item, note } = now
  const { title, day, time, mark, project, add_to_note: added } = edit
  const after = editedValues(valuesOf(now), edit)
  const isOfParent = [day, time, project, edit.priority].some((value) => value !== undefined)
  const isWeek = item.series?.period === 'week'
  const isCut = edit.note !== undefined && (note?.length ?? 0) > longestReadNote
  const problems: [name: string, problem: string | null | false | undefined | 0][] = [
    ['task', item.parent !== null && isOfParent && ownOfParentProblem],
    ['title', title !== undefined && titleProblem(title)],
    ['day', day && !isCalendarDay(day) ? 'Такого дня нет.' : null],
    ['day', day === null && item.series?.period === 'day' && seriesDayProblem],
    ['day', day && isWeek && mondayOf(day) !== item.series!.on ? weekDayProblem + '.' : null],
    ['time', time && parsePlannedTime(time) === null ? 'Такого времени нет.' : null],
    ['time', time !== undefined && item.series ? seriesTimeProblem : null],
    ['time', time && after.day === null ? 'Время без дня не бывает.' : null],
    ['project', project !== undefined && chosenProjectProblem(project, projects)],
    ['mark', mark === 'skipped' && (!isWeek || item.parent !== null) && skipProblem],
    ['mark', mark !== undefined && awaitsChoice(item.delivery) && taskNotAcceptedProblem],
    ['note', noteProblem(after.note)],
    ['note', isCut && cutNoteProblem],
    ['note', edit.note !== undefined && added !== undefined && 'Назови note или add_to_note.'],
    ...(edit.add_labels ?? []).map((label): [string, string | null] => [
      'add_labels',
      labels.some(({ id }) => id === label) ? null : `Метки ${label} нет.`,
    ]),
  ]
  return problems.flatMap(([name, problem]) => (problem ? [{ name, problem }] : []))
}

const cardTask = (now: Known, task: string): CardTask => ({
  ...{ task, title: now.item.title, parent: now.item.parent?.title ?? null, problem: null },
  ...{ before: valuesOf(now), markedAt: now.item.completedAt },
})
/** A task another device has done something with: what was there before is not known here. */
export const elsewhere = ({ id: task, title }: { id: string; title: string }): CardTask => ({
  ...{ task, title, parent: null, before: null, markedAt: null, problem: null },
})

/** A task as its card shows it now; one that is gone stays as it was known. */
export function readCardTask(
  change: 'subtasks' | 'delete',
  known: CardTask | null,
  now: Known | null,
): CardTask | null {
  if (!now) return known && { ...known, problem: goneProblem }
  // The whole series, whatever day of it the model has named.
  return { ...cardTask(now, now.item.taskId), problem: lockedProblem(now, change) }
}

export function readEditedTask(
  { asked, known }: { asked: TaskEdit; known: EditedTask | null },
  now: Known | null,
  catalog: Catalog,
): EditedTask | null {
  if (!now) return known && { ...known, problem: goneProblem }
  const { add_labels: adds, ...others } = readEdit(asked, now)
  // One deleted since is not given, as in `createTask`.
  const there = adds?.filter((label) => catalog.labels.some(({ id }) => id === label)) ?? []
  const edit = changing({ ...others, ...(there.length > 0 && { add_labels: there }) }, now)
  const isEmpty = Object.keys(edit).length === 0
  const problem =
    lockedProblem(now, 'edit') ??
    editProblem(edit, now, catalog) ??
    (isEmpty ? (there.length < (adds?.length ?? 0) ? labelGone : alreadyProblem) : null)
  return { ...cardTask(now, taskReference(now.item)), problem, edit, asked }
}

/** Why a change cannot be made, for the user; null when it can. */
export const editProblem = (edit: TaskEdit, now: Known, catalog: Catalog): string | null =>
  valueProblems(edit, now, catalog)[0]?.problem ?? null

/** What is wrong in what the model asks of a task, for it to correct; empty for a valid one. */
export function editProblems(asked: TaskEdit, now: Known, catalog: Catalog): string[] {
  const locked = lockedProblem(now, 'edit')
  if (locked) return [locked]
  return valueProblems(readEdit(asked, now), now, catalog).map(
    ({ name, problem }) => `${name}: ${problem}`,
  )
}

/** Whether nothing of what is asked is left to do. */
export const isAlreadySo = (asked: TaskEdit, now: Known) =>
  Object.keys(changing(readEdit(asked, now), now)).length === 0

/** Two changes of the same occurrence as one; null when they are of the same value. */
export function joinedEdits(a: TaskEdit, b: TaskEdit): TaskEdit | null {
  return Object.keys(b).some((name) => name in a) ? null : { ...a, ...b }
}

/**
 * The values of a series that all its days share. Two of its days in one Proposal cannot have different ones.
 */
export const sharedValues = (edit: TaskEdit) => {
  const { day: _day, time: _time, mark: _mark, ...shared } = edit
  return JSON.stringify(Object.entries(shared).sort(([a], [b]) => a.localeCompare(b)))
}
/** Whether a change of one day of a series is of all its days, which the card tells. */
export const isOfSeries = ({ before, edit }: EditedTask) =>
  before?.repeat != null && sharedValues(edit) !== '[]'

/** The change with the day the user has chosen in the card. */
export function withChosenDay(
  { edit, asked, before }: Pick<EditedTask, 'edit' | 'asked' | 'before'>,
  day: string | null | undefined,
): TaskEdit {
  if (day === undefined || edit.day === undefined) return edit
  if (day === null) return { ...edit, day, ...(before?.repeat == null && { time: null }) }
  const { time, ...others } = edit
  // The time went only with the date, and comes back with a day.
  const isKept = time === undefined || (time === null && asked.time !== null)
  return { ...others, day, ...(!isKept && { time }) }
}

/** What a card of changes is: only days and times are a move. */
export const isMove = ({ tasks }: ProposedEdits) =>
  tasks.every(({ edit }) => {
    const names = Object.keys(edit)
    return names.every((name) => name === 'day' || name === 'time')
  })

/** The day of a task with its time in a card: «Завтра, 10:00», «Эта неделя», «Без даты». */
export function plannedLabel(
  { day, time, week }: Pick<TaskValues, 'day' | 'time' | 'week'>,
  today: string,
): string {
  const shown = day === null && week !== null ? weekLabel(week, today) : dayLabel(day, today)
  return time === null ? shown : `${shown}, ${time}`
}

/** The days the card offers for a task: of its week for one of a week, and always one for a day of a series. */
export function offeredDays(
  { repeat, week }: Pick<TaskValues, 'repeat' | 'week'>,
  today: string,
  days: readonly { label: string; day: string | null }[],
): readonly { label: string; day: string | null }[] {
  if (week === null) return days.filter(({ day }) => day !== null || repeat === null)
  const all = Array.from({ length: 7 }, (_, index) => addDays(week, index))
  const left = all.filter((day) => day >= today)
  return [
    ...(left.length > 0 ? left : all).map((day) => ({ day, label: dayLabel(day, today) })),
    { day: null, label: 'День не выбран' },
  ]
}

const markNames: Record<TaskMark, string> = {
  open: 'Не выполнено',
  done: 'Выполнено',
  skipped: 'Неделя пропущена',
}

/** How a card names a project and a label by its id. */
export type CatalogNames = {
  project: (project: string | null) => string
  label: (label: string) => string
}

/** «Было → стало» of what a card changes besides the title and the day; `before` is null when it is not known. */
export function editRows(
  { edit, before }: Pick<EditedTask, 'edit' | 'before'>,
  names: CatalogNames,
): { label: string; before: string | null; after: string }[] {
  const { mark, project, priority, note, add_to_note: added } = edit
  const { add_labels: adds = [], remove_labels: removes = [] } = edit
  const labels = (ids: readonly string[]) => ids.map(names.label).join(', ') || 'Нет'
  const text = (value: string | null) => (value === null ? 'Нет' : notePlainText(value))
  const row = <T>(label: string, was: T | undefined, value: T, tell: (value: T) => string) => ({
    ...{ label, before: was === undefined ? null : tell(was), after: tell(value) },
  })
  return [
    ...(mark ? [row('Отметка', before?.mark, mark, (value) => markNames[value])] : []),
    ...(project !== undefined ? [row('Проект', before?.project, project, names.project)] : []),
    ...(priority !== undefined
      ? [row('Приоритет', before?.priority, priority, priorityLabel)]
      : []),
    ...(before && adds.length + removes.length > 0
      ? [row('Метки', before.labels, editedValues(before, edit).labels, labels)]
      : []),
    ...(!before && adds.length > 0 ? [row('Новые метки', undefined, adds, labels)] : []),
    ...(!before && removes.length > 0 ? [row('Сняты метки', undefined, removes, labels)] : []),
    ...(note !== undefined ? [row('Заметка', before?.note, note, text)] : []),
    ...(added !== undefined ? [row('В заметку', undefined, added, text)] : []),
  ]
}

/** What another device has applied, as the service tells it. */
export const editedElsewhere = ({ changed }: EditsApplied): ProposedEdits => ({
  kind: 'edit',
  tasks: changed.map(({ id, title, ...edit }) => ({
    ...{ ...elsewhere({ id, title }), edit, asked: edit },
  })),
})
