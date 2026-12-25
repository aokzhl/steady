import type { TaskCommandKind, TasksStore } from '@steady/stores'

/** Fails a `Command` as the model it ran failed, with the words of the space. */
export function assertDone(tasks: TasksStore, kind: TaskCommandKind, isDone: boolean) {
  if (!isDone) throw new Error(tasks.problem(kind)?.text)
}
