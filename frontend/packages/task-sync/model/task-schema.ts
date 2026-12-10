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
  // Local only: occurrences whose change Focus finally refused or found in conflict, keyed by
  // the occurrence. It keeps the local value and the reason after the queue moved on, and the
  // task and day of a refused creation, whose synced rows the next checkpoint removes.
  unaccepted_changes: new Table(
    {
      task_id: column.text,
      title: column.text,
      scheduled_on: column.text,
      completed: column.integer,
      reason: column.text,
      confirmed: column.integer,
      confirmed_revision: column.integer,
    },
    { localOnly: true, indexes: { day: ['scheduled_on'] } },
  ),
})

/** Why Focus finally did not accept a change: no such row of the account, or invalid data. */
export type RefusalReason = 'refused' | 'invalid'

/** How far this device's changes of a task got on their way to Focus. */
export type TaskDelivery =
  /** Focus holds every change and this device has the checkpoint with them. */
  | { state: 'confirmed' }
  /** A change waits in the upload queue or for the checkpoint that includes it. */
  | { state: 'pending' }
  /** A change waits because the device session is closed; it leaves after a sign-in. */
  | { state: 'signInRequired' }
  /** Focus finally refused a change; the task keeps the local value. */
  | { state: 'rejected'; reason: RefusalReason }
  /** Focus holds another completion made on another device; the task keeps the local value. */
  | { state: 'conflict'; confirmed: boolean }

/** A task occurrence on the requested day, with the title of its task. */
export type TaskOccurrence = {
  id: string
  taskId: string
  title: string
  /** The completion this device shows: its own change while Focus has not accepted it. */
  completed: boolean
  delivery: TaskDelivery
}
