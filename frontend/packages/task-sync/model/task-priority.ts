// The priorities of a task: their codes, order, labels and colours (spec #3, decision 2; #151).
// Pure: no database, no platform. `@steady/task-sync/task-priority` exports it for every client.

/** A chosen priority, as every device and Focus keep it; null is «Без приоритета». */
export type TaskPriority = 'highest' | 'high' | 'medium' | 'low' | 'lowest'

/** The six values in the order of the menu. */
export const taskPriorities: readonly (TaskPriority | null)[] = [
  null,
  'highest',
  'high',
  'medium',
  'low',
  'lowest',
]

/** Whether `value` is one of the six values, null included. */
export function isTaskPriority(value: unknown): value is TaskPriority | null {
  return taskPriorities.includes(value as TaskPriority | null)
}

/** A stored priority; one only a later version knows reads as none. */
export function readPriority(value: unknown): TaskPriority | null {
  return isTaskPriority(value) ? value : null
}

export function assertPriority(value: unknown): asserts value is TaskPriority | null {
  if (!isTaskPriority(value)) throw new Error('Неизвестный приоритет задачи.')
}

/** The label of a priority in the menu: «Самый высокий». */
export function priorityLabel(priority: TaskPriority | null): string {
  if (priority === null) return 'Без приоритета'
  return {
    highest: 'Самый высокий',
    high: 'Высокий',
    medium: 'Средний',
    low: 'Низкий',
    lowest: 'Самый низкий',
  }[priority]
}

/** The accessible name of a flag: «Приоритет: Высокий». */
export function priorityFlagLabel(priority: TaskPriority | null): string {
  return 'Приоритет: ' + priorityLabel(priority)
}

/**
 * The design token with the colour of a flag, by rank: the names of the tokens are the
 * prototype's, one rank higher than the labels. Null without a priority, whose flag is muted.
 */
export function priorityToken(priority: TaskPriority | null) {
  if (priority === null) return null
  return (
    {
      highest: 'priority-critical',
      high: 'priority-urgent',
      medium: 'priority-high',
      low: 'priority-medium',
      lowest: 'priority-low',
    } as const
  )[priority]
}
