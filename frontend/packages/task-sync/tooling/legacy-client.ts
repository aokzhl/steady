// Clients installed before this version, each with the schema it had: its own tables know only the
// columns it read then, and it sends operations of that shape. `replication-smoke.ts` checks that
// they still list the tasks a new client creates and that their changes reach the new client.
import {
  column,
  Schema,
  Table,
  UpdateType,
  type CommonPowerSyncDatabase,
  type PowerSyncCredentials,
} from '@powersync/common'

import type { TaskChangeOperation, TaskChangeOutcome } from '../index.ts'
import { occurrenceId } from '../model/derived-id.ts'

/**
 * The task schema of 106b5e7, verbatim for the synced tables: an iPhone build from before the
 * registry of synced tables (#146).
 */
export const legacyTaskSchema = new Schema({
  tasks: new Table({ owner_id: column.text, title: column.text }, { trackMetadata: true }),
  task_occurrences: new Table(
    {
      task_id: column.text,
      owner_id: column.text,
      scheduled_on: column.text,
      completed: column.integer,
      completed_revision: column.integer,
    },
    { indexes: { day: ['scheduled_on'] }, trackMetadata: true },
  ),
})

/** The occurrences as the clients from before projects, labels and subtasks know them. */
const occurrencesBeforeSubtasks = new Table(
  {
    owner_id: column.text,
    task_id: column.text,
    scheduled_on: column.text,
    planned_time: column.integer,
    completed: column.integer,
    completed_at: column.text,
    schedule_revision: column.integer,
    completed_revision: column.integer,
  },
  { indexes: { day: ['scheduled_on'] }, trackMetadata: true },
)

/**
 * The task schema of b811554, verbatim for the synced tables: the clients from before projects
 * (#157), which know the priority, the note and the deletion of a task.
 */
export const schemaBeforeProjects = new Schema({
  tasks: new Table(
    {
      owner_id: column.text,
      title: column.text,
      priority: column.text,
      note: column.text,
      created_at: column.text,
      deleted_at: column.text,
      title_revision: column.integer,
      priority_revision: column.integer,
      note_revision: column.integer,
      deleted_revision: column.integer,
    },
    { trackMetadata: true },
  ),
  task_occurrences: occurrencesBeforeSubtasks,
})

/** The projects and the tasks as the clients from before labels and from before subtasks know them. */
const tablesBeforeSubtasks = {
  projects: new Table(
    {
      owner_id: column.text,
      name: column.text,
      color: column.text,
      archived: column.integer,
      created_at: column.text,
      name_revision: column.integer,
      color_revision: column.integer,
      archived_revision: column.integer,
    },
    { trackMetadata: true },
  ),
  tasks: new Table(
    {
      owner_id: column.text,
      title: column.text,
      priority: column.text,
      note: column.text,
      project_id: column.text,
      created_at: column.text,
      deleted_at: column.text,
      title_revision: column.integer,
      priority_revision: column.integer,
      note_revision: column.integer,
      project_revision: column.integer,
      deleted_revision: column.integer,
    },
    { trackMetadata: true },
  ),
  task_occurrences: occurrencesBeforeSubtasks,
}

/**
 * The task schema of 2945d16, verbatim for the synced tables: the clients from before labels (#159),
 * which know projects.
 */
export const schemaBeforeLabels = new Schema(tablesBeforeSubtasks)

const labelsBeforeRepeats = new Table(
  {
    owner_id: column.text,
    name: column.text,
    color: column.text,
    created_at: column.text,
    deleted_at: column.text,
    name_revision: column.integer,
    color_revision: column.integer,
    deleted_revision: column.integer,
  },
  { trackMetadata: true },
)
const linksBeforeRepeats = new Table(
  { owner_id: column.text, task_id: column.text, label_id: column.text },
  { indexes: { task: ['task_id'], label: ['label_id'] }, trackMetadata: true },
)

/**
 * The task schema of dbf2819, verbatim for the synced tables: the clients from before subtasks
 * (#161), which know labels.
 */
export const schemaBeforeSubtasks = new Schema({
  ...tablesBeforeSubtasks,
  labels: labelsBeforeRepeats,
  task_labels: linksBeforeRepeats,
})

/**
 * The task schema of 8ddb90c, verbatim for the synced tables: the clients from before repeats (#164),
 * which know subtasks.
 */
export const schemaBeforeRepeats = new Schema({
  projects: tablesBeforeSubtasks.projects,
  tasks: new Table(
    {
      owner_id: column.text,
      title: column.text,
      priority: column.text,
      note: column.text,
      project_id: column.text,
      parent_id: column.text,
      created_at: column.text,
      deleted_at: column.text,
      title_revision: column.integer,
      priority_revision: column.integer,
      note_revision: column.integer,
      project_revision: column.integer,
      deleted_revision: column.integer,
    },
    { trackMetadata: true },
  ),
  task_occurrences: new Table(
    {
      owner_id: column.text,
      task_id: column.text,
      parent_occurrence_id: column.text,
      scheduled_on: column.text,
      planned_time: column.integer,
      completed: column.integer,
      completed_at: column.text,
      schedule_revision: column.integer,
      completed_revision: column.integer,
    },
    {
      indexes: { day: ['scheduled_on'], parent: ['parent_occurrence_id'] },
      trackMetadata: true,
    },
  ),
  labels: labelsBeforeRepeats,
  task_labels: linksBeforeRepeats,
})

const tasksOfSeries = new Table(
  {
    owner_id: column.text,
    title: column.text,
    priority: column.text,
    note: column.text,
    project_id: column.text,
    parent_id: column.text,
    recurrence: column.text,
    created_at: column.text,
    deleted_at: column.text,
    title_revision: column.integer,
    priority_revision: column.integer,
    note_revision: column.integer,
    project_revision: column.integer,
    recurrence_revision: column.integer,
    deleted_revision: column.integer,
  },
  { indexes: { series: ['recurrence'] }, trackMetadata: true },
)

/**
 * The task schema of c3cbad0, verbatim for the synced tables: the clients from before a series could
 * change (#166) and be once a week (#167), which know the days of repeating tasks.
 */
export const schemaBeforeWeeks = new Schema({
  projects: tablesBeforeSubtasks.projects,
  tasks: tasksOfSeries,
  task_occurrences: new Table(
    {
      owner_id: column.text,
      task_id: column.text,
      parent_occurrence_id: column.text,
      period: column.text,
      source_on: column.text,
      time_zone: column.text,
      scheduled_on: column.text,
      planned_time: column.integer,
      completed: column.integer,
      completed_at: column.text,
      schedule_revision: column.integer,
      completed_revision: column.integer,
    },
    {
      indexes: {
        day: ['scheduled_on'],
        parent: ['parent_occurrence_id'],
        task: ['task_id'],
        source: ['period', 'source_on'],
      },
      trackMetadata: true,
    },
  ),
  labels: labelsBeforeRepeats,
  task_labels: linksBeforeRepeats,
})

const occurrencesOfWeeks = new Table(
  {
    owner_id: column.text,
    task_id: column.text,
    parent_occurrence_id: column.text,
    period: column.text,
    source_on: column.text,
    time_zone: column.text,
    scheduled_on: column.text,
    planned_time: column.integer,
    completed: column.integer,
    completed_at: column.text,
    skipped: column.integer,
    schedule_revision: column.integer,
    completed_revision: column.integer,
  },
  {
    indexes: {
      day: ['scheduled_on'],
      parent: ['parent_occurrence_id'],
      task: ['task_id'],
      source: ['period', 'source_on'],
    },
    trackMetadata: true,
  },
)

/**
 * The task schema of 936ba60, verbatim for the synced tables: the clients from before a repeating task
 * could have subtasks (#163), which know the rows of both, and before the time tools (#183).
 */
export const schemaBeforeSeriesSubtasks = new Schema({
  projects: tablesBeforeSubtasks.projects,
  tasks: tasksOfSeries,
  task_occurrences: occurrencesOfWeeks,
  labels: labelsBeforeRepeats,
  task_labels: linksBeforeRepeats,
})

const resultsBeforePlans = new Table(
  {
    owner_id: column.text,
    session_id: column.text,
    tool: column.text,
    task_id: column.text,
    occurrence_id: column.text,
    task_title: column.text,
    started_at: column.text,
    ended_at: column.text,
    time_zone: column.text,
    active_seconds: column.integer,
    full_pomodoros: column.integer,
    end_reason: column.text,
    plan: column.text,
    segments: column.text,
  },
  { indexes: { task: ['task_id'], ended: ['ended_at'] }, trackMetadata: true },
)

/**
 * The task schema of 5011704, verbatim for the synced tables: the clients from before a task had pomodoro
 * settings (#176), which have the results of the time tools.
 */
export const schemaBeforePomodoroPlans = new Schema({
  projects: tablesBeforeSubtasks.projects,
  tasks: tasksOfSeries,
  task_occurrences: occurrencesOfWeeks,
  labels: labelsBeforeRepeats,
  task_labels: linksBeforeRepeats,
  time_tool_results: resultsBeforePlans,
})

/**
 * The task schema of 8928a76, verbatim for the synced tables: the clients from before an account had a name
 * (#238), which know the pomodoro settings of a task.
 */
export const schemaBeforeProfiles = new Schema({
  projects: tablesBeforeSubtasks.projects,
  tasks: new Table(
    {
      owner_id: column.text,
      title: column.text,
      priority: column.text,
      note: column.text,
      project_id: column.text,
      parent_id: column.text,
      recurrence: column.text,
      pomodoro_plan: column.text,
      created_at: column.text,
      deleted_at: column.text,
      title_revision: column.integer,
      priority_revision: column.integer,
      note_revision: column.integer,
      project_revision: column.integer,
      recurrence_revision: column.integer,
      pomodoro_plan_revision: column.integer,
      deleted_revision: column.integer,
    },
    { indexes: { series: ['recurrence'], parent: ['parent_id'] }, trackMetadata: true },
  ),
  task_occurrences: occurrencesOfWeeks,
  labels: labelsBeforeRepeats,
  task_labels: linksBeforeRepeats,
  time_tool_results: resultsBeforePlans,
})

export type LegacyTask = { id: string; title: string; completed: boolean }

export function openLegacyClient({
  database,
  credentials,
  applyTaskChanges,
  newId,
  params = {},
}: {
  database: CommonPowerSyncDatabase
  credentials: () => Promise<PowerSyncCredentials | null>
  applyTaskChanges: (
    operations: TaskChangeOperation[],
  ) => Promise<TaskChangeOutcome[] | 'invalid' | null>
  newId: () => string
  /** What it passes to the Sync Streams. */
  params?: Record<string, string>
}) {
  void database.connect(
    {
      fetchCredentials: credentials,
      // The changes of this client, as it sent them: a creation without the columns it leaves empty,
      // or a patch of one group.
      async uploadData(db) {
        const transaction = await db.getNextCrudTransaction()
        if (!transaction) return
        const operations = transaction.crud.map((entry) => {
          const { operation, expected } = JSON.parse(entry.metadata ?? '{}') as {
            operation: string
            expected?: Record<string, number>
          }
          const data = Object.fromEntries(
            Object.entries(entry.opData ?? {})
              .filter(([name, value]) => name !== 'owner_id' && value !== null)
              .map(([name, value]) => [name, name === 'completed' ? value === 1 : value]),
          )
          const change = { id: operation, table: entry.table, row_id: entry.id, data }
          if (entry.op === UpdateType.DELETE) {
            const { data: _data, ...removal } = change
            return { ...removal, op: 'delete' } as TaskChangeOperation
          }
          return (
            entry.op === UpdateType.PUT
              ? { ...change, op: 'put' }
              : { ...change, op: 'patch', expected }
          ) as TaskChangeOperation
        })
        const outcomes = await applyTaskChanges(operations)
        if (!Array.isArray(outcomes) || outcomes.some(({ status }) => status !== 'applied'))
          throw new Error('Focus did not take the changes: ' + JSON.stringify(outcomes))
        await transaction.complete()
      },
    },
    { params },
  )
  const metadata = (expected?: Record<string, number>) =>
    JSON.stringify({ operation: newId(), ...(expected ? { expected } : {}) })
  /** Changes a group of fields of a row from the revision it synced. */
  async function change(
    table: 'tasks' | 'task_occurrences',
    row: string,
    group: string,
    values: Record<string, string | number | null>,
  ) {
    const { revision } = await database.get<{ revision: number }>(
      `SELECT ${group}_revision AS revision FROM ${table} WHERE id = ?`,
      [row],
    )
    const columns = Object.keys(values)
    await database.execute(
      `UPDATE ${table} SET ${columns.map((name) => name + ' = ?').join(', ')}, _metadata = ?
       WHERE id = ?`,
      [...Object.values(values), metadata({ [group]: revision }), row],
    )
  }
  return {
    /** The titles of every task this client can show, whatever the day. */
    titles: async () =>
      (
        await database.getAll<{ title: string }>(
          'SELECT t.title FROM task_occurrences o JOIN tasks t ON t.id = o.task_id ORDER BY t.title',
        )
      ).map(({ title }) => title),
    /** Plans an occurrence for `day`. */
    move: (occurrence: string, day: string) =>
      change('task_occurrences', occurrence, 'schedule', { scheduled_on: day }),
    /** Moves a task to «Удалённые». */
    remove: (task: string) =>
      change('tasks', task, 'deleted', { deleted_at: new Date().toISOString() }),
    /** The tasks of `day` as this client lists them. */
    list: async (day: string) =>
      (
        await database.getAll<{ id: string; title: string; completed: number }>(
          `SELECT o.id, t.title, o.completed FROM task_occurrences o
           JOIN tasks t ON t.id = o.task_id WHERE o.scheduled_on = ? ORDER BY t.title`,
          [day],
        )
      ).map(({ id, title, completed }): LegacyTask => ({ id, title, completed: completed === 1 })),
    /** Marks an occurrence from the revision of the completion it synced. */
    mark: (occurrence: string, completed: boolean) =>
      change('task_occurrences', occurrence, 'completed', { completed: completed ? 1 : 0 }),
    /** Marks a day of a series that has no row yet, as the clients that know repeats do. */
    markDay: (owner: string, task: string, day: string) =>
      database.execute(
        `INSERT INTO task_occurrences
           (id, owner_id, task_id, period, source_on, scheduled_on, completed, _metadata)
         VALUES (?, ?, ?, 'day', ?, ?, 1, ?)`,
        [occurrenceId(task, { period: 'day', on: day }), owner, task, day, day, metadata()],
      ),
    /** The rule of a task and what its stored occurrences are of: «day 2026-12-24». */
    series: async (task: string) => ({
      rule: (
        await database.getOptional<{ recurrence: string | null }>(
          'SELECT recurrence FROM tasks WHERE id = ?',
          [task],
        )
      )?.recurrence,
      rows: (
        await database.getAll<{ of: string }>(
          `SELECT COALESCE(period || ' ' || source_on, 'first') AS of FROM task_occurrences
           WHERE task_id = ? ORDER BY 1`,
          [task],
        )
      ).map((row) => row.of),
    }),
    /** Renames a task from the revision of the title it synced. */
    rename: (task: string, title: string) => change('tasks', task, 'title', { title }),
    /** Creates a task for `day` with its occurrence. */
    async create(owner: string, title: string, day: string) {
      const task = newId()
      await database.writeTransaction(async (tx) => {
        await tx.execute('INSERT INTO tasks (id, owner_id, title, _metadata) VALUES (?, ?, ?, ?)', [
          task,
          owner,
          title,
          metadata(),
        ])
        await tx.execute(
          `INSERT INTO task_occurrences (id, owner_id, task_id, scheduled_on, completed, _metadata)
           VALUES (?, ?, ?, ?, 0, ?)`,
          [newId(), owner, task, day, metadata()],
        )
      })
      return task
    },
    /** Undoes the creation of a task: its occurrences and the task go for good. */
    async undo(task: string) {
      await database.writeTransaction(async (tx) => {
        await tx.execute(
          'UPDATE task_occurrences SET _deleted = TRUE, _metadata = ? WHERE task_id = ?',
          [metadata(), task],
        )
        await tx.execute('UPDATE tasks SET _deleted = TRUE, _metadata = ? WHERE id = ?', [
          metadata(),
          task,
        ])
      })
    },
    /** The rows the Sync Streams give this client for a table it does not have. */
    unknown: async (table: string) =>
      (
        await database.get<{ count: number }>(
          'SELECT count(*) AS count FROM ps_untyped WHERE type = ?',
          [table],
        )
      ).count,
    unsent: async () => (await database.getUploadQueueStats()).count,
    close: () => database.close(),
  }
}
