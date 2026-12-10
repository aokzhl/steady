import { column, Schema, Table } from '@powersync/common'

// Mirrors the columns that the Focus Sync Stream selects.
// Writes carry their operation UUID in `_metadata`, which reaches the upload queue only.
export const taskSchema = new Schema({
  tasks: new Table({ owner_id: column.text, title: column.text }, { trackMetadata: true }),
  task_occurrences: new Table(
    {
      task_id: column.text,
      owner_id: column.text,
      scheduled_on: column.text,
      completed: column.integer,
    },
    { indexes: { day: ['scheduled_on'] }, trackMetadata: true },
  ),
})

/** A task occurrence on the requested day, with the title of its task. */
export type TaskOccurrence = {
  id: string
  taskId: string
  title: string
  completed: boolean
}
