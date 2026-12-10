import { column, Schema, Table } from '@powersync/common'

// The synced tables mirror the columns that the Focus Sync Stream selects.
// Writes carry their operation in `_metadata`, which reaches the upload queue only.
export const taskSchema = new Schema({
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
  // Field changes of this device, local only: the last one of each field and the
  // ones a queued change was made on. See `service/field-changes.ts`.
  field_changes: new Table(
    {
      row_id: column.text,
      field: column.text,
      sequence: column.integer,
      status: column.text,
      revision: column.integer,
    },
    { localOnly: true, indexes: { field: ['row_id', 'field', 'sequence'] } },
  ),
})

/** A task occurrence on the requested day, with the title of its task. */
export type TaskOccurrence = {
  id: string
  taskId: string
  title: string
  completed: boolean
}
