import type { SubtaskProgress } from '@steady/task-sync/subtask'
import { compareStructural, computedStruct, makeObservable } from 'mobx'
import type { Occurrence } from './occurrence.ts'

type OpenedParts = {
  occurrence: Occurrence
  subtasks?: readonly Occurrence[]
  /** As the subtasks were listed; null without any. */
  progress?: SubtaskProgress | null
  contextOnly?: boolean
}

/** How many `subtasks` are done, with the marks the space has not listed yet. */
export function withMarks(progress: SubtaskProgress, subtasks: readonly Occurrence[]) {
  let { done } = progress
  for (const { completed, listed } of subtasks) done += Number(completed) - Number(listed.completed)
  return { ...progress, done }
}

/** A task or a subtask with the subtasks under it, as its details show it. */
export class OpenedTask {
  readonly occurrence: Occurrence
  /** The ones a list or the details have of it. */
  readonly subtasks: readonly Occurrence[]
  /** Whether the list has it only for a subtask, so it may lack the other ones. */
  readonly contextOnly: boolean
  private readonly listed: SubtaskProgress | null

  constructor({ occurrence, subtasks = [], progress = null, contextOnly = false }: OpenedParts) {
    this.occurrence = occurrence
    this.subtasks = subtasks
    this.contextOnly = contextOnly
    this.listed = progress
    makeObservable(this, { progress: computedStruct })
  }

  get id() {
    return this.occurrence.id
  }
  get taskId() {
    return this.occurrence.task.id
  }
  get parent() {
    return this.occurrence.parent
  }
  /** The ids of its subtasks, for a command on the whole task. */
  get children() {
    return this.subtasks.map(({ task }) => ({ taskId: task.id }))
  }
  /** How many of its subtasks are done, with the marks the space has not listed yet. */
  get progress(): SubtaskProgress | null {
    return this.listed && withMarks(this.listed, this.subtasks)
  }

  /** Whether `other` shows the same: what changes in the records themselves is told by them. */
  isSame(other: OpenedTask) {
    return (
      this.occurrence === other.occurrence &&
      this.contextOnly === other.contextOnly &&
      compareStructural(this.listed, other.listed) &&
      this.subtasks.length === other.subtasks.length &&
      this.subtasks.every((subtask, at) => subtask === other.subtasks[at])
    )
  }
}

/** For a computed: an opened task that shows the same is the same one. */
export const compareOpened = (before: OpenedTask | null, next: OpenedTask | null) =>
  before === next || (before !== null && next !== null && before.isSame(next))
