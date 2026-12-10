import { column, Schema, Table } from '@powersync/common'

// Mirrors the columns that the Focus Sync Stream selects.
export const taskSchema = new Schema({
  tasks: new Table({ owner_id: column.text, title: column.text }),
  task_occurrences: new Table(
    {
      task_id: column.text,
      owner_id: column.text,
      scheduled_on: column.text,
      completed: column.integer,
    },
    { indexes: { day: ['scheduled_on'] } },
  ),
})

/** A task occurrence on the requested day, with the title of its task. */
export type TaskOccurrence = {
  id: string
  taskId: string
  title: string
  completed: boolean
}
