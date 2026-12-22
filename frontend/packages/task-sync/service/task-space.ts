import type { CommonPowerSyncDatabase, Transaction } from '@powersync/common'

import { isCalendarDay } from '../model/calendar-day.ts'
import { firstLoadOf, type FirstLoad } from '../model/first-load.ts'
import {
  countedDays,
  isDeleted,
  isTaskList,
  listCounts,
  listDays,
  listItems,
  type ListDays,
  type TaskList,
  type TaskListCounts,
  type TaskListItem,
} from '../model/task-lists.ts'
import { readDraft, storedDraft, type StoredDraft, type TaskDraft } from '../model/task-draft.ts'
import { validNote } from '../model/task-note.ts'
import { assertPriority, type TaskPriority } from '../model/task-priority.ts'
import type { TaskSchedule } from '../model/task-schedule.ts'
import type { TaskDelivery, TaskDetails, TaskOccurrence } from '../model/task-schema.ts'
import type { StoredValue, SyncedTableName } from '../model/task-tables.ts'
import { validTitle } from '../model/task-title.ts'
import { readView, storedView, type StoredView, type ViewState } from '../model/view-state.ts'

export type Values = Record<string, StoredValue>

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
   * The revision of the group the user began the change on; without it, the one this device holds
   * now. The guest has no revisions.
   */
  basedOn?: number | undefined
}

/**
 * How a space writes its rows, inside the writing transaction of a command. The account records
 * an operation for Focus with each write; the guest writes the rows as they are.
 */
export type ChangeWriter = {
  insert(tx: Transaction, table: SyncedTableName, values: Values): Promise<void>
  /** Changes a group of a row; setting the values the row already shows records nothing. */
  change(tx: Transaction, change: GroupChange): Promise<void>
  /** Removes a row for good with everything the space keeps about it; a missing one is none. */
  remove(tx: Transaction, table: SyncedTableName, rowId: string): Promise<void>
}

/** A listed row: an occurrence with the moment its task was created. */
export type ListedRow = { created_at: string | null }

/**
 * Whether the items have the `note` of their task. It may be long and no list shows it, so only the
 * details read it.
 */
export type ItemFields = { note: boolean }

/**
 * How a space lists occurrences and how a row reads. The items of `query` have the columns
 * `id`, `task_id`, `scheduled_on`, `completed` and `deleted_at` for `where` and `order`.
 */
export type Listing<Row extends ListedRow> = {
  query: (where: string, order: string, fields?: ItemFields) => string
  /**
   * A condition on an item whose shown values may differ from its stored ones, so a list keeps
   * it whatever its stored day, completion or deletion; false for the guest.
   */
  mayDiffer: string
  toOccurrence: (row: Row) => TaskOccurrence
  toDetails: (row: Row) => TaskDetails
  /** Selects `present`: 1 if the space has any task that is not deleted, else 0. */
  anyTask: string
  /** The delivery of a task just created. */
  created: TaskDelivery
}

export type TaskSpace = {
  /**
   * Creates a one-off task with its occurrence on `day` (`YYYY-MM-DD`), or without a date with
   * null, in one local transaction.
   */
  createTask(input: { title: string; day: string | null }): Promise<TaskOccurrence>
  /**
   * Undoes the creation of a task (`taskId`), whether by `createTask` or from the draft: the task
   * and its occurrence are gone for good, not moved to «Удалённые», with every change made
   * since, on another device too. An account sends the deletion to Focus after the creation if that
   * still waits. Without such a task it does nothing, so it can be repeated.
   */
  undoCreation(task: string): Promise<void>
  /**
   * Removes a task (`taskId`) whose creation Focus refused, which only this device has: nothing of
   * it stays, not in «Удалённые» either, and nothing is sent. `awaitsChoice(deliveries.deleted)`
   * tells such a task; any other one is refused.
   */
  discardRefused(task: string): Promise<void>
  /**
   * Moves a task (`taskId`) to «Удалённые» with the moment of the deletion: every other list, the
   * counts and `watchDay` leave it out, and its other fields cannot be changed. Its rows stay with
   * the title it had, for its focus history. An account sends the change to Focus with the
   * revision it was made on, so it joins changes of other fields on another device and conflicts
   * with a restoration there. Deleting a deleted task keeps its first moment.
   */
  deleteTask(task: string): Promise<void>
  /** Brings a deleted task back to its lists exactly as it was; also undoes `deleteTask`. */
  restoreTask(task: string): Promise<void>
  /**
   * Marks or unmarks an occurrence at once with the moment of the mark; unmarking clears it.
   * An account sends the change to Focus with the revision of the completion it was made on.
   * Setting the current value records nothing.
   */
  setCompleted(occurrence: string, completed: boolean): Promise<void>
  /**
   * Plans a one-off occurrence for another day or «Без даты», with a time or without one, as one
   * change; the completion, its moment and the focus history stay. It shows at once in the lists of
   * its day; an account sends it to Focus. Over a schedule Focus did not accept, it changes the
   * local side, which stays on this device (ADR-0012).
   *
   * `basedOn` is `TaskDetails.revisions.schedule` from when the user opened «Расписание»: a day or
   * a time that came from another device since then is a conflict, not overwritten, see
   * `renameTask`.
   */
  setSchedule(occurrence: string, schedule: TaskSchedule, basedOn?: number): Promise<void>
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
   * Calls `listener` with one occurrence for its details, live, whatever list shows it; null once
   * the space has no such occurrence.
   */
  watchTask(
    occurrence: string,
    listener: (details: TaskDetails | null) => void,
    onError?: (error: Error) => void,
  ): () => void
  /**
   * Calls `listener` with the day's tasks, the deleted ones left out, now and after every local or
   * synced change. Kept for the installed phone build; the lists use `watchList`.
   */
  watchDay(
    day: string,
    listener: (tasks: TaskOccurrence[]) => void,
    onError?: (error: Error) => void,
  ): () => void
  /**
   * Calls `listener` with the items of `list` for the local day `today` (`YYYY-MM-DD`), grouped
   * and in order, now and after every local or synced change. A new day takes a new watch.
   */
  watchList(
    list: TaskList,
    today: string,
    listener: (items: TaskListItem[]) => void,
    onError?: (error: Error) => void,
  ): () => void
  /** Calls `listener` with the open tasks of each list for the local day `today`, live. */
  watchCounts(
    today: string,
    listener: (counts: TaskListCounts) => void,
    onError?: (error: Error) => void,
  ): () => void
  /**
   * Calls `listener` with whether the space has no task at all but deleted ones, live. It tells an
   * empty storage from an empty list.
   */
  watchEmpty(listener: (empty: boolean) => void, onError?: (error: Error) => void): () => void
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

/** The items a list stores, see `listDays`, and those whose shown values may differ. */
const listCondition = (mayDiffer: string) =>
  `(i.deleted_at IS NULL AND ((i.scheduled_on BETWEEN ? AND ?) OR (i.completed = 0 AND (? OR i.scheduled_on < ?)) OR (? AND i.completed = 1))) OR (? AND i.deleted_at IS NOT NULL) OR ${mayDiffer}`
// No day is before '', so an empty bound keeps no overdue occurrences.
const listParams = ({ from, to, openBefore, open, completed, deleted }: ListDays) => [
  from,
  to,
  open ? 1 : 0,
  openBefore ?? '',
  completed ? 1 : 0,
  deleted ? 1 : 0,
]
/** The only row of `view_state`. */
const viewRow = 'view'
/** The only row of `task_draft`. */
const draftRow = 'draft'
/** The rules of the lists order the occurrences after they are read, see `listItems`. */
const byDay = 'i.scheduled_on, i.id'

function assertDay(day: string) {
  if (!isCalendarDay(day)) throw new Error('Дата должна быть в формате ГГГГ-ММ-ДД.')
}

function assertPlannedTime(minutes: number | null) {
  if (minutes !== null && !(Number.isInteger(minutes) && minutes >= 0 && minutes < 1440))
    throw new Error('Время задачи должно быть от 00:00 до 23:59.')
}

export const notRefused = 'Сервер не отклонял создание этой задачи.'

/** A time of day means nothing without a day. */
function assertSchedule(day: string | null, minutes: number | null) {
  if (day !== null) assertDay(day)
  assertPlannedTime(minutes)
  if (day === null && minutes !== null) throw new Error(timeWithoutDay)
}

const changeOfDeleted = 'Задача удалена. Восстановите её, чтобы изменить.'
const timeWithoutDay = 'Время можно задать только задаче с датой.'

/**
 * The commands and the watches of a task space, written once for the guest and the account.
 * The difference between them is in `writer` and `listing`. Commands wait for `ready`, such as
 * an upgrade of the file, before they touch it.
 */
export function openTaskSpace<Row extends ListedRow>({
  database,
  owner,
  newId,
  now,
  writer,
  listing,
  ready = Promise.resolve(),
}: {
  database: CommonPowerSyncDatabase
  /** The account that owns the rows; null for the guest. */
  owner: string | null
  newId: () => string
  now: () => Date
  writer: ChangeWriter
  listing: Listing<Row>
  ready?: Promise<unknown>
}) {
  const watches = new Set<AbortController>()
  const listings = new Set<() => void>()
  let closed = false
  // PowerSync leaves the watches of a file it cannot open without an answer, so every command
  // and watch waits for the opening and reports its failure itself.
  const opening = database.waitForReady().then(() => ready)
  opening.catch(() => {})
  function assertOpen() {
    if (closed) throw new Error('Пространство задач закрыто.')
  }

  const space: Omit<TaskSpace, 'discardRefused' | 'unsentChanges' | 'close'> = {
    async createTask({ title, day }) {
      assertOpen()
      const name = validTitle(title)
      if (day !== null) assertDay(day)
      await opening
      return database.writeTransaction((tx) =>
        addTask(tx, { title: name, day, priority: null, note: null, plannedTime: null }),
      )
    },
    async undoCreation(task) {
      assertOpen()
      await opening
      await database.writeTransaction(async (tx) => {
        // The listing knows a creation Focus refused as well, whose rows are gone.
        const occurrences = await tx.getAll<{ id: string }>(
          `SELECT id FROM (${listing.query('i.task_id = ?', byDay)})`,
          [task],
        )
        for (const { id } of occurrences) await writer.remove(tx, 'task_occurrences', id)
        await writer.remove(tx, 'tasks', task)
      })
    },
    async deleteTask(task) {
      assertOpen()
      await changeTask(task, 'deleted', { deleted_at: now().toISOString() })
    },
    async restoreTask(task) {
      assertOpen()
      await changeTask(task, 'deleted', { deleted_at: null })
    },
    async setCompleted(occurrence, completed) {
      assertOpen()
      await opening
      // The moment of the mark changes with it; unmarking clears it.
      const values = {
        completed: completed ? 1 : 0,
        completed_at: completed ? now().toISOString() : null,
      }
      await database.writeTransaction(async (tx) => {
        await assertNotDeleted(tx, 'i.id = ?', occurrence)
        await writer.change(tx, {
          table: 'task_occurrences',
          rowId: occurrence,
          group: 'completed',
          values,
          // Until the user can choose between the local and Focus's completion, it stays.
          joinUnaccepted: false,
        })
      })
    },
    async setSchedule(occurrence, { day, plannedTime }, basedOn) {
      assertOpen()
      assertSchedule(day, plannedTime)
      await opening
      await database.writeTransaction(async (tx) => {
        await assertNotDeleted(tx, 'i.id = ?', occurrence)
        await writer.change(tx, {
          table: 'task_occurrences',
          rowId: occurrence,
          group: 'schedule',
          values: { scheduled_on: day, planned_time: plannedTime },
          joinUnaccepted: true,
          basedOn,
        })
      })
    },
    async setPlannedTime(occurrence, minutes) {
      assertOpen()
      assertPlannedTime(minutes)
      await opening
      await database.writeTransaction(async (tx) => {
        await assertNotDeleted(tx, 'i.id = ?', occurrence)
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
    watchTask(occurrence, listener, onError) {
      return watchRows(
        listing.query('i.id = ?', byDay, { note: true }),
        [occurrence],
        ([row]) => (row ? listing.toDetails(row) : null),
        listener,
        onError,
      )
    },
    watchDay(day, listener, onError) {
      return watchRows(
        listing.query('i.scheduled_on = ?', 'i.title, i.id'),
        [day],
        (rows) => rows.map(listing.toOccurrence).filter((shown) => !isDeleted(shown)),
        listener,
        onError,
      )
    },
    watchList(list, today, listener, onError) {
      if (!isTaskList(list)) throw new Error('Неизвестный список задач.')
      assertDay(today)
      return watchRows(
        listing.query(listCondition(listing.mayDiffer), byDay),
        listParams(listDays(list, today)),
        (rows) => listItems(list, today, listed(rows)),
        listener,
        onError,
      )
    },
    watchCounts(today, listener, onError) {
      assertDay(today)
      return watchRows(
        listing.query(listCondition(listing.mayDiffer), byDay),
        listParams(countedDays(today)),
        (rows) => listCounts(today, listed(rows)),
        listener,
        onError,
      )
    },
    watchEmpty(listener, onError) {
      return watchRows<boolean, { present: number }>(
        listing.anyTask,
        [],
        ([row]) => row?.present !== 1,
        listener,
        onError,
      )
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
    async readViewState() {
      assertOpen()
      await opening
      return readView(
        await database.getOptional<StoredView>('SELECT * FROM view_state WHERE id = ?', [viewRow]),
      )
    },
    async saveViewState(change) {
      assertOpen()
      const values = storedView(change)
      if (Object.keys(values).length === 0) return
      await opening
      await database.writeTransaction((tx) => writeOnly(tx, 'view_state', viewRow, values))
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
      assertSchedule(draft.day, draft.plannedTime)
      await opening
      await database.writeTransaction((tx) =>
        writeOnly(tx, 'task_draft', draftRow, storedDraft(draft)),
      )
    },
    async deleteDraft() {
      assertOpen()
      await opening
      await database.execute('DELETE FROM task_draft WHERE id = ?', [draftRow])
    },
    async createTaskFromDraft() {
      assertOpen()
      await opening
      return database.writeTransaction(async (tx) => {
        const row = await storedDraftOf(tx)
        if (!row) throw new Error('Черновика нет.')
        const draft = readDraft(row)
        const created = await addTask(tx, {
          ...draft,
          title: validTitle(draft.title),
          note: validNote(draft.note),
        })
        await tx.execute('DELETE FROM task_draft WHERE id = ?', [draftRow])
        return created
      })
    },
  }

  /** Writes a new task with its occurrence in the transaction of a command. */
  async function addTask(
    tx: Transaction,
    { title, day, priority, note, plannedTime }: TaskDraft,
  ): Promise<TaskOccurrence> {
    const task = { id: newId(), taskId: newId(), title }
    await writer.insert(tx, 'tasks', {
      id: task.taskId,
      owner_id: owner,
      title,
      ...(priority !== null ? { priority } : {}),
      ...(note !== null ? { note } : {}),
      created_at: now().toISOString(),
    })
    await writer.insert(tx, 'task_occurrences', {
      id: task.id,
      task_id: task.taskId,
      owner_id: owner,
      scheduled_on: day,
      ...(plannedTime !== null ? { planned_time: plannedTime } : {}),
      completed: 0,
    })
    return {
      ...task,
      completed: false,
      delivery: listing.created,
      priority,
      scheduledOn: day,
      plannedTime,
      completedAt: null,
      deletedAt: null,
    }
  }

  const storedDraftOf = (from: Pick<Transaction, 'getOptional'>) =>
    from.getOptional<StoredDraft>('SELECT * FROM task_draft WHERE id = ?', [draftRow])

  /** Writes `values` into the only row `id` of a local table, which its first write creates. */
  async function writeOnly(tx: Transaction, table: WrittenTable, id: string, values: Values) {
    const kept = await tx.getOptional(`SELECT id FROM ${table} WHERE id = ?`, [id])
    if (kept) await updateRow(tx, table, id, values)
    else await insertRow(tx, table, { id, ...values })
  }

  /** Refuses a change of a task this device shows as deleted; `where` finds its items by `id`. */
  async function assertNotDeleted(tx: Transaction, where: string, id: string) {
    const [row] = await tx.getAll<Row>(listing.query(where, byDay), [id])
    if (row && isDeleted(listing.toOccurrence(row))) throw new Error(changeOfDeleted)
  }

  /**
   * Changes one group of a task; over one Focus did not accept, its local side. A deleted task
   * takes only its restoration.
   */
  async function changeTask(task: string, group: string, values: Values, basedOn?: number) {
    await opening
    await database.writeTransaction(async (tx) => {
      if (group !== 'deleted') await assertNotDeleted(tx, 'i.task_id = ?', task)
      await writer.change(tx, {
        table: 'tasks',
        rowId: task,
        group,
        values,
        joinUnaccepted: true,
        basedOn,
      })
    })
  }

  /** The occurrences of rows with the moments their tasks were created, for the order. */
  function listed(rows: Row[]) {
    return rows.map((row) => ({ ...listing.toOccurrence(row), createdAt: row.created_at }))
  }

  /**
   * Watches the rows of `query` and calls `listener` with what `present` makes of them, now,
   * after every change of the tables and when `relist` asks.
   */
  function watchRows<T, R = Row>(
    query: string,
    params: unknown[],
    present: (rows: R[]) => T,
    listener: (value: T) => void,
    onError?: (error: Error) => void,
  ) {
    assertOpen()
    const watch = new AbortController()
    watches.add(watch)
    let rows: R[] | null = null
    const list = () => {
      if (rows && !watch.signal.aborted) listener(present(rows))
    }
    listings.add(list)
    watch.signal.addEventListener('abort', () => listings.delete(list))
    const failed = (error: Error) => {
      if (!watch.signal.aborted) onError?.(error)
    }
    void opening.then(() => {
      if (watch.signal.aborted) return
      database.watch(
        query,
        params,
        {
          onResult: (result) => {
            if (watch.signal.aborted) return
            rows = (result.rows?._array ?? []) as R[]
            list()
          },
          onError: failed,
        },
        { signal: watch.signal },
      )
    }, failed)
    return () => {
      watch.abort()
      watches.delete(watch)
    }
  }

  return {
    space,
    assertOpen,
    get closed() {
      return closed
    },
    /** Lists every watch anew, as after a change the rows do not show. */
    relist() {
      for (const list of listings) list()
    },
    /** Ends the commands and watches. */
    end() {
      closed = true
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
