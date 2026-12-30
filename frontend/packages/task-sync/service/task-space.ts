import type { CommonPowerSyncDatabase, Transaction } from '@powersync/common'

import { addDays, deviceTimeZone, isCalendarDay, localDay } from '../model/calendar-day.ts'
import { firstLoadOf, type FirstLoad } from '../model/first-load.ts'
import {
  countedDays,
  isArchived,
  isDeleted,
  compareListed,
  asListItem,
  isListContext,
  listCounts,
  listDays,
  listItems,
  listProject,
  seriesDays,
  type ListContext,
  type ListedOccurrence,
  type ListDays,
  type TaskListItem,
} from '../model/task-lists.ts'
import {
  activeSessionProblem,
  chosenProjectProblem,
  type ProjectColor,
  type ProjectListItem,
  type TaskProject,
} from '../model/project.ts'
import { assertProjectColor, compareCreated, validProjectName } from '../model/project-values.ts'
import { awaitsChoice } from '../model/delivery-note.ts'
import {
  childOccurrenceId,
  childPlace,
  labelLinkId,
  occurrenceId,
  occurrencePlace,
  profileId,
  type NewTaskIds,
} from '../model/derived-id.ts'
import {
  hasLabel,
  labelGone,
  labelNamed,
  labelNameProblem,
  takesLinks,
  type DeletedLabel,
  type LabelListItem,
  type TaskLabel,
} from '../model/label.ts'
import { noFilter, workingFilter, type ListFilter } from '../model/list-filter.ts'
import {
  assertRepeat,
  changedRule,
  mondayOf,
  newRule,
  resumedRule,
  ruleOn,
  sameRepeat,
  storedRule,
  type Recurrence,
} from '../model/recurrence.ts'
import {
  computedChild,
  computedOccurrence,
  currentOccurrence,
  deletedSubtasks,
  isOfWeek,
  isChosen,
  isShown,
  longestPeriod,
  occurrencesBetween,
  undatedWeek,
  until,
  withoutLast,
  withSubtasks,
  type Series,
  type SeriesPlace,
  type SeriesSubtask,
} from '../model/series.ts'
import type { PeriodTasks } from '../model/calendar.ts'
import type { CreatedTask } from '../model/proposal.ts'
import { changesPlan, planValues, withPlanValues, type ThemePort } from '../model/proposed-tools.ts'
import { createRecords, type SpaceRequest, type SpaceSnapshot } from '../model/space-snapshot.ts'
import { normalProfileName, profileNameProblem, type Profile } from '../model/profile.ts'
import { validLine } from '../model/text-line.ts'
import {
  readDraft,
  storedDraft,
  withTypedChild,
  type DraftChild,
  type StoredDraft,
  type TaskDraft,
} from '../model/task-draft.ts'
import { notePlainText, validNote } from '../model/task-note.ts'
import { assertPriority, type TaskPriority } from '../model/task-priority.ts'
import {
  findTasks,
  searchKey,
  type SearchedText,
  type SearchResults,
  type TaskSearch,
} from '../model/task-search.ts'
import {
  endedSeriesProblem,
  movedElsewhereProblem,
  movedMeanwhileProblem,
  noChildrenProblem,
  ownOfParentProblem,
  projectArchivedProblem,
  seriesDayProblem,
  seriesScheduleProblem,
  skipProblem,
  taskDeletedProblem,
  taskDoneProblem,
  taskNotAcceptedProblem,
  unknownRepeatProblem,
  weekDayProblem,
} from '../model/task-refusal.ts'
import {
  isOutsideWeek,
  moveOf,
  type BasedOn,
  type MovedOccurrence,
  type TaskSchedule,
} from '../model/task-schedule.ts'
import { hasOpen, isOpen, ofParent, pathLabel, restoreProblem } from '../model/subtask.ts'
import type { TaskDelivery, TaskDetails, TaskOccurrence } from '../model/task-schema.ts'
import type { StoredValue, SyncedTableName } from '../model/task-tables.ts'
import { formatPlannedTime } from '../model/task-row.ts'
import { validTitle } from '../model/task-title.ts'
import {
  daysInAnyZone,
  reportDays,
  timeReport,
  type ReportRequest,
  type TimeReport,
} from '../model/time-report.ts'
import {
  type ResultsQueue,
  type TimeResult,
  type TimeResultRow,
  type TimeResultsFilter,
} from '../model/time-results.ts'
import {
  sessionOwnerProblem,
  sessionSkipProblem,
  type ActiveSession,
  type OverRestart,
  type SessionOwner,
} from '../model/time-session.ts'
import { readView, storedView, type StoredView, type ViewState } from '../model/view-state.ts'
import { insertResult, resultsQuery } from './time-results.ts'
import { effectivePlan, storedPlan, type PomodoroPlan } from '../model/pomodoro.ts'
import {
  assertPlan,
  pomodoroSettingsQuery,
  readPomodoroSettings,
  storeGeneralPlan,
  type PomodoroSettings,
} from './pomodoro-settings.ts'
import { readTaskReference } from '../model/asked-tasks.ts'
import { openAssistantReads, type AssistantReads, type TaskRange } from './assistant-reads.ts'
import { openProposals, type ProposalCommands } from './proposals.ts'
import type { SpaceWrites } from './decisions.ts'
import { openTimeTools, readSession, type After, type SessionCommands } from './time-tools.ts'

export type Values = Record<string, StoredValue>

/** The task and what of its rule the selected occurrence of a series is of, in `view_state`. */
type StoredPlace = {
  occurrence_task: string | null
  occurrence_period: string | null
  occurrence_day: string | null
  occurrence_child: string | null
  occurrence_parent: string | null
}

/** The tables a space writes: the synced ones, the local place of the user and their draft. */
type WrittenTable = SyncedTableName | 'view_state' | 'task_draft'

/** Inserts a row of `table` with `values` as its columns. */
export async function insertRow(tx: Transaction, table: WrittenTable, values: Values) {
  const columns = Object.keys(values)
  await tx.execute(
    `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`,
    columns.map((column) => values[column] ?? null),
  )
}

/** Writes `values` into the row `rowId` of `table`. */
export async function updateRow(
  tx: Transaction,
  table: WrittenTable,
  rowId: string,
  values: Values,
) {
  const columns = Object.keys(values)
  await tx.execute(
    `UPDATE ${table} SET ${columns.map((column) => column + ' = ?').join(', ')} WHERE id = ?`,
    [...columns.map((column) => values[column] ?? null), rowId],
  )
}

/** A change of one group of fields of a row (ADR-0012). */
export type GroupChange = {
  table: SyncedTableName
  rowId: string
  group: string
  values: Values
  /**
   * Whether a change over one Focus did not accept joins its local side; otherwise it is
   * refused. Only the account keeps changes Focus did not accept.
   */
  joinUnaccepted: boolean
  /**
   * Whether it goes to Focus in the place of one that was not accepted, made on what Focus holds: for a value
   * the user settles by giving another one, without a choice between the two.
   */
  replacesUnaccepted?: boolean
  /**
   * The revision of the group the user began the change on; without it, the one this device holds
   * now. The guest has no revisions.
   */
  basedOn?: number | undefined
  /**
   * The columns of a row every device computes until one of them changes it, as an occurrence of a
   * series: without a row, the change creates it with them. Nothing is written if it changes nothing.
   */
  computed?: Values | null
  /** As for `remove`: with this operation of the same transaction or not at all. The row exists. */
  onlyWith?: string | null
}

/**
 * How a space writes its rows, inside the writing transaction of a command. The account records
 * an operation for Focus with each write; the guest writes the rows as they are.
 */
export type ChangeWriter = {
  insert(tx: Transaction, table: SyncedTableName, values: Values): Promise<void>
  /**
   * Changes a group of a row; setting the values the row already shows records nothing. Returns the
   * operation recorded for Focus; null without one.
   */
  change(tx: Transaction, change: GroupChange): Promise<string | null>
  /**
   * Removes a row for good with everything the space keeps about it; a missing one is none. With the
   * operation `onlyWith` of the same transaction Focus removes it only if it applies that one.
   */
  remove(
    tx: Transaction,
    table: SyncedTableName,
    rowId: string,
    onlyWith?: string | null,
  ): Promise<void>
}

/**
 * A listed row: an occurrence with the moment its task was created, and the occurrence of the parent
 * if it is of a subtask.
 */
export type ListedRow = {
  id: string
  task_id: string
  created_at: string | null
  parent_occurrence_id: string | null
  /** 1 for a repeating task itself, without a day; its `id` is the one of the task. */
  of_series: number
  /** The task a subtask belongs to, in the rows of `Listing.subtasks` alone. */
  parent_id?: string | null
}

type PeriodDays = { from: string; through: string }

/** The occurrences of one-off tasks a list needs, and the repeating tasks. */
type Listed = { tasks: ListedOccurrence[]; series: Series<ListedOccurrence>[] }

/**
 * Rows with what shows around them: the parents of the subtasks among them, the occurrences the subtasks
 * of the others have with a row, and the subtasks of the repeating tasks as tasks, of which the device
 * computes the other occurrences.
 */
type Family<Row> = { rows: Row[]; parents: Row[]; children: Row[]; subtasks: Row[] }

/**
 * Whether the items have the `note` of their task. It may be long and no list shows it, so only the
 * details read it.
 */
export type ItemFields = { note: boolean }

/** A project as this device shows it, with how far its changes got. */
export type ListedProject = Pick<ProjectListItem, 'delivery' | 'revisions'> & {
  project: TaskProject
}
/** A label as this device shows it, also a deleted one, which no task and no client shows. */
export type ListedLabel = Pick<LabelListItem, 'delivery' | 'revisions'> & {
  label: TaskLabel
  deleted: boolean
}

/** The projects and the labels of the space, with the tasks that have the labels. */
export type Catalog = {
  /** Every project by its id. */
  projects: ReadonlyMap<string, ListedProject>
  /** The labels that are not deleted, in order. */
  labels: readonly ListedLabel[]
  /** The labels of a task by its id, in the same order. */
  labelsOf: (task: string) => readonly TaskLabel[]
}

/** The rows a `Catalog` is made of. */
type CatalogRows<EntityRow> = {
  projects: EntityRow[]
  labels: EntityRow[]
  links: { task_id: string; label_id: string }[]
}

/**
 * How a space lists occurrences and how a row reads. The items of `query` have the columns
 * `id`, `task_id`, `parent_occurrence_id`, `period`, `source_on`, `scheduled_on`, `completed`,
 * `created_at`, `deleted_at` and `recurrence` for `where` and `order`. A repeating task is an item
 * itself, with `of_series`, besides its stored occurrences.
 */
export type Listing<Row extends ListedRow, EntityRow> = {
  query: (where: string, order: string, fields?: ItemFields) => string
  /**
   * Selects the subtasks of the tasks whose ids are in a JSON array, deleted or not, as tasks apart from
   * their occurrences, with `parent_id` and the columns of a repeating task in `query`.
   */
  subtasks: (fields?: ItemFields) => string
  /**
   * A condition on an item whose shown values may differ from its stored ones, so a list keeps
   * it whatever its stored day, completion or deletion; false for the guest.
   */
  mayDiffer: string
  /** The ids of the items `mayDiffer` takes, as one more part of a union; nothing for the guest. */
  differing: string
  /**
   * A condition on an item with a subtask that is open, or may show so: a done one still is in the
   * lists of the open ones (Q5 (#136) (а)).
   */
  hasOpenChildren: string
  toOccurrence: (row: Row, catalog: Catalog) => TaskOccurrence
  toDetails: (row: Row, catalog: Catalog) => TaskDetails
  /**
   * Select every project and label of the space, and which task has which label: `task_id` with
   * `label_id`.
   */
  catalog: Record<keyof CatalogRows<EntityRow>, string>
  toProject: (row: EntityRow) => ListedProject
  toLabel: (row: EntityRow) => ListedLabel
  /** Selects `present`: 1 if the space has any task that is not deleted, else 0. */
  anyTask: string
  /** The delivery of a task just created. */
  created: TaskDelivery
  /** Selects the profile of the space; no row while it has no name. */
  profile: string
  toProfile: (row: EntityRow) => Profile
  /** Selects the results of the time tools as `TimeResultRow`. */
  results: string
  toResult: (row: TimeResultRow) => TimeResult
  /**
   * Selects `id`, `title`, `parent_id` and `project_id` of the tasks whose ids are in a JSON array, deleted or not, also
   * the ones whose creation Focus refused.
   */
  reported: string
  /** Selects what the results wait for, `waiting` and `refused`; null for the guest, who sends none. */
  resultsQueue: string | null
  toResultsQueue: (row: { waiting: number; refused: number }) => ResultsQueue
}

/** What `time-tools.ts` and `proposals.ts` do in the open space. */
type PartCommands = SessionCommands & AssistantReads & ProposalCommands

export type TaskSpace = PartCommands & {
  /**
   * Creates a one-off task with its occurrence on `day` (`YYYY-MM-DD`), or without a date with
   * null, in one local transaction. `project` is the id of its project, none by default; an archived
   * one takes no tasks. `labels` are the ids of its labels; the ones
   * deleted meanwhile are left out.
   */
  createTask(input: {
    title: string
    day: string | null
    project?: string | null
    labels?: readonly string[]
  }): Promise<TaskOccurrence>
  /**
   * Adds a subtask to a task (`taskId`) with its occurrence, in one local transaction. It is in the
   * project of the task and planned with it. One level: a subtask has none, and neither has a task
   * that takes no changes, as a deleted one. A client adds what the user types through
   * `createSubtaskKeeper`.
   *
   * A repeating task has it from its current open occurrence on, not in the ones that are over (Q5
   * (#136) (г)), and each occurrence has its own mark of it. The result is the one of the current
   * occurrence. See `newSubtaskNote`.
   */
  addChild(parent: string, input: { title: string }): Promise<TaskOccurrence>
  /**
   * Undoes the creation of a task (`taskId`), whether by `createTask` or from the draft: the task
   * and its occurrence are gone for good, not moved to «Удалённые», with its subtasks and every change
   * made since, on another device too. An account sends the deletion to Focus after the creation if that
   * still waits. Without such a task it does nothing, so it can be repeated. Refused while the session is of
   * it (`sessionOwnerProblem`): its time would be left without the task.
   */
  undoCreation(task: string): Promise<void>
  /**
   * Removes a task (`taskId`) whose creation Focus refused, which only this device has: nothing of
   * it stays, not in «Удалённые» either, and nothing is sent. `awaitsChoice(deliveries.deleted)`
   * tells such a task; any other one is refused. Its subtasks go with it.
   */
  discardRefused(task: string): Promise<void>
  /**
   * Moves a task (`taskId`) to «Удалённые» with the moment of the deletion: every other list, the
   * counts and the calendar leave it out, and its other fields cannot be changed. Its rows stay with
   * the title it had, for its focus history. An account sends the change to Focus with the
   * revision it was made on, so it joins changes of other fields on another device and conflicts
   * with a restoration there. Deleting a deleted task keeps its first moment.
   *
   * The subtasks go with the task and come back with it without changes of their own. One deleted
   * by itself stays in «Удалённые» as it is.
   *
   * Refused while the session is of the task or of a subtask of it (`sessionOwnerProblem`): `isSessionOf`
   * tells when to ask the user. With `stopSession`, once they have confirmed it, the session ends in the same
   * transaction and leaves its time with the title of the task. If that cannot be written, the task stays,
   * and the session is on a pause, `unsaved`. The restoration starts no session.
   */
  deleteTask(task: string, options?: { stopSession?: boolean }): Promise<void>
  /**
   * Brings a deleted task back to its lists exactly as it was; also undoes `deleteTask`. A subtask
   * comes back to its parent, which must not be deleted, see `restoreProblem`.
   */
  restoreTask(task: string): Promise<void>
  /**
   * Marks or unmarks an occurrence at once with the moment of the mark; unmarking clears it. The first
   * mark of a day of a series gives it a row; the other days stay as they are.
   * An account sends the change to Focus with the revision of the completion it was made on.
   * Setting the current value records nothing. A mark of a skipped week takes the skip back.
   *
   * A mark of the occurrence the session is of ends the session with it: both are written, with the time
   * of work, or neither. The mark of any other one, also of its parent, leaves the session alone, and so
   * does unmarking; no result goes with it. Once the day or the week the session began on is over, the
   * mark of the current occurrence of the same task ends it too: the time stays with the one it began on,
   * which gets no mark.
   */
  setCompleted(occurrence: string, completed: boolean): Promise<void>
  /**
   * Skips an occurrence of a week («Раз в неделю»), or takes the skip back: it is neither open nor
   * done, and the next week has its own. A skip and a mark are one choice, so what two devices chose
   * differently is a conflict of the completion. Any other occurrence is refused (`skipProblem`), and so is
   * the one of the session, or of a subtask of it, until the session is stopped (`sessionSkipProblem`).
   */
  setSkipped(occurrence: string, skipped: boolean): Promise<void>
  /**
   * Plans a one-off occurrence for another day or «Без даты», with a time or without one, as one
   * change; the completion, its moment and the focus history stay. It shows at once in the lists of
   * its day; an account sends it to Focus. Over a schedule Focus did not accept, it changes the
   * local side, which stays on this device (ADR-0012).
   *
   * With a `repeat` the task becomes a series from its day on; the occurrence stays with its id and mark
   * as the first one, and so do the marks of its subtasks. «Раз в неделю» leaves the day of the first
   * week open (Q10 (#136)).
   *
   * For an occurrence of a series a new day moves this one alone; a week takes a day of it or none
   * (`weekDayProblem`), a day always has one. A new time or repeat changes the series from this
   * occurrence on (#166): what was before it stays, and so does what is done, skipped or moved. A repeat
   * of null ends the series with this occurrence, which is a one-off task from then on
   * (`TaskOccurrence.ended`). With another repeat it goes on as a series.
   *
   * Returns the occurrence to show instead of this one when the lists leave it out from then on: its day
   * is over or not of the rule, and nothing was done with it. Else null.
   *
   * `basedOn` is `TaskDetails.revisions` from when the user opened «Расписание»: what came from another
   * device since then is a conflict, not overwritten, see `renameTask`. `scheduleToApply` makes both.
   */
  setSchedule(
    occurrence: string,
    schedule: TaskSchedule,
    basedOn?: BasedOn,
  ): Promise<TaskOccurrence | null>
  /**
   * Moves an occurrence from the day `from`, which the user sees it on, to `to`, null for none, and changes
   * nothing else of its schedule: neither its time nor the rule of its series, whatever came for them
   * meanwhile. Only a one-off task loses its time with its date. It is refused where `setSchedule` refuses
   * the day, and if the occurrence is not on `from` any more; a day another device chose and this one does
   * not know yet is a conflict. Returns the move for `undoMove`.
   */
  moveTask(move: Pick<MovedOccurrence, 'occurrence' | 'from' | 'to'>): Promise<MovedOccurrence>
  /**
   * Undoes a move of an occurrence: a new change that returns the day it had before, and the time a
   * one-off task lost with its date. One of a series on the day of its rule follows the rule again. Refused if the occurrence is not on the day of the move
   * any more, such as another device chose. Returns the occurrence to show instead, as `setSchedule`: the
   * rule may have changed with the move or since, and give the day no more. Else null.
   */
  undoMove(moved: MovedOccurrence): Promise<TaskOccurrence | null>
  /**
   * Sets the planned time of an occurrence with a day, in minutes since midnight, or clears it
   * with null. It shows at once; an account sends it to Focus as a change of the schedule. Over a
   * schedule Focus did not accept, it changes the local side, which stays on this device
   * (ADR-0012). Kept for the phone until its «Расписание» chooses the day too (#208).
   */
  setPlannedTime(occurrence: string, minutes: number | null): Promise<void>
  /**
   * Changes the title of a task (`taskId`) to a valid one, see `titleProblem`; an invalid one is
   * refused with what to correct. It shows at once in every list and in the details; an account
   * sends it to Focus with the revision of the title it was made on. Over a title Focus did not
   * accept, it changes the local side, which stays on this device (ADR-0012).
   *
   * `basedOn` is `TaskDetails.revisions.title` from when the user began to type: a title that came
   * from another device since then is a conflict, not overwritten. The same value also serves the
   * next title typed on after a saved one. Without it the title counts as made on the current one.
   */
  renameTask(task: string, title: string, basedOn?: number): Promise<void>
  /** Sets the priority of a task (`taskId`), or clears it with null, as `renameTask` its title. */
  setPriority(task: string, priority: TaskPriority | null): Promise<void>
  /**
   * Changes the note of a task (`taskId`), the same for all its occurrences, or removes it with null
   * or a text of spaces. The text is kept exactly; an invalid one is refused, see `noteProblem`.
   * `basedOn` is `TaskDetails.revisions.note` from when the user began to type, as in `renameTask`.
   * A client saves what the user types through `createNoteKeeper`.
   */
  setNote(task: string, note: string | null, basedOn?: number): Promise<void>
  /**
   * Moves a task (`taskId`) to the project `project` by its id, or to «Без проекта» with null; its
   * schedule and completion stay. An archived project takes no tasks.
   */
  setTaskProject(task: string, project: string | null): Promise<void>
  /**
   * Gives a task (`taskId`) the label `label` by its id, or takes it away, and leaves its other
   * labels as they are, whatever the user saw when they chose. A label that is not there any more is
   * not given: it was deleted meanwhile. See `withTaskLabel` for what to show at once.
   */
  setTaskLabel(task: string, label: string, given: boolean): Promise<void>
  /**
   * Creates a label with a valid name, see `labelNameProblem`, or gives the one that has this name
   * already, whatever its case.
   */
  createLabel(input: { name: string; color?: ProjectColor | null }): Promise<TaskLabel>
  /**
   * Changes the name of a label by its id, as `renameProject` the one of a project; the name of
   * another label is refused whatever its case.
   */
  renameLabel(label: string, name: string, basedOn?: number): Promise<void>
  /**
   * Deletes a label by its id and takes it away from every task, in one transaction; the tasks stay
   * with their completions and notes. Returns what `undoDeleteLabel` takes.
   */
  deleteLabel(label: string): Promise<DeletedLabel>
  /**
   * Brings a deleted label back to the same tasks, also to the ones changed or moved to «Удалённые»
   * since; one that is gone for good stays without it.
   */
  undoDeleteLabel(deleted: DeletedLabel): Promise<void>
  /** Creates a project with a valid name, see `projectNameProblem`. Names may repeat. */
  createProject(input: { name: string; color?: ProjectColor | null }): Promise<TaskProject>
  /**
   * Changes the name of a project by its id, as `renameTask` the title of a task: `basedOn` is
   * `ProjectListItem.revisions.name` from when the user began to type. It works for an archived
   * project too, so a name typed while another device archived it is not lost.
   */
  renameProject(project: string, name: string, basedOn?: number): Promise<void>
  /** Sets the colour of a project, or «Без цвета» with null. */
  setProjectColor(project: string, color: ProjectColor | null): Promise<void>
  /**
   * Moves a project to the archive. Its tasks stay in it with their fields and completions but can
   * only be read; every shared list but «Выполненные» and «Удалённые» leaves them out, see `inList`.
   * Refused with what to do while the session is of a task of it, also on a pause (`activeSessionProblem`).
   */
  archiveProject(project: string): Promise<void>
  /** Brings a project back from the archive with its tasks as they were. */
  restoreProject(project: string): Promise<void>
  /**
   * Calls `listener` with one occurrence for its details, live, whatever list shows it; null once
   * the space has no such occurrence.
   */
  watchTask(
    occurrence: string,
    listener: (details: TaskDetails | null) => void,
    onError?: (error: Error) => void,
  ): () => void
  /**
   * Calls `listener` with the items of «Все» for the local day `today` (`YYYY-MM-DD`), live: the open
   * tasks a session can start for, and the done ones an open subtask keeps there. For a screen with no
   * snapshot of its own, as «Фокус» of the phone. A new day takes a new watch.
   */
  watchOpenTasks(
    today: string,
    listener: (items: TaskListItem[]) => void,
    onError?: (error: Error) => void,
  ): () => void
  /**
   * Finds tasks and subtasks by the words of their title and of the plain text of their note, see
   * `findTasks`. It changes nothing. The first search reads the tasks, the next ones only after a
   * change, so a client asks on each typed character and keeps the last results shown meanwhile.
   * It asks again when `watchSearched` tells of a change.
   */
  searchTasks(search: TaskSearch): Promise<SearchResults>
  /**
   * Calls `listener` after each change, local or synced, of what the search looks through: from then
   * on `searchTasks` finds it.
   */
  watchSearched(listener: () => void, onError?: (error: Error) => void): () => void
  /**
   * Calls `listener` with everything the open screens show, live, as one snapshot of one moment, see
   * `SpaceSnapshot`: a change of anything in it gives one new snapshot. Another request takes a new watch.
   */
  watchSpace(
    request: SpaceRequest,
    listener: (snapshot: SpaceSnapshot) => void,
    onError?: (error: Error) => void,
  ): () => void
  /**
   * Calls `listener` with whether the tasks of the account have reached this device, live; see
   * `FirstLoad`. It tells an empty list from one whose tasks are still to come.
   */
  watchFirstLoad(listener: (load: FirstLoad) => void, onError?: (error: Error) => void): () => void
  /** The place the user left this space at; Today with nothing selected on the first run. */
  readViewState(): Promise<ViewState>
  /** Keeps the named parts of the place the user is at, on this device only. */
  saveViewState(change: Partial<ViewState>): Promise<void>
  /** The unfinished «Новая задача» of this space, null without one. */
  readDraft(): Promise<TaskDraft | null>
  /**
   * Keeps the whole draft on this device, in place of the previous one. Its title is kept as
   * typed, valid or not. A client does not save a form that is still untouched (`sameDraft` with
   * its `newDraft`).
   */
  saveDraft(draft: TaskDraft): Promise<void>
  /** Removes the draft; without one it does nothing. */
  deleteDraft(): Promise<void>
  /**
   * Creates the task of the saved draft and removes the draft in one local transaction, so a
   * failure keeps the draft and creates nothing. Without a saved draft it fails: a repeated
   * command creates no second task.
   */
  createTaskFromDraft(): Promise<TaskOccurrence>
  /**
   * Calls `listener` with the active session of the space, null without one, now and after each change of
   * it, not as its time goes on: `sessionTime` tells that. The end of a stage of a pomodoro is a change,
   * and so is whatever changes `stageEnds`: a reset of the cycle, or a mark or a deletion of its task, also
   * on another device.
   */
  watchSession(
    listener: (session: ActiveSession | null) => void,
    onError?: (error: Error) => void,
  ): () => void
  /**
   * Calls `listener` with the results of the time tools of `filter`, the last ones first, live: the ones
   * of this device at once, whether Focus has them or refused them, and the ones of other devices as
   * they come. A result stays when its task goes.
   */
  watchTimeResults(
    filter: TimeResultsFilter,
    listener: (results: TimeResult[]) => void,
    onError?: (error: Error) => void,
  ): () => void
  /**
   * Calls `listener` with «Отчёт» of a period, now and after each change of the results, the marks or the
   * titles in it, not as the session goes on. `emptyReport` tells why there is nothing in it.
   */
  watchReport(
    request: ReportRequest,
    listener: (report: TimeReport) => void,
    onError?: (error: Error) => void,
  ): () => void
  /**
   * Calls `listener` with what the results of the account wait for: `resultsQueueLabel` tells it, and
   * `sendNow` tries again. Always nothing for a guest.
   */
  watchResultsQueue(
    listener: (queue: ResultsQueue) => void,
    onError?: (error: Error) => void,
  ): () => void
  /**
   * «Повторить»: tries to send what waits at once, without the pause before the next attempt. It neither
   * waits for the attempt nor holds anything up, and what Focus finally refused is not sent again.
   */
  sendNow(): void
  /**
   * Gives a task or a subtask (`taskId`) pomodoro settings of its own, or with null the ones of its parent or
   * the general ones again, see `effectivePlan`. The next pomodoro goes by them, and the session that goes
   * on stays as it is. `basedOn` is `TaskDetails.revisions.pomodoroPlan` from when the user opened them.
   */
  setPomodoroPlan(task: string, plan: PomodoroPlan | null, basedOn?: number): Promise<void>
  /** Changes the general settings of this device for the next pomodoros; the count of the cycle stays. */
  savePomodoroPlan(plan: PomodoroPlan): Promise<void>
  /** Calls `listener` with the settings of the next pomodoros and the count towards the long break. */
  watchPomodoroSettings(
    listener: (settings: PomodoroSettings) => void,
    onError?: (error: Error) => void,
  ): () => void
  /** Calls `listener` with the profile of the space, see `profileLabel` for what to show without a name. */
  watchProfile(listener: (profile: Profile) => void, onError?: (error: Error) => void): () => void
  /**
   * Names the profile, or takes the name away with an empty one. The name of an account goes to its other
   * devices, and the one of a guest stays on this one, also when their tasks move into an account.
   * `basedOn` is `Profile.revision` from when the user began.
   */
  setProfileName(name: string, basedOn?: number): Promise<void>
  /** Changes of this account that Focus has not accepted yet; always 0 for a guest. */
  unsentChanges(): Promise<number>
  /** Ends the commands and watches and closes the file, which keeps everything written. */
  close(): Promise<void>
}

/**
 * How long the end of the first load waits for the lists: they read the rows of the checkpoint a
 * moment after the status reports it, and must not look empty in between.
 */
const listsCatchUp = 200

/** How long the search reads notes at once, in ms, before it lets other work go on. */
const searchSlice = 8

/**
 * Whether a row may be of the last occurrence of a series that ended, which every list may show as a
 * one-off task: `withoutLast` tells it by the rule. A week goes by its Monday, up to six days before the
 * end.
 */
const isLast = (rule: string, sourceOn: string) =>
  `(${rule} LIKE '%"last":%' AND json_extract(${rule}, '$[#-1].from') BETWEEN ${sourceOn} AND date(${sourceOn}, '+6 days'))`

/**
 * Finds by the indexes the items a list may need: the days of a series done over the years, and the ones
 * of its subtasks, are read for no list but the one of the done. With `+` SQLite goes by the moment of the
 * mark, not by the index of the parent, which every own occurrence is under. See `foundParams`.
 */
const isFound = ({ differing }: Pick<Listing<never, never>, 'differing'>) =>
  `i.id IN (SELECT id FROM task_occurrences WHERE period IS NULL AND parent_occurrence_id IS NULL
      UNION ALL SELECT id FROM task_occurrences WHERE period IN ('day', 'week') AND source_on BETWEEN ? AND ?
      UNION ALL SELECT id FROM task_occurrences WHERE scheduled_on BETWEEN ? AND ?
      UNION ALL SELECT id FROM task_occurrences
        WHERE ? AND completed_at >= ? AND completed = 1 AND +parent_occurrence_id IS NULL
      UNION ALL SELECT id FROM task_occurrences
        WHERE ? AND completed_at IS NULL AND completed = 1 AND parent_occurrence_id IS NULL
      UNION ALL SELECT id FROM task_occurrences WHERE period = 'week' AND source_on = ?
      UNION ALL SELECT o.id FROM tasks t JOIN task_occurrences o ON o.task_id = t.id
        WHERE ? AND t.parent_id > '' AND t.deleted_at IS NOT NULL
      UNION ALL SELECT o.id FROM tasks t JOIN task_occurrences o ON o.task_id = t.id
        WHERE t.recurrence > '' AND ${isLast('t.recurrence', 'o.source_on')}
      UNION ALL SELECT id FROM tasks WHERE recurrence > '' ${differing})`

/** Done since a moment, see `ListDays.completed`. */
const isDone = "(? AND i.completed = 1 AND COALESCE(i.completed_at, '') >= ?)"
const doneParams = (since: string | null) => [flag(since !== null), since ?? '']

/** The items a list stores, see `listDays`, and those whose shown values may differ. */
const listCondition = (
  listing: Pick<Listing<never, never>, 'mayDiffer' | 'differing'>,
  isOpen = 'i.completed = 0',
) =>
  `${isFound(listing)} AND (
    (i.recurrence IS NULL AND ((i.deleted_at IS NULL AND i.parent_occurrence_id IS NULL AND ((i.scheduled_on BETWEEN ? AND ?) OR (${isOpen} AND (? OR (? AND i.scheduled_on IS NULL) OR i.scheduled_on < ?)) OR ${isDone})) OR (? AND i.deleted_at IS NOT NULL)))
    OR (i.recurrence IS NOT NULL AND (i.period IS NULL OR i.source_on BETWEEN ? AND ? OR i.scheduled_on BETWEEN ? AND ? OR ${isDone} OR i.source_on = ? OR ${isLast('i.recurrence', 'i.source_on')}))
    OR ${listing.mayDiffer})`
/** Items whose `column` is among the ids of a JSON array. */
const among = (column: string) => `${column} IN (SELECT value FROM json_each(?))`
const flag = (value: boolean) => (value ? 1 : 0)
/** The parameters of `isFound`: the days of the series, and what else `ListDays` asks for. */
const foundParams = (
  days: string[],
  { completed, week, deleted }: Pick<ListDays, 'completed' | 'week' | 'deleted'>,
) => [
  ...days,
  ...days,
  ...doneParams(completed),
  // The ones marked before moments were kept are the oldest.
  flag(completed === ''),
  week,
  flag(deleted),
]
// No day is before '', so an empty bound keeps no overdue occurrences.
function listParams(days: ListDays) {
  const { from, to, openBefore, open, undated, completed, deleted, week } = days
  const series = Object.values(seriesDays(days))
  return [
    ...foundParams(series, days),
    from,
    to,
    flag(open),
    flag(undated),
    openBefore ?? '',
    ...doneParams(completed),
    flag(deleted),
    ...series,
    ...series,
    ...doneParams(completed),
    week,
  ]
}
/**
 * The items of a task by its id that tell what the task is: its only occurrence, or the repeating task
 * itself, which goes before the occurrence it had.
 */
const ofTask = 'i.task_id = ? AND (i.of_series = 1 OR i.period IS NULL)'
/** The only row of `view_state`. */
const viewRow = 'view'
/** The only row of `task_draft`. */
const draftRow = 'draft'
/** The rules of the lists order the occurrences after they are read, see `listItems`. */
const byDay = 'i.scheduled_on, i.id'
/** The subtasks of a task in the order they were added. */
const byCreation = 'i.created_at, i.id'

function assertDay(day: string) {
  if (!isCalendarDay(day)) throw new Error('Дата должна быть в формате ГГГГ-ММ-ДД.')
}

function assertPlannedTime(minutes: number | null) {
  if (minutes !== null && !(Number.isInteger(minutes) && minutes >= 0 && minutes < 1440))
    throw new Error('Время задачи должно быть от 00:00 до 23:59.')
}

export function notFound(table: SyncedTableName) {
  if (table === 'projects') return 'Проект не найден.'
  if (table === 'profiles') return 'Профиль не найден.'
  return table === 'labels' ? 'Метка не найдена.' : 'Задача не найдена.'
}
export function notAccepted(table: SyncedTableName) {
  const changed = { projects: 'этого проекта', labels: 'этой метки', profiles: 'имени профиля' }
  return table in changed
    ? `Сервер не принял изменение ${changed[table as 'labels']}.`
    : taskNotAcceptedProblem
}
export const notRefused = 'Сервер не отклонял создание этой задачи.'

function assertValues({ day, plannedTime, repeat }: TaskSchedule) {
  if (day !== null) assertDay(day)
  assertPlannedTime(plannedTime)
  if (repeat) assertRepeat(repeat)
}

/** A time of day and a repeat mean nothing without a day, but for an occurrence of a series. */
function assertSchedule(schedule: TaskSchedule) {
  assertValues(schedule)
  const { day, plannedTime, repeat } = schedule
  if (day === null && plannedTime !== null) throw new Error(timeWithoutDay)
  if (day === null && repeat) throw new Error('Повторять можно только задачу с датой.')
}

const timeWithoutDay = 'Время можно задать только задаче с датой.'

/**
 * The commands and the watches of a task space, written once for the guest and the account.
 * The difference between them is in `writer` and `listing`. Commands wait for `ready`, such as
 * an upgrade of the file, before they touch it.
 */
export function openTaskSpace<Row extends ListedRow, EntityRow>({
  database,
  owner,
  newId,
  now,
  monotonic,
  overRestart = 'pause',
  after,
  writer,
  listing: stored,
  timeZone = deviceTimeZone,
  theme,
  ready = Promise.resolve(),
}: {
  database: CommonPowerSyncDatabase
  /** The account that owns the rows; null for the guest. */
  owner: string | null
  newId: () => string
  now: () => Date
  /** See `TaskSyncPorts.monotonic`. */
  monotonic?: (() => number) | undefined
  /** See `TaskSyncPorts.overRestart` and `after`. */
  overRestart?: OverRestart | undefined
  after?: After | undefined
  writer: ChangeWriter
  listing: Listing<Row, EntityRow>
  /** The time zone of the device, which the rows of occurrences keep. */
  timeZone?: (() => string | null) | undefined
  /** See `TaskSyncPorts.theme`. */
  theme?: ThemePort | undefined
  ready?: Promise<unknown>
}) {
  /** The items with the session of this device, which no row of theirs tells. */
  const listing: Listing<Row, EntityRow> = {
    ...stored,
    toOccurrence: (row, catalog) => withSession(stored.toOccurrence(row, catalog)),
    toDetails: (row, catalog) => withSession(stored.toDetails(row, catalog)),
  }
  const withSession = <Shown extends TaskOccurrence>(shown: Shown): Shown =>
    timeTools.at()?.occurrence === shown.id ? { ...shown, worked: true } : shown
  const watches = new Set<AbortController>()
  const listings = new Set<() => void>()
  let closed = false
  /**
   * What `watchSpace` read last of each part, by what it was read for, until the file changes: another
   * task opened beside a list reads the task alone. A write tells of itself before its command is done, so
   * no read begun after it finds here what the user has just changed as it was; `watchTables` sees to the others. A change begins new reads: a transaction that
   * began before it goes on with the old ones, which nobody asks any more.
   */
  type Reads = Map<string, { of: string; read: Promise<unknown> }>
  let lastReads: Reads = new Map()
  const stopForgetting = database.database.registerListener({
    tablesUpdated: () => (lastReads = new Map()),
  })
  function readOnce<T>(reads: Reads, part: string, of: unknown, read: () => Promise<T>) {
    const key = JSON.stringify(of)
    const last = reads.get(part)
    if (last?.of === key) return last.read as Promise<T>
    const own = { of: key, read: read() }
    reads.set(part, own)
    own.read.catch(() => {
      if (reads.get(part) === own) reads.delete(part)
    })
    return own.read
  }
  // PowerSync leaves the watches of a file it cannot open without an answer, so every command
  // and watch waits for the opening and reports its failure itself.
  const opening = database
    .waitForReady()
    .then(() => ready)
    .then(() => timeTools.open())
    .then(() => recover().catch((error: unknown) => console.error('Steady theme', error)))
  opening.catch(() => {})
  function assertOpen() {
    if (closed) throw new Error('Пространство задач закрыто.')
  }

  /** How many times `write` has ended, also with a failure; see `watchTables`. */
  let writes = 0
  /** Runs the writing transaction of a command. */
  async function write<T>(command: (tx: Transaction) => Promise<T>): Promise<T> {
    let done = false
    try {
      const result = await database.writeTransaction(command)
      done = true
      return result
    } finally {
      writes += 1
      searched = null
      timeTools.written(done)
    }
  }

  const timeTools = openTimeTools({
    now,
    monotonic,
    newId,
    timeZone,
    overRestart,
    after,
    ready: () => opening,
    async write(command) {
      assertOpen()
      return write(command)
    },
    execute: (sql, params) => database.execute(sql, params),
    async ownerOf(tx, occurrence) {
      const [shown] = await shownOccurrence(tx, occurrence)
      if (!shown) throw new Error(notFound('tasks'))
      assertTakesChanges(shown)
      return { owner: sessionOwner(shown), title: shown.title }
    },
    async planOf(tx, occurrence) {
      const family = await readOccurrence(tx, occurrence, { children: false })
      const shown = detailsOf(occurrence, family, await readCatalog(tx))
      return shown && (shown.pomodoroPlan ?? shown.parentPlan)
    },
    async setPlan(tx, task, plan, basedOn) {
      await writer.change(tx, {
        table: 'tasks',
        rowId: task,
        group: 'pomodoro_plan',
        values: { pomodoro_plan: storedPlan(plan) },
        joinUnaccepted: true,
        basedOn,
      })
    },
    async ownerNow(tx, session) {
      const [shown] = await shownOwner(tx, session)
      return {
        title: shown?.title ?? null,
        parentTitle: shown?.parent?.title ?? null,
        project: shown?.project?.id ?? null,
        open: shown !== undefined && !shown.completed && !shown.skipped && !isDeleted(shown),
      }
    },
    keep: keepOwner,
    async resultOf(tx, session) {
      const { task, occurrence } = session
      const [shown] = await shownOwner(tx, session)
      if (shown) {
        await keepOwner(tx, session)
        return { owner: { task, occurrence }, title: shown.title }
      }
      const [left] = await shownTask(tx, task)
      if (left) return { owner: { task, occurrence: null }, title: left.title }
      return { owner: null, title: null }
    },
    insert: (tx, result) => insertResult(tx, writer, owner, result),
  })

  // A day of a series stays for its session, and may go with it: nothing but the lists tells that.
  let pinned: string | null = null
  timeTools.onChange(() => {
    const at = timeTools.at()
    const next = at?.ofSeries ? at.occurrence : null
    if (next === pinned) return
    pinned = next
    relist()
  })

  /** What the functions of the Assistant and its Proposals need of the space. */
  const forAssistant = {
    async opened() {
      assertOpen()
      await opening
    },
    today: () => localDay(now()),
    async readChoices(tx: Pick<Transaction, 'getAll'>) {
      const catalog = await readCatalog(tx)
      const projects = [...catalog.projects.values()]
      return {
        projects: projects.map(({ project, delivery }) => ({ ...project, delivery })),
        labels: assignable(catalog),
      }
    },
  }
  const { referred, ...assistantReads } = openAssistantReads({
    ...forAssistant,
    read: (reading) => database.readTransaction(reading),
    readRange,
    periodOf: periodGroups,
    async readWhole(tx, tasks) {
      const reported = await readReported(tx, tasks)
      const roots = new Map(reported.map(({ id, parent }) => [id, parent?.task ?? id]))
      const catalog = await readCatalog(tx)
      // A subtask deleted by itself is with its task no more, so its own rows are read too.
      const ids = [JSON.stringify([...new Set([...roots.keys(), ...roots.values()])])]
      const family = await readFamily(tx, among('i.task_id'), ids, { children: true, note: true })
      const notes = notesOf(family, catalog)
      return {
        ...listed(family, catalog),
        rootOf: (task) => roots.get(task) ?? null,
        noteOf: (task) => notes.get(task)?.note ?? null,
      }
    },
    readReport: async (tx, request) => {
      const { read, present } = reportOf(request)
      return present(await read(tx))
    },
    watch: (read, listener, onError) =>
      watchTables(
        [
          [listing.query('1', byDay)],
          ...Object.values(listing.catalog).map((query): [string] => [query]),
        ],
        read,
        (value) => value,
        listener,
        onError,
      ),
  })
  const { recover, ...proposals } = openProposals({
    ...forAssistant,
    read: (command) => database.readTransaction(command),
    write,
    now,
    addTask,
    readCreated,
    isInSession,
    removeTask,
    edits: {
      readTasks: referred,
      async sessionTasks(tx) {
        const owner = (await readSession(tx))?.owner
        return owner ? [owner.task, ...(owner.parent ? [owner.parent.task] : [])] : []
      },
      writeInTurn(command) {
        const reading = timeTools.read()
        return timeTools.inTurn(() => write((tx) => command(tx, writesIn(tx, reading))))
      },
    },
    catalog: {
      async openTasks(tx) {
        const counted = [listCondition(listing), listParams(countedDays(localDay(now())))] as const
        const catalog = await readCatalog(tx)
        const opened = listed(await readFamily(tx, ...counted, { children: false }), catalog)
        const items = projectItems(localDay(now()), opened, catalog)
        return new Map(items.map(({ id, open }) => [id, open]))
      },
      async hasTasks(tx, project) {
        // Also one whose move to the project Focus did not accept.
        const where = `i.task_id IN (SELECT id FROM tasks WHERE project_id = ?) OR ${listing.mayDiffer}`
        const rows = await tx.getAll<Row>(listing.query(where, byDay), [project])
        const catalog = await readCatalog(tx)
        return rows.some((row) => listing.toOccurrence(row, catalog).project?.id === project)
      },
    },
    theme: theme ?? null,
    readOwner,
    async readSession(tx) {
      return timeTools.shown(await timeTools.readTitle(tx)) ?? null
    },
    readPlan: async (tx) => (await readPomodoroSettings(tx)).plan,
    startSession: ({ owner: of, ...start }, command) =>
      timeTools.startWithin({ ...start, occurrence: of?.occurrence ?? null }, async (tx, begin) =>
        command(tx, async () => {
          const [shown] = of ? await shownOwner(tx, of) : []
          if (of && !shown) throw new Error(taskDeletedProblem)
          if (shown) assertTakesTime(shown)
          await begin()
          return {
            title: shown ? pathLabel(shown) : null,
            project: shown?.project?.id ?? null,
          }
        }),
      ),
    changeSession: timeTools.changeWithin,
    async readSettings(tx) {
      const row = await tx.getOptional<EntityRow>(listing.profile)
      const { plan } = await readPomodoroSettings(tx)
      return { profile_name: row ? listing.toProfile(row).name : null, ...planValues(plan) }
    },
    async writeSettings(tx, values) {
      if (values.profile_name !== undefined) await nameProfile(tx, values.profile_name)
      if (!changesPlan(values)) return
      const { plan } = await readPomodoroSettings(tx)
      await storeGeneralPlan(tx, withPlanValues(plan, values))
    },
  })

  const space: Omit<TaskSpace, 'discardRefused' | 'sendNow' | 'unsentChanges' | 'close'> = {
    ...timeTools.commands,
    ...assistantReads,
    ...proposals,
    async createTask({ title, day, project = null, labels = [] }) {
      assertOpen()
      const name = validTitle(title)
      if (day !== null) assertDay(day)
      await opening
      return write((tx) =>
        addTask(tx, {
          title: name,
          day,
          project,
          labels,
          priority: null,
          note: null,
          plannedTime: null,
          repeat: null,
          children: [],
        }),
      )
    },
    async addChild(parent, { title }) {
      assertOpen()
      const name = validTitle(title)
      await opening
      return write((tx) => addChildTo(tx, parent, name, { at: now() }))
    },
    async undoCreation(task) {
      assertOpen()
      await opening
      await write((tx) => removeTask(tx, task))
    },
    async deleteTask(task, { stopSession = false } = {}) {
      assertOpen()
      const reading = timeTools.read()
      const values = { deleted_at: now().toISOString() }
      const remove = () =>
        changeTask(task, 'deleted', values, undefined, async (tx) => {
          const owner = (await readSession(tx))?.owner
          if (owner?.task !== task && owner?.parent?.task !== task) return
          if (!stopSession) throw new Error(sessionOwnerProblem)
          await timeTools.stop(tx, reading)
        })
      await (stopSession ? timeTools.inTurn(remove, reading) : remove())
    },
    async restoreTask(task) {
      assertOpen()
      await changeTask(task, 'deleted', { deleted_at: null })
    },
    async setCompleted(occurrence, completed) {
      assertOpen()
      const reading = timeTools.read()
      await opening
      const mark = (tx: Transaction) =>
        markOccurrence(tx, occurrence, completed, { at: now().toISOString(), reading })
      if (!completed) return write(mark)
      // Only a mark may end the session, and the one of another task leaves its time alone.
      const working = timeTools.task()
      const [shown] = working === null ? [] : await shownOccurrence(database, occurrence)
      const isOwn = shown !== undefined && shown.taskId === working
      await timeTools.inTurn(() => write(mark), isOwn ? reading : undefined)
    },
    async setSkipped(occurrence, skipped) {
      assertOpen()
      await opening
      await write((tx) => skipOccurrence(tx, occurrence, skipped))
    },
    async setSchedule(occurrence, schedule, basedOn = {}) {
      assertOpen()
      assertValues(schedule)
      await opening
      return write((tx) => scheduleOccurrence(tx, occurrence, schedule, basedOn))
    },
    async moveTask({ occurrence, from, to }) {
      assertOpen()
      for (const day of [from, to]) if (day !== null) assertDay(day)
      await opening
      return write(async (tx) => {
        const [shown] = await shownOccurrence(tx, occurrence)
        if (!shown) throw new Error(notFound('tasks'))
        assertTakesChanges(shown, 'schedule')
        if ((shown.scheduledOn ?? null) !== from) throw new Error(movedMeanwhileProblem)
        const { series = null, ended = null } = shown
        if (to === null && series?.period === 'day') throw new Error(seriesDayProblem)
        if (to !== null && isOutsideWeek(to, { series })) throw new Error(weekDayProblem)
        if (series || ended) await moveOccurrence(tx, occurrence, to)
        else
          await changeSchedule(tx, occurrence, {
            day: to,
            ...(to === null ? { plannedTime: null } : {}),
          })
        return moveOf(shown, to)
      })
    },
    async undoMove({ occurrence, from, to, plannedTime = null }) {
      assertOpen()
      if (from !== null) assertDay(from)
      assertPlannedTime(plannedTime)
      await opening
      return write((tx) => moveBack(tx, { occurrence, from, to, plannedTime }))
    },
    async setPlannedTime(occurrence, minutes) {
      assertOpen()
      assertPlannedTime(minutes)
      await opening
      await write(async (tx) => {
        const [shown] = await shownOccurrence(tx, occurrence)
        if (shown) assertTakesChanges(shown, 'schedule')
        if (shown?.series || shown?.ended) throw new Error(seriesScheduleProblem)
        const row = await tx.getOptional<{ scheduled_on: string | null }>(
          'SELECT scheduled_on FROM task_occurrences WHERE id = ?',
          [occurrence],
        )
        // A time of day means nothing without a day.
        if (row && row.scheduled_on === null && minutes !== null) throw new Error(timeWithoutDay)
        await writer.change(tx, {
          table: 'task_occurrences',
          rowId: occurrence,
          group: 'schedule',
          values: { planned_time: minutes },
          joinUnaccepted: true,
        })
      })
    },
    async renameTask(task, title, basedOn) {
      assertOpen()
      await changeTask(task, 'title', { title: validTitle(title) }, basedOn)
    },
    async setPriority(task, priority) {
      assertOpen()
      assertPriority(priority)
      await changeTask(task, 'priority', { priority })
    },
    async setNote(task, note, basedOn) {
      assertOpen()
      await changeTask(task, 'note', { note: validNote(note) }, basedOn)
    },
    async setPomodoroPlan(task, plan, basedOn) {
      assertOpen()
      if (plan) assertPlan(plan)
      const stored = plan && storedPlan(plan)
      await changeTask(task, 'pomodoro_plan', { pomodoro_plan: stored }, basedOn)
    },
    async savePomodoroPlan(plan) {
      assertOpen()
      assertPlan(plan)
      await opening
      await write((tx) => storeGeneralPlan(tx, plan))
    },
    async setTaskProject(task, project) {
      assertOpen()
      await changeTask(task, 'project', { project_id: project }, undefined, async (tx) =>
        assertTakesTasks(await readCatalog(tx), project),
      )
    },
    async setTaskLabel(task, label, given) {
      assertOpen()
      await opening
      await write((tx) => labelTask(tx, task, label, given))
    },
    async createLabel({ name, color = null }) {
      assertOpen()
      const valid = validLine(name, labelNameProblem(name, []))
      assertProjectColor(color)
      await opening
      return write(async (tx) => {
        const known = labelNamed(assignable(await readCatalog(tx)), valid)
        return known ?? addLabel(tx, { id: newId(), name: valid, color, at: now() })
      })
    },
    async renameLabel(label, name, basedOn) {
      assertOpen()
      await opening
      await write((tx) => nameLabel(tx, label, name, basedOn))
    },
    async deleteLabel(label) {
      assertOpen()
      await opening
      return write((tx) => removeLabel(tx, label))
    },
    async undoDeleteLabel(deleted) {
      assertOpen()
      await opening
      await write((tx) => bringLabelBack(tx, deleted))
    },
    async createProject({ name, color = null }) {
      assertOpen()
      const valid = validProjectName(name)
      assertProjectColor(color)
      await opening
      return write((tx) => addProject(tx, { id: newId(), name: valid, color, at: now() }))
    },
    async renameProject(project, name, basedOn) {
      assertOpen()
      const values = { name: validProjectName(name) }
      await opening
      await write((tx) => changeProject(tx, project, 'name', values, basedOn))
    },
    async setProjectColor(project, color) {
      assertOpen()
      assertProjectColor(color)
      await opening
      await write((tx) => changeProject(tx, project, 'color', { color }))
    },
    async archiveProject(project) {
      assertOpen()
      await opening
      await write((tx) => archiveProject(tx, project))
    },
    async restoreProject(project) {
      assertOpen()
      await opening
      await write((tx) => changeProject(tx, project, 'archived', { archived: 0 }))
    },
    watchTask(occurrence, listener, onError) {
      return watchRead(
        [listing.query('1', byDay), []],
        (tx) => readOccurrence(tx, occurrence, { children: true, note: true }),
        (family, catalog) => detailsOf(occurrence, family, catalog),
        listener,
        onError,
      )
    },
    watchOpenTasks(today, listener, onError) {
      assertDay(today)
      const [where, params] = listQuery('all', today, noFilter)
      return watchRead(
        [listing.query(where, byDay), params],
        (tx) => readFamily(tx, where, params, { children: true }),
        itemsIn('all', today, noFilter),
        listener,
        onError,
      )
    },
    watchSpace({ today, list: open, period, occurrence }, listener, onError) {
      assertDay(today)
      if (open) assertList(open.list, today)
      if (period) assertPeriod(period, today)
      const counted = [listCondition(listing), listParams(countedDays(today))] as const
      const { projects, labels, links } = listing.catalog
      const family = (
        tx: Pick<Transaction, 'getAll'>,
        reads: Reads,
        part: string,
        [where, params]: readonly [string, unknown[]],
        children: boolean,
      ) => readOnce(reads, part, params, () => readFamily(tx, where, params, { children }))
      /** The open list, with the part of it that is read if its done ones are. */
      async function listOf(
        tx: Pick<Transaction, 'getAll'>,
        reads: Reads,
        { list, filter, most }: NonNullable<SpaceRequest['list']>,
        catalog: Catalog,
      ) {
        const working = workingOf(list, filter, catalog)
        if (most === undefined || listDays(list, today, working).completed === null) {
          const query = listQuery(list, today, working)
          return { family: await family(tx, reads, 'list', query, true), part: null }
        }
        const done = { list, filter: working, most }
        return readOnce(reads, 'done', { ...done, today }, () => readDone(tx, done, today, catalog))
      }
      return watchTables(
        [
          // The tables of every item: the other queries are of the same ones.
          [listing.query(counted[0], byDay), counted[1]],
          ...[projects, labels, links, listing.anyTask].map((query): [string] => [query]),
        ],
        async (tx, reads) => {
          const catalog = await readOnce(reads, 'catalog', null, () => readCatalogRows(tx))
          return {
            catalog,
            open: await family(tx, reads, 'open', counted, false),
            list: open && (await listOf(tx, reads, open, toCatalog(catalog))),
            period: period && (await family(tx, reads, 'period', periodQuery(period, today), true)),
            details:
              occurrence === null
                ? null
                : await readOccurrence(tx, occurrence, { children: true, note: true }),
            any: await readOnce(reads, 'any', null, () =>
              tx.getAll<{ present: number }>(listing.anyTask),
            ),
          }
        },
        (read): SpaceSnapshot => {
          const catalog = toCatalog(read.catalog)
          const opened = listed(read.open, catalog)
          const records = createRecords()
          const planned = period && read.period && periodItems(period, today)(read.period, catalog)
          const shown =
            occurrence !== null && read.details
              ? detailsOf(occurrence, read.details, catalog)
              : null
          const items =
            open && read.list && itemsIn(open.list, today, open.filter)(read.list.family, catalog)
          const { items: shownItems, hasMore } =
            items && read.list?.part ? partOf(items, read.list.part) : { items, hasMore: false }
          const list = shownItems && records.place(shownItems)
          const calendar = planned && {
            planned: records.place(planned.planned),
            undated: records.place(planned.undated),
            week: records.place(planned.week),
          }
          const details = shown && {
            id: shown.id,
            note: shown.note,
            pomodoroPlan: shown.pomodoroPlan,
            parentPlan: shown.parentPlan,
            deliveries: shown.deliveries,
            revisions: shown.revisions,
            subtasks: records.place([asListItem('all', today, shown)])[0]!.children,
          }
          return {
            projects: projectItems(today, opened, catalog),
            labels: labelItems(catalog),
            ...records.all,
            ...{ list, hasMore, calendar, details },
            counts: listCounts(today, opened.tasks, opened.series),
            empty: read.any[0]?.present !== 1,
          }
        },
        listener,
        onError,
      )
    },
    async searchTasks(search) {
      assertOpen()
      if (!isListContext(search.list)) throw new Error('Неизвестный список задач.')
      assertDay(search.today)
      await opening
      const { list, today } = search
      const withDone = !search.everywhere && listDays(list, today, search.filter).completed !== null
      if (searched?.today !== today || searched.withDone !== withDone)
        searched = { today, withDone, read: readSearched(today, withDone) }
      const reading = searched
      const read = await reading.read.catch((error: unknown) => {
        // The next one tries again.
        if (searched === reading) searched = null
        assertOpen()
        throw error
      })
      // Closed meanwhile: its tasks must not show in the space of another account.
      assertOpen()
      const { tasks, series, labels, projects, textOf } = read
      const { filter } = search
      const project = projects.get(listProject(list) ?? '')?.project ?? null
      const working = workingFilter(filter, list, labels, project)
      return findTasks({ ...search, filter: working }, tasks, textOf, series)
    },
    watchSearched(listener, onError) {
      assertOpen()
      searchListeners.add(listener)
      opening.then(followSearched).catch((error: Error) => {
        if (searchListeners.has(listener)) onError?.(error)
      })
      return () => void searchListeners.delete(listener)
    },
    watchFirstLoad(listener, onError) {
      assertOpen()
      const watch = new AbortController()
      watches.add(watch)
      let shown: FirstLoad | null = null
      const report = (load: FirstLoad) => {
        if (watch.signal.aborted || load === shown) return
        shown = load
        listener(load)
      }
      void opening.then(
        () => {
          if (watch.signal.aborted) return
          // The guest's file gets its tasks from nowhere else.
          report(owner === null ? 'loaded' : firstLoadOf(database.currentStatus))
          if (shown === 'loaded') return
          const stop = database.registerListener({
            statusChanged(status) {
              const load = firstLoadOf(status)
              if (load !== 'loaded') return report(load)
              // Loaded for good: later losses of the connection do not matter.
              stop()
              const timer = setTimeout(report, listsCatchUp, load)
              watch.signal.addEventListener('abort', () => clearTimeout(timer))
            },
          })
          watch.signal.addEventListener('abort', stop)
        },
        (error: Error) => {
          if (!watch.signal.aborted) onError?.(error)
        },
      )
      return () => {
        watch.abort()
        watches.delete(watch)
      }
    },
    watchSession(listener, onError) {
      let told: string | null = null
      return watchTables(
        [[listing.query('1', byDay)]],
        timeTools.readTitle,
        (title) => title,
        (title) => {
          const shown = timeTools.shown(title)
          // Its title is being read.
          if (shown === undefined) return
          // A change of the tasks alone tells nothing new of it.
          const next = JSON.stringify([title, timeTools.state()])
          if (next === told) return
          told = next
          listener(shown)
        },
        onError,
        timeTools.onChange,
      )
    },
    watchTimeResults(filter, listener, onError) {
      const source = resultsQuery(listing.results, filter)
      return watchTables(
        [source],
        (tx) => tx.getAll<TimeResultRow>(...source),
        (rows) => rows.map(listing.toResult),
        listener,
        onError,
      )
    },
    watchProfile(listener, onError) {
      const unnamed: Profile = {
        name: null,
        delivery: { state: owner === null ? 'local' : 'confirmed' },
        revision: 1,
      }
      return watchTables(
        [[listing.profile]],
        (tx) => tx.getOptional<EntityRow>(listing.profile),
        (row) => (row ? listing.toProfile(row) : unnamed),
        listener,
        onError,
      )
    },
    async setProfileName(name, basedOn) {
      assertOpen()
      const problem = profileNameProblem(name)
      if (problem !== null) throw new Error(problem)
      await opening
      await write((tx) => nameProfile(tx, normalProfileName(name), basedOn))
    },
    watchReport(request, listener, onError) {
      const { sources, read, present } = reportOf(request)
      return watchTables(sources, read, present, listener, onError)
    },
    watchResultsQueue(listener, onError) {
      const { resultsQueue, toResultsQueue } = listing
      return watchTables(
        resultsQueue === null ? [] : [[resultsQueue]],
        async (tx) =>
          (resultsQueue === null
            ? null
            : await tx.getOptional<{ waiting: number; refused: number }>(resultsQueue)) ?? {
            waiting: 0,
            refused: 0,
          },
        toResultsQueue,
        listener,
        onError,
      )
    },
    watchPomodoroSettings(listener, onError) {
      return watchTables(
        [[pomodoroSettingsQuery]],
        readPomodoroSettings,
        (settings) => settings,
        listener,
        onError,
      )
    },
    async readViewState() {
      assertOpen()
      await opening
      const row = await database.getOptional<StoredView & StoredPlace>(
        'SELECT * FROM view_state WHERE id = ?',
        [viewRow],
      )
      // The occurrence of a series may have no row that tells its task and day: see `occurrencePlace`,
      // and `childPlace` for the one of a subtask.
      if (row?.occurrence_child && row.occurrence_parent)
        childOccurrenceId(row.occurrence_child, row.occurrence_parent)
      if (row?.occurrence_task && row.occurrence_day)
        occurrenceId(row.occurrence_task, {
          period: row.occurrence_period === 'week' ? 'week' : 'day',
          on: row.occurrence_day,
        })
      return readView(row)
    },
    async saveViewState(change) {
      assertOpen()
      // A wrong part is refused before the file is touched.
      if (Object.keys(storedView(change)).length === 0) return
      await opening
      await database.writeTransaction(async (tx) => {
        const { expanded } = change
        const kept = expanded ? { ...change, expanded: await stillThere(tx, expanded) } : change
        const child = childPlace(change.occurrence ?? '')
        const place = occurrencePlace(child?.parent ?? change.occurrence ?? '')
        await writeOnly(tx, 'view_state', viewRow, {
          ...storedView(kept),
          ...(change.occurrence === undefined
            ? {}
            : {
                occurrence_task: place?.task ?? null,
                occurrence_period: place?.period ?? null,
                occurrence_day: place?.on ?? null,
                occurrence_child: child?.task ?? null,
                occurrence_parent: child?.parent ?? null,
              }),
        })
      })
    },
    async readDraft() {
      assertOpen()
      await opening
      const row = await storedDraftOf(database)
      return row && readDraft(row)
    },
    async saveDraft(draft) {
      assertOpen()
      assertPriority(draft.priority)
      assertSchedule(draft)
      await opening
      await write((tx) => writeOnly(tx, 'task_draft', draftRow, storedDraft(draft)))
    },
    async deleteDraft() {
      assertOpen()
      await opening
      await database.execute('DELETE FROM task_draft WHERE id = ?', [draftRow])
    },
    async createTaskFromDraft() {
      assertOpen()
      await opening
      return write(async (tx) => {
        const row = await storedDraftOf(tx)
        if (!row) throw new Error('Черновика нет.')
        const stored = readDraft(row)
        // The title still typed for a subtask is one more; an invalid one is told, not left out.
        if (stored.newChild.trim() !== '') validTitle(stored.newChild)
        const draft = withTypedChild(stored, '')
        const checked = <Entered extends { title: string; note: string | null }>(
          entered: Entered,
        ) => ({ ...entered, title: validTitle(entered.title), note: validNote(entered.note) })
        const created = await addTask(tx, {
          ...checked(draft),
          children: draft.children.map(checked),
        })
        await tx.execute('DELETE FROM task_draft WHERE id = ?', [draftRow])
        return created
      })
    },
  }

  /** «Отчёт» of a period: the tables it is of, what is read of them, and the report that this makes. */
  function reportOf(request: ReportRequest) {
    assertDay(request.day)
    const { from, through } = reportDays(request.period, request.day)
    const around = daysInAnyZone(from, through)
    const results = resultsQuery(listing.results, around)
    // A kept change of a mark may show another moment than the row has.
    const marked = `i.of_series = 0 AND i.id IN (SELECT id FROM task_occurrences
      WHERE completed_at BETWEEN ? AND ? ${listing.differing})`
    const bounds = [around.from, around.until]
    const sources: [query: string, params?: unknown[]][] = [
      results,
      [listing.query(marked, byDay), bounds],
      [listing.reported, ['[]']],
      ...Object.values(listing.catalog).map((query): [string] => [query]),
    ]
    async function read(tx: Pick<Transaction, 'getAll' | 'getOptional'>) {
      const rows = await tx.getAll<TimeResultRow>(...results)
      const family = await readFamily(tx, marked, bounds, { children: false })
      return {
        rows,
        family,
        catalog: await readCatalogRows(tx),
        tasks: await readReported(
          tx,
          rows.flatMap((row) => (row.task_id === null ? [] : String(row.task_id))),
        ),
        zones: await tx.getAll<{ id: string; time_zone: string | null }>(
          `SELECT id, time_zone FROM task_occurrences WHERE ${among('id')}`,
          [JSON.stringify(family.rows.map(({ id }) => id))],
        ),
        hasHistory:
          rows.length > 0 ||
          (await tx.getOptional(`SELECT 1 FROM (${listing.results}) LIMIT 1`)) !== null,
      }
    }
    const present = ({
      rows,
      family,
      catalog: catalogRows,
      tasks,
      zones,
      hasHistory,
    }: Awaited<ReturnType<typeof read>>) => {
      const catalog = toCatalog(catalogRows)
      const zoneOf = new Map(zones.map((each) => [each.id, each.time_zone]))
      return timeReport(request, {
        results: rows.map(listing.toResult),
        marks: withFamily(family, catalog, listing.toOccurrence).flatMap(
          ({ id, title, parent, project, labels, completed, completedAt }) =>
            completed && completedAt
              ? {
                  id,
                  title,
                  parent: parent?.title ?? null,
                  project: project?.id ?? null,
                  labels: (labels ?? []).map((label) => label.id),
                  completedAt,
                  timeZone: zoneOf.get(id) ?? null,
                }
              : [],
        ),
        tasks: new Map(
          tasks.map(({ id, title, parent, project }) => [
            id,
            { title, parent, project, labels: catalog.labelsOf(id).map((label) => label.id) },
          ]),
        ),
        projects: new Map([...catalog.projects].map(([id, { project }]) => [id, project])),
        labels: new Set(catalog.labels.map(({ label }) => label.id)),
        hasHistory,
        timeZone: timeZone() ?? 'UTC',
      })
    }
    return { sources, read, present }
  }

  const nameProfile = (tx: Transaction, name: string | null, basedOn?: number) =>
    writer.change(tx, {
      table: 'profiles',
      rowId: profileId(owner),
      group: 'display_name',
      values: { display_name: name },
      joinUnaccepted: true,
      replacesUnaccepted: true,
      basedOn,
      // Two devices that give the first name offline make one row.
      computed: { owner_id: owner, display_name: null },
    })

  /** What a session of the occurrence the model has named begins with, or why it does not. */
  async function readOwner(tx: Transaction, name: string) {
    const reference = readTaskReference(name)
    const [found] = reference ? await referred(tx, [reference]) : []
    const family = found && (await readOccurrence(tx, found.item.id, { children: false }))
    const shown = family && detailsOf(found.item.id, family, await readCatalog(tx))
    if (!shown) return { problem: `Задачи ${name} нет. Возьми id из результата find_tasks.` }
    try {
      assertTakesTime(shown)
    } catch (error) {
      return { problem: (error as Error).message }
    }
    const { plan } = await readPomodoroSettings(tx)
    return {
      ...{ title: pathLabel(shown), project: shown.project?.id ?? null },
      ...{ owner: sessionOwner(shown), plan: effectivePlan(shown, plan) },
    }
  }
  /** Refuses a time tool for an occurrence that needs no more time. */
  function assertTakesTime(shown: TaskOccurrence) {
    assertTakesChanges(shown)
    if (shown.completed || shown.skipped) throw new Error(taskDoneProblem)
  }

  /** Adds a subtask to a task, see `addChild`. `id` is for one that every device makes the same. */
  async function addChildTo(
    tx: Transaction,
    parent: string,
    title: string,
    { id, at }: { id?: string; at: Date },
  ) {
    const catalog = await readCatalog(tx)
    const [row] = await tx.getAll<Row>(listing.query(ofTask, byDay), [parent])
    if (!row) throw new Error(notFound('tasks'))
    if (row.parent_occurrence_id !== null) throw new Error(noChildrenProblem)
    const task = listing.toDetails(row, catalog)
    assertTakesChanges(task)
    // Focus would refuse it with its parent.
    if (awaitsChoice(task.deliveries.deleted)) throw new Error(notAccepted('tasks'))
    const current =
      row.of_series === 1 ? await currentOf(tx, parent, catalog, localDay(now())) : null
    const shown = current ?? task
    // Every subtask has an occurrence with a row, which refers to the one of its parent.
    await keepRow(tx, shown.id)
    return addChildTask(tx, shown, { title, note: null, labels: [] }, catalog, at, id)
  }
  /** Marks or unmarks an occurrence, see `setCompleted`; `reading` is when the user asked for it. */
  async function markOccurrence(
    tx: Transaction,
    occurrence: string,
    completed: boolean,
    { at, reading }: { at: string; reading: ReturnType<typeof timeTools.read> },
  ) {
    const [shown] = await shownOccurrence(tx, occurrence)
    // A day of a series whose task is gone would be written without it.
    if (!shown) throw new Error(notFound('tasks'))
    assertTakesChanges(shown)
    // The first mark of a subtask for a day of a series refers to the row of that day.
    if (shown.parent && shown.completed !== completed) await keepRow(tx, shown.parent.id)
    // The mark changes which occurrence is the current one.
    const ends = completed && (await endsSession(tx, shown))
    // The moment of the mark changes with it; unmarking clears it.
    await changeCompletion(tx, occurrence, {
      completed: completed ? 1 : 0,
      completed_at: completed ? at : null,
      // It takes the place of a skip, also of one that does not show any more.
      ...((await isSkipped(tx, occurrence)) ? { skipped: 0 } : {}),
    })
    if (ends) await timeTools.completeOwner(tx, reading)
  }
  /** See `setSkipped`. */
  async function skipOccurrence(tx: Transaction, occurrence: string, skipped: boolean) {
    const [shown] = await shownOccurrence(tx, occurrence)
    if (!shown) throw new Error(notFound('tasks'))
    assertTakesChanges(shown)
    if (!isOfWeek(shown)) throw new Error(skipProblem)
    const owner = (await readSession(tx))?.owner
    if (skipped && [owner?.occurrence, owner?.parent?.occurrence].includes(occurrence))
      throw new Error(sessionSkipProblem)
    await changeCompletion(
      tx,
      occurrence,
      skipped ? { completed: 0, completed_at: null, skipped: 1 } : { skipped: 0 },
    )
  }
  /** See `setSchedule`. */
  async function scheduleOccurrence(
    tx: Transaction,
    occurrence: string,
    schedule: TaskSchedule,
    basedOn: BasedOn = {},
  ) {
    const [shown] = await shownOccurrence(tx, occurrence)
    if (!shown) throw new Error(notFound('tasks'))
    assertTakesChanges(shown, 'schedule')
    const change = { shown, schedule, basedOn }
    if (shown.series) return changeSeries(tx, shown.series, change)
    assertSchedule(schedule)
    if (shown.ended) return changeLast(tx, shown.ended, change)
    const { day, plannedTime, repeat = null } = schedule
    if (!repeat || day === null) {
      await changeSchedule(tx, occurrence, { day, plannedTime }, { basedOn: basedOn.schedule })
      return null
    }
    const rule = newRule(day, repeat, plannedTime)
    const made = await changeRule(tx, shown.taskId, null, rule, basedOn.recurrence)
    if (repeat.kind === 'weekly')
      // The day only tells the first week (Q10 (#136)), and the time is the one of the rule.
      await resetSchedule(tx, occurrence, { scheduled_on: null, planned_time: null }, made)
    else await changeSchedule(tx, occurrence, { day, plannedTime }, { basedOn: basedOn.schedule })
    return goesOnWith(tx, occurrence, { past: false })
  }
  /** See `undoMove`. */
  async function moveBack(
    tx: Transaction,
    { occurrence, from, to, plannedTime = null }: MovedOccurrence,
  ) {
    const [shown] = await shownOccurrence(tx, occurrence)
    if (!shown) throw new Error(notFound('tasks'))
    assertTakesChanges(shown, 'schedule')
    if ((shown.scheduledOn ?? null) !== to) throw new Error(movedElsewhereProblem)
    if (!shown.series && !shown.ended) {
      // Only a date that was taken away took the time with it, and only one that goes takes it now.
      const time = from === null ? null : to === null ? plannedTime : undefined
      await changeSchedule(tx, occurrence, {
        day: from,
        ...(time === undefined ? {} : { plannedTime: time }),
      })
      return null
    }
    await moveOccurrence(tx, occurrence, from)
    return goesOnWith(tx, occurrence, { past: true })
  }
  /** See `setTaskLabel`. */
  async function labelTask(tx: Transaction, task: string, label: string, given: boolean) {
    const catalog = await readCatalog(tx)
    const [shown] = toDetails(await readFamily(tx, ofTask, [task], { children: false }), catalog)
    if (!shown) throw new Error(notFound('tasks'))
    assertTakesChanges(shown)
    if (awaitsChoice(shown.deliveries.labels)) throw new Error(notAccepted('tasks'))
    if (hasLabel(shown.labels, label) === given) return
    if (!given) return writer.remove(tx, 'task_labels', labelLinkId(task, label))
    if (hasLabel(assignable(catalog), label)) await addLink(tx, task, label)
  }
  /** What the Proposals of the Assistant write in the transaction `tx`, asked for at `reading`. */
  const writesIn = (tx: Transaction, reading: ReturnType<typeof timeTools.read>): SpaceWrites => ({
    async change(task, group, values) {
      await changeTaskIn(tx, task, group, values, undefined, async () => {
        if (group === 'project') assertTakesTasks(await readCatalog(tx), values.project_id ?? null)
      })
    },
    async schedule(occurrence, schedule) {
      await scheduleOccurrence(tx, occurrence, schedule)
    },
    async move({ occurrence, now: to, day: from }) {
      await moveBack(tx, { occurrence, from, to })
    },
    label: (task, label, given) => labelTask(tx, task, label, given),
    async mark(occurrence, mark, at) {
      if (mark === 'done') return markOccurrence(tx, occurrence, true, { at, reading })
      if (mark === 'skipped') return skipOccurrence(tx, occurrence, true)
      await ((await isSkipped(tx, occurrence))
        ? skipOccurrence(tx, occurrence, false)
        : markOccurrence(tx, occurrence, false, { at, reading }))
    },
    async addChild(parent, { title, ...made }) {
      await addChildTo(tx, parent, title, made)
    },
    stopSession: () => timeTools.stop(tx, reading),
    createProject: (project) => addProject(tx, project),
    nameProject: (project, name) => changeProject(tx, project, 'name', { name }),
    colorProject: (project, color) => changeProject(tx, project, 'color', { color }),
    archiveProject: (project) => archiveProject(tx, project),
    restoreProject: (project) => changeProject(tx, project, 'archived', { archived: 0 }),
    async createLabel({ id, name, at }) {
      const deleted = await tx.getOptional('SELECT id FROM labels WHERE id = ?', [id])
      if (!deleted) return addLabel(tx, { id, name, color: null, at })
      await bringLabelBack(tx, { label: id, tasks: [] })
      await nameLabel(tx, id, name)
    },
    nameLabel: (label, name) => nameLabel(tx, label, name),
    deleteLabel: (label) => removeLabel(tx, label),
    undoDeleteLabel: (deleted) => bringLabelBack(tx, deleted),
    async repeat(occurrence, { day, repeat, time }) {
      const [shown] = await shownOccurrence(tx, occurrence)
      if (!shown) throw new Error(notFound('tasks'))
      const { scheduledOn = null, plannedTime = null } = shown
      await scheduleOccurrence(tx, occurrence, {
        ...{ day: day ?? scheduledOn, repeat },
        plannedTime: time === undefined ? plannedTime : time,
      })
    },
    async rule(task, before, rule) {
      await assertEditable(tx, task, 'schedule')
      await changeRule(tx, task, before, rule)
    },
    async putRuleBack(task, rule, occurrence) {
      await assertEditable(tx, task, 'schedule')
      const made = await writer.change(tx, {
        table: 'tasks',
        rowId: task,
        group: 'recurrence',
        values: { recurrence: rule },
        joinUnaccepted: true,
      })
      if (!occurrence) return
      const { id, values } = occurrence
      await resetSchedule(tx, id, values, { made, alone: made === null && owner !== null })
    },
  })

  async function isInSession(tx: Transaction, tasks: readonly string[]) {
    const working = (await readSession(tx))?.owner?.task
    return working !== undefined && tasks.includes(working)
  }

  /** Removes a task for good with everything of it, see `undoCreation`. */
  async function removeTask(tx: Transaction, task: string) {
    // The listing knows a creation Focus refused as well, whose rows are gone.
    const occurrencesOf = (where: string, param: string) =>
      tx.getAll<{ id: string; task_id: string }>(
        `SELECT id, task_id FROM (${listing.query(`(${where}) AND i.of_series = 0`, byDay)})`,
        [param],
      )
    const own = await occurrencesOf('i.task_id = ?', task)
    const ids = JSON.stringify(own.map(({ id }) => id))
    const ofChildren = new Map<string, { id: string }[]>()
    for (const child of await occurrencesOf(among('i.parent_occurrence_id'), ids))
      ofChildren.set(child.task_id, [...(ofChildren.get(child.task_id) ?? []), child])
    if (await isInSession(tx, [task, ...ofChildren.keys()])) throw new Error(sessionOwnerProblem)
    // The subtasks first: they refer to the task.
    for (const [removed, occurrences] of [...ofChildren, [task, own] as const]) {
      const links = await linksOf(tx, 'task_id', removed)
      for (const { id } of links) await writer.remove(tx, 'task_labels', id)
      for (const { id } of occurrences) await writer.remove(tx, 'task_occurrences', id)
      await writer.remove(tx, 'tasks', removed)
    }
  }

  /** A task a Proposal has created as it is now, see `ProposalPorts.readCreated`. */
  async function readCreated(tx: Pick<Transaction, 'getAll' | 'getOptional'>, task: string) {
    const catalog = await readCatalog(tx)
    const family = await readFamily(tx, 'i.task_id = ?', [task], { children: true, note: true })
    const { tasks, series } = listed(family, catalog)
    const [whole] = series
    const shown = whole?.task ?? tasks[0]
    if (!shown) return null
    const subtasks = (whole?.subtasks ?? shown.children ?? []).filter((child) => !isDeleted(child))
    const [first] = whole?.rule ?? []
    const minutes = first ? first.time : (shown.plannedTime ?? null)
    const created: CreatedTask = {
      ...{ id: task, title: shown.title },
      day: first ? first.from : (shown.scheduledOn ?? null),
      time: minutes === null ? null : formatPlannedTime(minutes),
      project: shown.project?.id ?? null,
      labels: (shown.labels ?? []).map(({ id }) => id),
      repeat: first?.repeat ?? null,
      subtasks: subtasks.map((child) => ({ id: child.taskId, title: child.title })),
    }
    const rows = [...family.rows, ...family.children, ...family.subtasks]
    const own = rows.map((row) => listing.toDetails(row, catalog))
    const ids = JSON.stringify([...new Set(rows.map((row) => row.task_id))])
    const worked = await tx.getOptional(
      `SELECT id FROM time_tool_results WHERE ${among('task_id')} LIMIT 1`,
      [ids],
    )
    return {
      created,
      isDeleted: isDeleted(shown),
      isTouched:
        worked !== null ||
        (whole?.rule.length ?? 1) > 1 ||
        [...own, ...(whole?.kept ?? [])].some(isChosen) ||
        own.some(({ note, priority, pomodoroPlan }) => note || priority || pomodoroPlan),
    }
  }

  const randomIds = (): NewTaskIds => ({ task: newId(), occurrence: newId(), child: () => newId() })

  /**
   * Writes a new task with its occurrence and its subtasks in the transaction of a command. `made` gives it ids
   * of its own and the moment of the creation, for one that every device makes the same.
   */
  async function addTask(
    tx: Transaction,
    {
      title,
      day,
      project,
      labels,
      priority,
      note,
      plannedTime,
      repeat,
      pomodoroPlan = null,
      children,
    }: Omit<TaskDraft, 'newChild'>,
    { ids, at: createdAt }: { ids: NewTaskIds; at: Date } = { ids: randomIds(), at: now() },
  ): Promise<TaskOccurrence> {
    for (const plan of [pomodoroPlan, ...children.map((child) => child.pomodoroPlan)])
      if (plan) assertPlan(plan)
    const catalog = await readCatalog(tx)
    const shownProject = assertTakesTasks(catalog, project)
    const rule = repeat && day !== null ? newRule(day, repeat, plannedTime) : null
    const created = await insertTask(
      tx,
      {
        title,
        ...(rule ? { recurrence: storedRule(rule) } : {}),
        ...(priority !== null ? { priority } : {}),
        ...(note !== null ? { note } : {}),
        ...(pomodoroPlan ? { pomodoro_plan: storedPlan(pomodoroPlan) } : {}),
        ...(project !== null ? { project_id: project } : {}),
        created_at: createdAt.toISOString(),
      },
      // A series has the rows only of the days something was done with, or that a new subtask refers to.
      rule
        ? null
        : { scheduled_on: day, ...(plannedTime !== null ? { planned_time: plannedTime } : {}) },
      assignable(catalog, labels),
      ids,
    )
    const whole = { ...created, priority, project: shownProject }
    const task: TaskOccurrence = rule
      ? currentOccurrence({ task: whole, rule, kept: [] }, localDay(createdAt))
      : { ...whole, scheduledOn: day, plannedTime }
    if (children.length > 0) await keepRow(tx, task.id)
    const added: TaskOccurrence[] = []
    for (const [index, child] of children.entries()) {
      // The moment of the creation keeps the order they were entered in.
      const moment = new Date(createdAt.getTime() + index + 1)
      added.push(await addChildTask(tx, task, child, catalog, moment, ids.child(index)))
    }
    return { ...task, children: added }
  }

  /** Writes a new subtask of `parent`, which takes one. */
  async function addChildTask(
    tx: Transaction,
    parent: TaskOccurrence,
    { title, note, labels, pomodoroPlan = null }: Omit<DraftChild, 'id'>,
    catalog: Catalog,
    createdAt: Date,
    taskId = newId(),
  ): Promise<TaskOccurrence> {
    const created = await insertTask(
      tx,
      {
        title,
        ...(note !== null ? { note } : {}),
        ...(pomodoroPlan ? { pomodoro_plan: storedPlan(pomodoroPlan) } : {}),
        parent_id: parent.taskId,
        created_at: createdAt.toISOString(),
      },
      { parent_occurrence_id: parent.id },
      assignable(catalog, labels),
      { task: taskId, occurrence: childOccurrenceId(taskId, parent.id) },
    )
    return ofParent(created, parent)
  }

  /** Writes a task with its only occurrence, or without one with null, and its labels. */
  async function insertTask(
    tx: Transaction,
    task: Values & { title: string },
    occurrence: Values | null,
    labels: TaskLabel[],
    ids: Pick<NewTaskIds, 'task' | 'occurrence'>,
  ) {
    const created = { id: ids.occurrence, taskId: ids.task, title: task.title }
    await writer.insert(tx, 'tasks', { id: created.taskId, owner_id: owner, ...task })
    if (occurrence)
      await writer.insert(tx, 'task_occurrences', {
        id: created.id,
        task_id: created.taskId,
        owner_id: owner,
        ...occurrence,
        completed: 0,
        ...ofTimeZone(),
      })
    for (const { id } of labels) await addLink(tx, created.taskId, id)
    return {
      ...created,
      completed: false,
      skipped: false,
      delivery: listing.created,
      priority: null,
      project: null,
      labels,
      scheduledOn: null,
      plannedTime: null,
      series: null,
      ended: null,
      completedAt: null,
      deletedAt: null,
      parent: null,
      children: [],
    }
  }

  const ofTimeZone = (): Values => {
    const zone = timeZone()
    return zone === null ? {} : { time_zone: zone }
  }

  /** The row of an occurrence of a series, or of a subtask for one, before anything was done with it. */
  function computedRow(occurrence: string): Values | null {
    const child = childPlace(occurrence)
    if (child)
      return {
        task_id: child.task,
        owner_id: owner,
        parent_occurrence_id: child.parent,
        completed: 0,
        ...ofTimeZone(),
      }
    const place = occurrencePlace(occurrence)
    return (
      place && {
        task_id: place.task,
        owner_id: owner,
        period: place.period,
        source_on: place.on,
        // Nobody chose a day of the week yet.
        ...(place.period === 'week' ? { skipped: 0 } : { scheduled_on: place.on }),
        completed: 0,
        ...ofTimeZone(),
      }
    )
  }
  /** Changes the mark and the skip of an occurrence, which are one group. */
  const changeCompletion = (
    tx: Transaction,
    occurrence: string,
    values: Values,
    onlyWith: string | null = null,
  ) =>
    writer.change(tx, {
      table: 'task_occurrences',
      rowId: occurrence,
      group: 'completed',
      values,
      // Until the user can choose between the local and Focus's completion, it stays.
      joinUnaccepted: false,
      computed: computedRow(occurrence),
      onlyWith,
    })
  async function isSkipped(tx: Transaction, occurrence: string) {
    const row = await tx.getOptional<{ skipped: number | null }>(
      'SELECT skipped FROM task_occurrences WHERE id = ?',
      [occurrence],
    )
    return row?.skipped === 1
  }
  /** Plans an occurrence for `day`, with a time of its own unless it is of a series. */
  const changeSchedule = (
    tx: Transaction,
    occurrence: string,
    { day, plannedTime }: { day: string | null; plannedTime?: number | null },
    { basedOn, onlyWith = null }: { basedOn?: number | undefined; onlyWith?: string | null } = {},
  ) =>
    writer.change(tx, {
      table: 'task_occurrences',
      rowId: occurrence,
      group: 'schedule',
      values: {
        scheduled_on: day,
        ...(plannedTime === undefined ? {} : { planned_time: plannedTime }),
      },
      joinUnaccepted: true,
      basedOn,
      computed: computedRow(occurrence),
      onlyWith,
    })
  /**
   * Plans an occurrence of a series for `day`; null leaves the one of a week open. The time the first
   * one had as a one-off task means nothing without a day, as `scheduled_on` of its row.
   */
  const moveOccurrence = (
    tx: Transaction,
    occurrence: string,
    day: string | null,
    basedOn?: number,
  ) =>
    changeSchedule(
      tx,
      occurrence,
      { day, ...(day === null && isFormer(occurrence) ? { plannedTime: null } : {}) },
      { basedOn },
    )
  /** Whether the occurrence is the one its task had before it became a series. */
  const isFormer = (occurrence: string) => occurrencePlace(occurrence) === null
  /** A change of a rule: its operation for Focus, and whether it stays on this device alone. */
  type RuleChange = { made: string | null; alone: boolean }
  /**
   * Changes the rule of a task from `before`, null for a one-off one. Over a rule Focus did not accept
   * the change stays on this device.
   */
  async function changeRule(
    tx: Transaction,
    task: string,
    before: Recurrence | null,
    rule: Recurrence,
    basedOn?: number,
  ): Promise<RuleChange> {
    const recurrence = storedRule(rule)
    const made = await writer.change(tx, {
      table: 'tasks',
      rowId: task,
      group: 'recurrence',
      values: { recurrence },
      joinUnaccepted: true,
      basedOn,
    })
    const differs = !before || storedRule(before) !== recurrence
    return { made, alone: made === null && differs && owner !== null }
  }
  /**
   * Changes what an occurrence keeps of its schedule because its rule changed: Focus takes it only with
   * the rule, or another device would lose the day without a word. A rule that stays on this device alone
   * changes nothing of it.
   */
  async function resetSchedule(
    tx: Transaction,
    rowId: string,
    values: Values,
    { made, alone }: RuleChange,
    basedOn?: number,
  ) {
    if (alone) return
    await writer.change(tx, {
      table: 'task_occurrences',
      rowId,
      group: 'schedule',
      values,
      joinUnaccepted: true,
      basedOn,
      onlyWith: made,
    })
  }

  /** What `setSchedule` changes: the occurrence as it shows now, and what the user chose. */
  type ScheduleChange = {
    shown: TaskOccurrence
    schedule: TaskSchedule
    basedOn: BasedOn
  }

  /** `setSchedule` of an occurrence of a series: a new day of this one, a new rule from it on. */
  async function changeSeries(
    tx: Transaction,
    series: SeriesPlace,
    { shown, schedule: { day, plannedTime, repeat }, basedOn }: ScheduleChange,
  ) {
    const { id, taskId, scheduledOn = null } = shown
    if (day === null && series.period === 'day') throw new Error(seriesDayProblem)
    // One that another device left outside its week may stay there.
    if (day !== null && day !== scheduledOn && isOutsideWeek(day, { series }))
      throw new Error(weekDayProblem)
    const { repeat: current, unread } = ruleOn(series.rule, series)
    const next = repeat === undefined ? current : repeat
    const changes = plannedTime !== (shown.plannedTime ?? null) || !sameRepeat(next, current)
    // The day the user chose is a choice of its own, whatever becomes of the rule.
    if (day !== scheduledOn) await moveOccurrence(tx, id, day, basedOn.schedule)
    if (!changes) return null
    if (next === null && current === null)
      throw new Error(unread ? unknownRepeatProblem : endedSeriesProblem)
    const rule = changedRule(series.rule, series, { repeat: next, time: plannedTime })
    const made = await changeRule(tx, taskId, series.rule, rule, basedOn.recurrence)
    // The one-off task it becomes is still to do.
    if (next === null && shown.skipped && !made.alone)
      await changeCompletion(tx, id, { skipped: 0 }, made.made)
    if (isFormer(id)) {
      // It is of the first day or week, whichever the rule asks for: the day it had as a day is not one
      // chosen for the week. The time is the one of the rule from now on.
      const opens =
        next?.kind === 'weekly' &&
        scheduledOn === series.on &&
        day === series.on &&
        !shown.completed
      const values: Values = { planned_time: null, ...(opens ? { scheduled_on: null } : {}) }
      await resetSchedule(tx, id, values, made)
    }
    return goesOnWith(tx, id, { past: true })
  }

  /** `setSchedule` of the last occurrence of a series that ended, which is a one-off task. */
  async function changeLast(
    tx: Transaction,
    ended: SeriesPlace,
    { shown, schedule: { day, plannedTime, repeat = null }, basedOn }: ScheduleChange,
  ) {
    const { id, taskId } = shown
    const { rule } = ended
    const ownTime: Values = isFormer(id) ? { planned_time: null } : {}
    if (repeat && day !== null) {
      const resumed = resumedRule(rule, day, { repeat, time: plannedTime })
      const made = await changeRule(tx, taskId, rule, resumed, basedOn.recurrence)
      // It is of its own day or week again, which the rule gives or not; a done one stays where it is.
      const own = ended.period === 'day' ? ended.on : null
      const moves = !shown.completed && shown.scheduledOn !== own
      if (moves || isFormer(id))
        await resetSchedule(
          tx,
          id,
          { ...(moves ? { scheduled_on: own } : {}), ...ownTime },
          made,
          moves ? basedOn.schedule : undefined,
        )
      return goesOnWith(tx, id, { past: false })
    }
    const { scheduledOn = null } = shown
    if (day !== scheduledOn) await moveOccurrence(tx, id, day, basedOn.schedule)
    // Its time is still the one of the rule, which keeps it while there is no date to show it on.
    const isKept = scheduledOn !== null && plannedTime === (shown.plannedTime ?? null)
    if (day === null || isKept) return null
    const last = { ...rule.at(-1)!, time: plannedTime }
    const made = await changeRule(
      tx,
      taskId,
      rule,
      [...rule.slice(0, -1), last],
      basedOn.recurrence,
    )
    if (isFormer(id)) await resetSchedule(tx, id, ownTime, made)
    return null
  }
  /**
   * The occurrence to show instead of `occurrence` after its series changed; null while the lists still
   * show it. With `past` it stays also after its day: the user has it open to change the series. The
   * session goes on with it as well.
   */
  async function goesOnWith(tx: Transaction, occurrence: string, { past }: { past: boolean }) {
    const [shown] = await shownOccurrence(tx, occurrence)
    if (!shown?.series || shown.completed) return null
    const { series, taskId, scheduledOn } = shown
    const today = localDay(now())
    const end = series.period === 'week' ? addDays(series.on, 6) : (scheduledOn ?? series.on)
    // A day ahead is in the lists that far.
    if (isShown(shown) && (past || end >= today)) return null
    const from = past && series.on > today ? series.on : today
    const next = await currentOf(tx, taskId, await readCatalog(tx), from)
    if (next) await handSessionOver(tx, occurrence, next)
    return next
  }

  /** What a session of an occurrence keeps of it. */
  function sessionOwner({ id, taskId, parent, series, ended }: TaskOccurrence): SessionOwner {
    const place = series ?? ended ?? occurrencePlace(parent?.id ?? id)
    return {
      task: taskId,
      occurrence: id,
      parent: parent ? { task: parent.taskId, occurrence: parent.id } : null,
      source: place && { period: place.period, on: place.on },
    }
  }
  /** Gives the occurrence of a session and its parent their rows, if they have none yet. */
  async function keepOwner(tx: Transaction, { occurrence, parent }: SessionOwner) {
    if (parent) await keepRow(tx, parent.occurrence)
    await keepRow(tx, occurrence)
  }
  /** Gives the session of `occurrence`, or of a subtask of it, to the same one of `next`. */
  async function handSessionOver(tx: Transaction, occurrence: string, next: TaskOccurrence) {
    if (next.id === occurrence) return
    const owner = (await readSession(tx))?.owner
    const given: SessionOwner | null =
      owner?.occurrence === occurrence
        ? sessionOwner(next)
        : owner?.parent?.occurrence === occurrence
          ? {
              ...sessionOwner(next),
              task: owner.task,
              occurrence: childOccurrenceId(owner.task, next.id),
              parent: { task: next.taskId, occurrence: next.id },
            }
          : null
    if (!given) return
    await timeTools.setOwner(tx, given)
    // It stays on its day from now on, as one a session began with.
    await keepOwner(tx, given)
  }
  /**
   * Whether the mark of `shown` ends the session: it is what the session is of, or what the lists show in
   * place of that, as the day of today once the day it began on is over.
   */
  async function endsSession(tx: Transaction, shown: TaskOccurrence) {
    const owner = (await readSession(tx))?.owner
    if (owner?.task !== shown.taskId) return false
    if (owner.occurrence === shown.id) return true
    const [own] = await shownOwner(tx, { ...owner, ...owner.parent, parent: null })
    const today = localDay(now())
    const { id: top, taskId } = shown.parent ?? shown
    const current = await currentOf(tx, taskId, await readCatalog(tx), today)
    // The task repeats no more, so this is its only occurrence.
    if (!current) return true
    if (current.id !== top) return false
    if (!own) return true
    const { series } = own
    if (!series) return false
    const gaveWay = series.period === current.series?.period && series.on === current.series.on
    return gaveWay || !isShown(own) || until(own) < today
  }

  /**
   * The occurrence of a repeating task to go on with on the day `today`: the current open one, or the
   * last one once the series ended. Null for a task that does not repeat on this device.
   */
  async function currentOf(
    tx: Transaction,
    task: string,
    catalog: Catalog,
    today: string,
  ): Promise<TaskOccurrence | null> {
    const { tasks, series } = listed(
      await readFamily(tx, 'i.task_id = ?', [task], { children: true }),
      catalog,
    )
    const [whole] = series
    const last = tasks.find(({ ended }) => ended)
    const current = last ?? (whole && withSubtasks(whole, currentOccurrence(whole, today)))
    if (!current) return null
    const { createdAt: _createdAt, ...shown } = current
    return shown
  }
  /** Writes the row of an occurrence of a series that has none. */
  async function keepRow(tx: Transaction, occurrence: string) {
    const computed = computedRow(occurrence)
    if (!computed) return
    const row = await tx.getOptional('SELECT id FROM task_occurrences WHERE id = ?', [occurrence])
    if (!row) await writer.insert(tx, 'task_occurrences', { id: occurrence, ...computed })
  }

  /**
   * Reads the items an occurrence is made of: its row and its repeating task, which it is computed from
   * while it has none. One of a subtask without a row is computed from the one of its parent.
   */
  async function readOccurrence(
    tx: Pick<Transaction, 'getAll'>,
    occurrence: string,
    around: Parameters<typeof readFamily>[3],
  ): Promise<Family<Row>> {
    const task = occurrencePlace(occurrence)?.task
    const own = await readFamily(
      tx,
      `i.id = ? OR (i.of_series = 1 AND i.task_id = ${task ? '?' : '(SELECT task_id FROM task_occurrences WHERE id = ?)'})`,
      [occurrence, task ?? occurrence],
      around,
    )
    const child = childPlace(occurrence)
    if (own.rows.length > 0 || !child) return own
    return readOccurrence(tx, child.parent, { ...around, children: true })
  }
  /** The occurrence among the items `readOccurrence` gave, as `show` reads them; none if it is gone. */
  function shownAs<Shown extends TaskOccurrence>(
    occurrence: string,
    family: Family<Row>,
    catalog: Catalog,
    show: (row: Row, catalog: Catalog) => Shown,
  ): Shown[] {
    const items = withFamily(family, catalog, show)
    const subtasks = family.subtasks.map((row) => ({
      ...show(row, catalog),
      createdAt: row.created_at,
    }))
    const stored = items.filter(({ id }) => id === occurrence)
    if (stored.length > 0) return stored.map((shown) => withSubtasks({ subtasks }, shown))
    const child = childPlace(occurrence)
    if (child) {
      const [parent] = shownAs(child.parent, family, catalog, show)
      const task = family.subtasks.find((row) => row.task_id === child.task)
      return parent && task ? [computedChild(show(task, catalog), parent)] : []
    }
    const place = occurrencePlace(occurrence)
    return items.flatMap((task, index) => {
      const rule = (task.series ?? task.ended)?.rule
      if (family.rows[index]!.of_series === 0 || !rule || !place) return []
      return [withSubtasks({ subtasks }, computedOccurrence({ task, rule }, place))]
    })
  }

  /** The occurrence for its details, a subtask with the plan of its task; null if it is gone. */
  function detailsOf(occurrence: string, family: Family<Row>, catalog: Catalog) {
    const [shown] = shownAs(occurrence, family, catalog, listing.toDetails)
    if (!shown?.parent) return shown ?? null
    const { taskId } = shown.parent
    const task = [...family.parents, ...family.rows].find((row) => row.task_id === taskId)
    return { ...shown, parentPlan: task ? listing.toDetails(task, catalog).pomodoroPlan : null }
  }

  /** What the search looks through; null until it is asked and after each change. */
  let searched: {
    today: string
    /** Whether it has the done days of the series too: only «Выполненные» shows them. */
    withDone: boolean
    read: ReturnType<typeof readSearched>
  } | null = null
  /** The searched texts of the tasks by their ids, each with the title and the note it is made of. */
  let texts = new Map<string, { title: string; note: string | null; key: SearchedText }>()
  const searchListeners = new Set<() => void>()
  let following: Promise<void> | null = null
  /** Forgets what the search read after each change, and tells `searchListeners`. */
  function followSearched() {
    return (following ??= follow().catch((error: unknown) => {
      following = null
      throw error
    }))
    async function follow() {
      const watch = new AbortController()
      const tables = await Promise.all(
        [listing.query('1', byDay), ...Object.values(listing.catalog)].map((each) =>
          database.resolveTables(each),
        ),
      )
      assertOpen()
      watches.add(watch)
      const onChange = () => {
        searched = null
        for (const listener of searchListeners) listener()
      }
      database.onChange({ onChange }, { tables: tables.flat(), signal: watch.signal })
    }
  }
  /** The condition with its parameters of all a search looks through, the past days of the series only if done. */
  const searchedQuery = (today: string, withDone: boolean): [string, unknown[]] => [
    isFound(listing),
    foundParams([mondayOf(today), '9999-12-31'], {
      ...{ completed: withDone ? '' : null, week: null, deleted: true },
    }),
  ]
  async function readSearched(today: string, withDone: boolean) {
    // A change after this read is told, whenever it comes.
    await followSearched()
    const [family, catalog] = await database.readTransaction(async (tx) => [
      await readFamily(tx, ...searchedQuery(today, withDone), { children: true, note: true }),
      toCatalog(await readCatalogRows(tx)),
    ])
    const { rows, children, subtasks } = family
    const current: typeof texts = new Map()
    let begun = performance.now()
    for (const row of [...rows, ...children, ...subtasks]) {
      // One text for all the occurrences of a task.
      if (current.has(row.task_id)) continue
      // Many long notes take a while to read the first time: the window or the screen goes on.
      if (performance.now() - begun > searchSlice) {
        await new Promise<void>((resume) => setTimeout(resume))
        assertOpen()
        begun = performance.now()
      }
      const { taskId, title, note } = listing.toDetails(row, catalog)
      const kept = texts.get(taskId)
      // Most of them stay as they were.
      current.set(
        taskId,
        kept?.title === title && kept.note === note
          ? kept
          : { title, note, key: { title: searchKey(title), note: searchKey(notePlainText(note)) } },
      )
    }
    texts = current
    return {
      ...listed(family, catalog),
      labels: catalog.labels.map(({ label }) => label),
      projects: catalog.projects,
      textOf: (task: string) => current.get(task)?.key ?? { title: '', note: '' },
    }
  }

  /** The ones of `tasks` the space still has, by their ids. */
  async function stillThere(tx: Transaction, tasks: readonly string[]) {
    const found = await tx.getAll<{ task_id: string }>(
      `SELECT task_id FROM (${listing.query(among('i.task_id'), byDay)})`,
      [JSON.stringify(tasks)],
    )
    const there = new Set(found.map((row) => row.task_id))
    return tasks.filter((task) => there.has(task))
  }

  const storedDraftOf = (from: Pick<Transaction, 'getOptional'>) =>
    from.getOptional<StoredDraft>('SELECT * FROM task_draft WHERE id = ?', [draftRow])

  /** Writes `values` into the only row `id` of a local table, which its first write creates. */
  async function writeOnly(tx: Transaction, table: WrittenTable, id: string, values: Values) {
    const kept = await tx.getOptional(`SELECT id FROM ${table} WHERE id = ?`, [id])
    if (kept) await updateRow(tx, table, id, values)
    else await insertRow(tx, table, { id, ...values })
  }

  /** Writes the link that gives the task `task` the label `label`, which it does not have. */
  const addLink = (tx: Transaction, task: string, label: string) =>
    writer.insert(tx, 'task_labels', {
      id: labelLinkId(task, label),
      owner_id: owner,
      task_id: task,
      label_id: label,
    })

  /** The stored links of a task or of a label. */
  const linksOf = (tx: Transaction, side: 'task_id' | 'label_id', id: string) =>
    tx.getAll<{ id: string; task_id: string }>(
      `SELECT id, task_id FROM task_labels WHERE ${side} = ? ORDER BY id`,
      [id],
    )

  /** Deletes a label at the moment `at`, or brings it back with null. */
  const changeDeletion = (tx: Transaction, label: string, at: string | null) =>
    writer.change(tx, {
      table: 'labels',
      rowId: label,
      group: 'deleted',
      values: { deleted_at: at },
      joinUnaccepted: true,
    })

  async function readCatalogRows(tx: Pick<Transaction, 'getAll'>): Promise<CatalogRows<EntityRow>> {
    return {
      projects: await tx.getAll(listing.catalog.projects),
      labels: await tx.getAll(listing.catalog.labels),
      links: await tx.getAll(listing.catalog.links),
    }
  }
  function toCatalog(rows: CatalogRows<EntityRow>): Catalog {
    const projects = rows.projects.map(listing.toProject)
    const labels = rows.labels
      .map(listing.toLabel)
      .filter(({ deleted }) => !deleted)
      .sort((a, b) => compareCreated(a.label, b.label))
    const labelled = new Map<string, Set<string>>()
    for (const { task_id: task, label_id: label } of rows.links)
      labelled.set(task, (labelled.get(task) ?? new Set()).add(label))
    return {
      projects: new Map(projects.map((listed) => [listed.project.id, listed])),
      labels,
      labelsOf(task) {
        const ids = labelled.get(task)
        return ids ? labels.map(({ label }) => label).filter(({ id }) => ids.has(id)) : []
      },
    }
  }
  const readCatalog = async (tx: Pick<Transaction, 'getAll'>) =>
    toCatalog(await readCatalogRows(tx))

  /** The labels tasks can get, see `takesLinks`; with `ids` only these. */
  const assignable = ({ labels }: Catalog, ids?: readonly string[]) =>
    labels
      .filter(takesLinks)
      .map(({ label }) => label)
      .filter(({ id }) => ids === undefined || ids.includes(id))

  /** The project a task goes to, refused if it takes none; null is «Без проекта». */
  function assertTakesTasks({ projects }: Catalog, project: string | null) {
    if (project === null) return null
    const known = projects.get(project)
    const problem = chosenProjectProblem(
      project,
      known ? [{ ...known.project, delivery: known.delivery }] : [],
    )
    if (!known || problem) throw new Error(problem ?? '')
    return known.project
  }

  /**
   * Refuses a change of a task this device shows as deleted or in an archived project, and one of what
   * a subtask has from its parent. A deleted task may be deleted
   * again, but not a subtask apart from its deleted parent.
   */
  async function assertEditable(tx: Transaction, task: string, group: string) {
    const [shown] = await shownTask(tx, task)
    if (shown) assertTakesChanges(shown, group)
  }
  function assertTakesChanges(shown: TaskOccurrence, group?: string) {
    const again = group === 'deleted' && restoreProblem(shown) === null
    if (isDeleted(shown) && !again) throw new Error(taskDeletedProblem)
    if (isArchived(shown)) throw new Error(projectArchivedProblem)
    if (shown.parent && group && ['project', 'priority', 'schedule'].includes(group))
      throw new Error(ownOfParentProblem)
  }
  async function assertRestorable(tx: Transaction, task: string) {
    const [shown] = await shownTask(tx, task)
    const problem = shown && restoreProblem(shown)
    if (problem) throw new Error(problem)
  }
  const shownTask = async (tx: Transaction, task: string) =>
    shownWith(await readFamily(tx, ofTask, [task], { children: false }), await readCatalog(tx))
  async function shownOccurrence(tx: Pick<Transaction, 'getAll'>, occurrence: string) {
    const family = await readOccurrence(tx, occurrence, { children: false })
    return shownAs(occurrence, family, await readCatalog(tx), listing.toOccurrence)
  }

  /** What a session is of. Its ids are made anew: after a restart nothing else tells what they are of. */
  function shownOwner(tx: Pick<Transaction, 'getAll'>, session: SessionOwner) {
    const { task, occurrence, parent, source } = session
    if (source) occurrenceId(parent?.task ?? task, source)
    if (parent) childOccurrenceId(task, parent.occurrence)
    return shownOccurrence(tx, occurrence)
  }

  type NewEntity = { id: string; name: string; color: ProjectColor | null; at: Date }
  const entityRow = ({ id, name, color, at }: NewEntity): Values => ({
    ...{ id, owner_id: owner, name, ...(color !== null ? { color } : {}) },
    created_at: at.toISOString(),
  })
  /** Writes a new project with a valid name. */
  async function addProject(tx: Transaction, project: NewEntity): Promise<TaskProject> {
    const { id, name, color, at } = project
    await writer.insert(tx, 'projects', { ...entityRow(project), archived: 0 })
    return { id, name, color, archived: false, createdAt: at.toISOString() }
  }
  /** Changes one group of a project; over one Focus did not accept, its local side. */
  async function changeProject(
    tx: Transaction,
    project: string,
    group: 'name' | 'color' | 'archived',
    values: Values,
    basedOn?: number,
  ) {
    const change = { table: 'projects', rowId: project, group, values, basedOn } as const
    await writer.change(tx, { ...change, joinUnaccepted: true })
  }
  /** See `TaskSpace.archiveProject`. */
  async function archiveProject(tx: Transaction, project: string) {
    const working = (await readSession(tx))?.owner
    const [shown] = working ? await shownOwner(tx, working) : []
    if (shown?.project?.id === project) throw new Error(activeSessionProblem)
    await changeProject(tx, project, 'archived', { archived: 1 })
  }
  /** Writes a new label with a valid name that no other one has. */
  async function addLabel(tx: Transaction, label: NewEntity): Promise<TaskLabel> {
    const { id, name, color, at } = label
    await writer.insert(tx, 'labels', entityRow(label))
    return { id, name, color, createdAt: at.toISOString() }
  }
  /** See `TaskSpace.renameLabel`. */
  async function nameLabel(tx: Transaction, label: string, name: string, basedOn?: number) {
    const { labels } = await readCatalog(tx)
    // One that Focus refused to create takes no tasks, so its name is free.
    const named = labels.filter((each) => each.label.id === label || takesLinks(each))
    const problem = labelNameProblem(
      name,
      named.map((each) => each.label),
      label,
    )
    await writer.change(tx, {
      table: 'labels',
      rowId: label,
      group: 'name',
      values: { name: validLine(name, problem) },
      joinUnaccepted: true,
      basedOn,
    })
  }
  /** See `TaskSpace.deleteLabel`. */
  async function removeLabel(tx: Transaction, label: string): Promise<DeletedLabel> {
    const { labels } = await readCatalog(tx)
    if (!labels.some((known) => known.label.id === label)) throw new Error(labelGone)
    const deletion = await changeDeletion(tx, label, now().toISOString())
    const links = await linksOf(tx, 'label_id', label)
    for (const { id } of links) await writer.remove(tx, 'task_labels', id, deletion)
    return { label, tasks: links.map((link) => link.task_id) }
  }
  /** See `TaskSpace.undoDeleteLabel`. */
  async function bringLabelBack(tx: Transaction, { label, tasks }: DeletedLabel) {
    await changeDeletion(tx, label, null)
    const kept = new Set((await linksOf(tx, 'label_id', label)).map((link) => link.task_id))
    for (const task of tasks) {
      const there = await tx.getOptional('SELECT id FROM tasks WHERE id = ?', [task])
      if (there && !kept.has(task)) await addLink(tx, task, label)
    }
  }

  /**
   * Changes one group of a task; over one Focus did not accept, its local side. A deleted task
   * takes only its restoration, and so does one of an archived project. `check` refuses the values themselves.
   */
  async function changeTask(
    task: string,
    group: string,
    values: Values,
    basedOn?: number,
    check: (tx: Transaction) => Promise<unknown> = async () => {},
  ) {
    await opening
    await write((tx) => changeTaskIn(tx, task, group, values, basedOn, check))
  }
  async function changeTaskIn(
    tx: Transaction,
    task: string,
    group: string,
    values: Values,
    basedOn: number | undefined,
    check: (tx: Transaction) => Promise<unknown>,
  ) {
    if (values.deleted_at === null) await assertRestorable(tx, task)
    else await assertEditable(tx, task, group)
    await check(tx)
    await writer.change(tx, {
      table: 'tasks',
      rowId: task,
      group,
      values,
      joinUnaccepted: true,
      basedOn,
    })
  }

  /**
   * Reads the items of `where`, with their notes if asked, and what shows around them: always the
   * parents of subtasks, whose project and day they have, and with `children` the subtasks of tasks. The
   * ones an occurrence of a series has with a row are always read: a done one keeps it, see `isShown`.
   */
  async function readFamily(
    tx: Pick<Transaction, 'getAll'>,
    where: string,
    params: unknown[],
    { children, note = false }: { children: boolean; note?: boolean },
  ): Promise<Family<Row>> {
    const rows = await tx.getAll<Row>(listing.query(where, byDay, { note }), params)
    const read = async (query: string, ids: readonly string[]) =>
      ids.length === 0 ? [] : tx.getAll<Row>(query, [JSON.stringify(ids)])
    const parents = new Set(rows.flatMap((row) => row.parent_occurrence_id ?? []))
    const repeating = repeatingIn(rows)
    const own = rows.filter(
      (row) =>
        row.of_series === 0 &&
        row.parent_occurrence_id === null &&
        (children || repeating.has(row.task_id)),
    )
    return {
      rows,
      parents: await read(listing.query(among('i.id'), byDay), [...parents]),
      children: await read(
        listing.query(among('i.parent_occurrence_id'), byCreation, { note }),
        own.map(({ id }) => id),
      ),
      subtasks: children ? await read(listing.subtasks({ note }), [...repeating]) : [],
    }
  }

  /** What `tasks` are now, of the ones the space has: a subtask is of the project of its parent. */
  async function readReported(tx: Pick<Transaction, 'getAll'>, tasks: readonly string[]) {
    type Reported = {
      id: string
      title: string
      parent_id: string | null
      project_id: string | null
    }
    const read = (ids: readonly string[]) =>
      tx.getAll<Reported>(listing.reported, [JSON.stringify([...new Set(ids)])])
    const own = await read(tasks)
    const parents = await read(own.flatMap(({ parent_id: parent }) => parent ?? []))
    const parentOf = new Map(parents.map((parent) => [parent.id, parent]))
    return own.map(({ id, title, parent_id: of, project_id: project }) => {
      const parent = parentOf.get(of ?? '')
      return {
        ...{ id, title, project: parent ? parent.project_id : project },
        parent: parent ? { task: parent.id, title: parent.title } : null,
      }
    })
  }

  /** The ids of the repeating tasks among the rows. */
  const repeatingIn = (rows: readonly Row[]) =>
    new Set(rows.filter((row) => row.of_series === 1).map((row) => row.task_id))

  /** The rows as `show` reads them, each with its parent or the subtasks it has with a row. */
  function withFamily<Shown extends TaskOccurrence>(
    { rows, parents, children }: Family<Row>,
    catalog: Catalog,
    show: (row: Row, catalog: Catalog) => Shown,
  ): Shown[] {
    const occurrence = (row: Row) => listing.toOccurrence(row, catalog)
    const parentOf = new Map(parents.map((row) => [row.id, occurrence(row)]))
    const childrenOf = new Map<string, TaskOccurrence[]>()
    for (const row of children) {
      const child = occurrence(row)
      // One deleted by itself is in «Удалённые» apart from its parent.
      if (isDeleted(child)) continue
      const id = row.parent_occurrence_id!
      childrenOf.set(id, [...(childrenOf.get(id) ?? []), child])
    }
    return rows.map((row) => {
      const shown = show(row, catalog)
      const parent = parentOf.get(row.parent_occurrence_id ?? '')
      if (parent) return ofParent(shown, parent)
      const own = childrenOf.get(row.id) ?? []
      return { ...shown, children: own.map((child) => ofParent(child, shown)) }
    })
  }
  const toDetails = (family: Family<Row>, catalog: Catalog) =>
    withFamily(family, catalog, listing.toDetails)

  /**
   * The occurrences of rows with the moments their tasks were created, for the order.
   */
  function shownWith(family: Family<Row>, catalog: Catalog) {
    return withFamily(family, catalog, (row) => ({
      ...listing.toOccurrence(row, catalog),
      createdAt: row.created_at,
    }))
  }

  /** A series that `listed` collects. */
  type Whole = Series<ListedOccurrence> & { kept: ListedOccurrence[]; subtasks: SeriesSubtask[] }

  /**
   * `shownWith` for a list, with the series apart. It has a subtask apart from its parent only once it
   * was deleted.
   */
  function listed({ rows, ...around }: Family<Row>, catalog: Catalog): Listed {
    const repeating = repeatingIn(rows)
    const ofSeries = new Set(
      around.parents.filter((row) => repeating.has(row.task_id)).map(({ id }) => id),
    )
    // A deleted subtask of a series has a row for each day it was marked on; its series tells it once.
    const own = rows.filter(
      (row) =>
        row.parent_occurrence_id === null ||
        (!ofSeries.has(row.parent_occurrence_id) && isDeleted(listing.toOccurrence(row, catalog))),
    )
    const tasks: ListedOccurrence[] = []
    const kept: ListedOccurrence[] = []
    const series = new Map<string, Whole>()
    shownWith({ rows: own, ...around }, catalog).forEach((shown, index) => {
      const place = shown.series ?? shown.ended
      // A task without a repeat on this device: Focus refused it, and the task is a one-off one.
      if (own[index]!.of_series === 0) (place ? kept : tasks).push(shown)
      else if (place)
        series.set(shown.taskId, { task: shown, rule: place.rule, kept: [], subtasks: [] })
    })
    for (const occurrence of kept) series.get(occurrence.taskId)?.kept.push(occurrence)
    for (const row of around.subtasks)
      series
        .get(row.parent_id ?? '')
        ?.subtasks.push({ ...listing.toOccurrence(row, catalog), createdAt: row.created_at })
    const parted = [...series.values()].map(withoutLast)
    return {
      tasks: [
        ...tasks,
        ...parted.flatMap(({ last, series: ended }) => [
          ...last,
          ...last.slice(0, 1).flatMap((occurrence) => deletedSubtasks(ended, occurrence)),
        ]),
      ],
      series: parted.map((each) => each.series),
    }
  }

  /** The occurrences planned for the days from `from` to `through`. */
  const plannedBetween = ({ tasks, series }: Listed, from: string, through: string) =>
    [
      ...tasks.filter(({ scheduledOn }) => {
        const day = scheduledOn ?? ''
        return day >= from && day <= through
      }),
      ...series.flatMap((each) =>
        occurrencesBetween(each, from, through).map((shown) => withSubtasks(each, shown)),
      ),
    ].filter((shown) => !isDeleted(shown))

  /** Every project in order with its open tasks out of `opened`, which has all of them. */
  const projectItems = (today: string, opened: Listed, { projects }: Catalog): ProjectListItem[] =>
    [...projects.values()]
      .sort((a, b) => compareCreated(a.project, b.project))
      .map(({ project, ...sent }) => ({
        ...project,
        ...sent,
        open: listItems(
          { project: project.id },
          today,
          opened.tasks,
          noFilter,
          opened.series,
        ).filter(isOpen).length,
      }))
  const labelItems = ({ labels }: Catalog): LabelListItem[] =>
    labels.map(({ label, delivery, revisions }) => ({ ...label, delivery, revisions }))

  function assertList(list: ListContext, today: string) {
    if (!isListContext(list)) throw new Error('Неизвестный список задач.')
    assertDay(today)
  }
  function assertPeriod({ from, through }: PeriodDays, today: string) {
    for (const day of [from, through, today]) assertDay(day)
    if (through < from || through >= addDays(from, longestPeriod))
      throw new Error('Период должен быть не длиннее шести недель.')
  }

  /** The condition with its parameters of what a list may show, and what it shows out of that. */
  const listQuery = (
    list: ListContext,
    today: string,
    filter: ListFilter,
    /** The moment the done ones are read since, if the list has any; '' for all of them. */
    since = '',
  ): [string, unknown[]] => {
    const days = listDays(list, today, filter)
    return [
      listCondition(listing, `(i.completed = 0 OR ${listing.hasOpenChildren})`),
      listParams({ ...days, completed: days.completed === null ? null : since }),
    ]
  }
  const itemsIn =
    (list: ListContext, today: string, filter: ListFilter) =>
    (family: Family<Row>, catalog: Catalog) => {
      const { tasks, series } = listed(family, catalog)
      return listItems(list, today, tasks, workingOf(list, filter, catalog), series)
    }
  /** What of a filter works in a list, as an archived project shows its open tasks whatever the period. */
  function workingOf(list: ListContext, filter: ListFilter, catalog: Catalog) {
    const project = catalog.projects.get(listProject(list) ?? '')?.project ?? null
    const labels = catalog.labels.map(({ label }) => label)
    return workingFilter(filter, list, labels, project)
  }

  /** The items of a list of the done ones, `most` of the last marked at most, and whether there are older. */
  const partOf = (items: TaskListItem[], { since, most }: { since: string; most: number }) => {
    const read = items.filter(({ completedAt }) => (completedAt ?? '') >= since)
    return { items: read.slice(0, most), hasMore: since !== '' || read.length > most }
  }
  /**
   * Reads a list of the done ones back to the moment that gives `most` of them. The history grows for years,
   * and each change reads the list anew: only a filter that finds little goes further back.
   */
  async function readDone(
    tx: Pick<Transaction, 'getAll'>,
    { list, filter, most }: { list: ListContext; filter: ListFilter; most: number },
    today: string,
    catalog: Catalog,
  ) {
    for (let marks = most; ; marks *= 16) {
      const [oldest] = await tx.getAll<{ completed_at: string }>(
        `SELECT completed_at FROM task_occurrences
          WHERE completed_at > '' AND completed = 1 AND +parent_occurrence_id IS NULL
          ORDER BY completed_at DESC LIMIT 1 OFFSET ?`,
        [marks],
      )
      const since = oldest?.completed_at ?? ''
      const query = listQuery(list, today, filter, since)
      const family = await readFamily(tx, ...query, { children: true })
      const { items } = partOf(itemsIn(list, today, filter)(family, catalog), { since, most })
      if (since === '' || items.length === most) return { family, part: { since, most } }
    }
  }

  /** The same for the days of the calendar. */
  const periodQuery = ({ from, through }: PeriodDays, today: string): [string, unknown[]] => [
    listCondition(listing, `(i.completed = 0 OR ${listing.hasOpenChildren})`),
    listParams({
      ...{ ...listDays('today', from), to: through, openBefore: null, undated: true },
      week: mondayOf(today),
    }),
  ]
  const periodItems =
    (period: PeriodDays, today: string) => (family: Family<Row>, catalog: Catalog) =>
      periodGroups(listed(family, catalog), period, today)
  function periodGroups(
    { tasks, series }: Listed,
    { from, through }: PeriodDays,
    today: string,
  ): PeriodTasks {
    const shownItems = (occurrences: ListedOccurrence[]) =>
      occurrences
        .sort(compareListed)
        .map(({ createdAt: _createdAt, ...shown }) => asListItem('all', today, shown))
    const without = ({ scheduledOn = null, deletedAt = null, ...shown }: ListedOccurrence) =>
      scheduledOn === null && deletedAt === null && hasOpen(shown) && !isArchived(shown)
    return {
      planned: shownItems(
        plannedBetween({ tasks, series }, from, through).filter(
          (shown) => shown.completed || !isArchived(shown),
        ),
      ),
      undated: shownItems(tasks.filter(without)),
      week: shownItems(
        series
          .flatMap((each) => {
            const current = undatedWeek(each, today)
            return current ? [withSubtasks(each, current)] : []
          })
          .filter(without),
      ),
    }
  }

  /** The title and the note of each task of a family that was read with the notes. */
  const notesOf = ({ rows, children, subtasks }: Family<Row>, catalog: Catalog) =>
    new Map(
      [...rows, ...children, ...subtasks].map((row) => {
        const { taskId, title, note } = listing.toDetails(row, catalog)
        return [taskId, { title, note }]
      }),
    )
  /** The tasks the Assistant looks for among, see `ReadsPorts.readRange`. */
  async function readRange(
    tx: Pick<Transaction, 'getAll'>,
    range: TaskRange,
    today: string,
    withNotes: boolean,
  ) {
    const query =
      range.kind === 'all'
        ? searchedQuery(today, false)
        : range.kind === 'days'
          ? periodQuery(range.days, today)
          : listQuery(range.list, today, range.filter, range.since)
    const family = await readFamily(tx, ...query, { children: true, note: withNotes })
    const catalog = await readCatalog(tx)
    const notes = withNotes ? notesOf(family, catalog) : new Map<string, never>()
    return {
      ...listed(family, catalog),
      textOf(task: string): SearchedText {
        const { title, note } = notes.get(task) ?? { title: '', note: null }
        return { title: searchKey(title), note: searchKey(notePlainText(note)) }
      },
    }
  }

  /**
   * Watches what `readRows` reads, all of it from the tables of `source`, and the projects and labels
   * of the space, and calls `listener` with what `present` makes of them, now, after every change of
   * the tables and when `relist` asks. All are read in one transaction: a task never comes from
   * another moment than its project, its labels and its parent.
   */
  function watchRead<T, R>(
    source: [query: string, params: unknown[]],
    readRows: (tx: Pick<Transaction, 'getAll'>) => Promise<R>,
    present: (rows: R, catalog: Catalog) => T,
    listener: (value: T) => void,
    onError?: (error: Error) => void,
  ) {
    const { projects, labels, links } = listing.catalog
    return watchTables(
      [source, [projects], [labels], [links]],
      async (tx) => ({ rows: await readRows(tx), catalog: await readCatalogRows(tx) }),
      ({ rows, catalog }) => present(rows, toCatalog(catalog)),
      listener,
      onError,
    )
  }

  /**
   * Watches what `readAll` reads in one transaction from the tables of `sources`, as `watchRead`, and
   * reads it anew too when what `also` subscribes to changes. What was read before a command has written is
   * read anew instead of told: whoever gave the command would see their change taken back for a moment.
   */
  function watchTables<T, R>(
    sources: readonly [query: string, params?: unknown[]][],
    /** `reads` are the ones of the moment before the transaction, see `readOnce`. */
    readAll: (tx: Pick<Transaction, 'getAll' | 'getOptional'>, reads: Reads) => Promise<R>,
    present: (read: R) => T,
    listener: (value: T) => void,
    onError?: (error: Error) => void,
    also?: (changed: () => void) => () => void,
  ) {
    assertOpen()
    const watch = new AbortController()
    watches.add(watch)
    let begun = 0
    let read: { all: R; turn: number; writesBefore: number } | null = null
    const list = () => {
      if (!read || watch.signal.aborted) return
      if (read.writesBefore !== writes) return void onChange()
      listener(present(read.all))
    }
    listings.add(list)
    watch.signal.addEventListener('abort', () => listings.delete(list))
    const failed = (error: unknown) => {
      if (!watch.signal.aborted) onError?.(error as Error)
    }
    async function onChange() {
      if (watch.signal.aborted) return
      const [turn, writesBefore, reads] = [(begun += 1), writes, lastReads]
      try {
        const all = await database.readTransaction((tx) => readAll(tx, reads))
        // A later one was faster.
        if (read && read.turn > turn) return
        read = { all, turn, writesBefore }
      } catch (error) {
        return failed(error)
      }
      list()
    }
    void opening
      .then(async () => {
        if (watch.signal.aborted) return
        const tables = await Promise.all(sources.map((each) => database.resolveTables(...each)))
        if (also)
          watch.signal.addEventListener(
            'abort',
            also(() => void onChange()),
          )
        database.onChange(
          { onChange },
          { tables: tables.flat(), signal: watch.signal, triggerImmediate: true },
        )
      })
      .catch(failed)
    return () => {
      watch.abort()
      watches.delete(watch)
    }
  }

  /** Lists every watch anew, as after a change the rows do not show. */
  function relist() {
    searched = null
    for (const list of listings) list()
  }

  return {
    space,
    assertOpen,
    get closed() {
      return closed
    },
    relist,
    /** Ends the commands and watches. */
    end() {
      closed = true
      timeTools.end()
      stopForgetting()
      lastReads = new Map()
      searchListeners.clear()
      searched = null
      texts = new Map()
      for (const watch of watches) watch.abort()
      watches.clear()
    },
    /** Closes the file; one that could not be opened has nothing to close. */
    async closeFile() {
      const isOpen = await database.waitForReady().then(
        () => true,
        () => false,
      )
      if (isOpen) await database.close()
    },
  }
}
