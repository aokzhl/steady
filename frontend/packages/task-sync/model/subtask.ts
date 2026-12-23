import type { TaskOccurrence, TaskParent } from './task-schema.ts'

// The rules of subtasks, the same on every client (spec #140, «Подзадача»; Q5 (#136)): what one
// takes from its parent, its path, how many are done and when a row shows them. Pure: no database,
// no platform. `@steady/task-sync/subtask` exports it for every client.

/**
 * A subtask as it shows: in the project and on the day of its parent, repeating with it, which it has
 * none of its own of, and deleted while the parent is.
 */
export function ofParent<Child extends TaskOccurrence>(child: Child, parent: TaskOccurrence) {
  const { id, taskId, title, completed } = parent
  const deletedAt = parent.deletedAt ?? null
  return {
    ...child,
    project: parent.project ?? null,
    scheduledOn: parent.scheduledOn ?? null,
    plannedTime: parent.plannedTime ?? null,
    series: parent.series ?? null,
    deletedAt: child.deletedAt ?? deletedAt,
    parent: { id, taskId, title, completed, deletedAt },
  }
}

type Marked = Pick<TaskOccurrence, 'completed' | 'skipped'>

/** Whether an occurrence is still to do: neither done nor skipped. */
export const isOpen = ({ completed, skipped = false }: Marked) => !completed && !skipped

/**
 * Whether a task still has something to do: itself, or a subtask of it (Q5 (#136) (а)). A done day of a
 * series has nothing: the next one has all of its subtasks open again.
 */
export function hasOpen({
  children = [],
  series = null,
  ...task
}: Marked & { children?: readonly Marked[]; series?: object | null | undefined }) {
  return isOpen(task) || (!series && children.some(isOpen))
}

/** How many subtasks a task has and how many of them are done. */
export type SubtaskProgress = { done: number; total: number }

export function progressOf(children: readonly Marked[]): SubtaskProgress | null {
  if (children.length === 0) return null
  return { done: children.filter(({ completed }) => completed).length, total: children.length }
}

/** «1/3», and in words for a screen reader; null without subtasks. */
export function subtaskProgress(progress: SubtaskProgress | null) {
  if (progress === null) return null
  const { done, total } = progress
  return { short: `${done}/${total}`, label: `Подзадачи: выполнено ${done} из ${total}` }
}

/** «Макет › Черновик»; a task of its own has its title alone. */
export function pathLabel({
  parent = null,
  title,
}: {
  parent?: Pick<TaskParent, 'title'> | null
  title: string
}): string {
  return (parent ? parent.title + ' › ' : '') + title
}

/**
 * Whether the row of a task shows its subtasks under it: when the user opened it (`expanded` has the
 * ids of such tasks, `ViewState.expanded`), and always when it is there only for them (`fixed`): the
 * filter keeps them alone, or it is done and they are not. A done day of a series is there for itself.
 * Null without an arrow: a task without subtasks, and a deleted one.
 */
export function childrenShown(
  item: {
    taskId: string
    contextOnly: boolean
    deletedAt: string | null
    children: readonly Marked[]
    series?: object | null
  } & Marked,
  expanded: readonly string[],
): { open: boolean; fixed: boolean } | null {
  if (item.children.length === 0 || item.deletedAt !== null) return null
  const fixed = item.contextOnly || (item.completed && hasOpen(item))
  return { open: fixed || expanded.includes(item.taskId), fixed }
}

/**
 * `expanded` with the subtasks of `task` shown, or not: as the arrow asks, and as opening a subtask
 * does, whose row must be there. The same list is returned when nothing changes.
 */
export function withExpanded(
  expanded: readonly string[],
  task: string,
  shown: boolean,
): readonly string[] {
  if (expanded.includes(task) === shown) return expanded
  return shown ? [...expanded, task] : expanded.filter((other) => other !== task)
}

/**
 * Why a deleted task cannot be restored by itself; null when it can. A subtask comes back to its
 * parent, so that one goes first.
 */
export function restoreProblem({
  parent = null,
}: {
  parent?: Pick<TaskParent, 'title' | 'deletedAt'> | null
}): string | null {
  if (!parent || parent.deletedAt === null) return null
  return `Сначала восстановите задачу «${parent.title}».`
}
