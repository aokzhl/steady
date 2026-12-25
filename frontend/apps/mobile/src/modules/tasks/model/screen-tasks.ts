import type { TaskCommandKind, TasksStore } from '@steady/stores'
import { makeObservable, observableRef, runInAction } from 'mobx'
import { AccessibilityInfo } from 'react-native'
import { Command } from '@/shared/lib/command'
import { createMovingRows } from '@/shared/lib/moving-rows'
import type { OpenSpace } from './open-space'
import { saveWaitingNotes } from './task-note'

/** A row of a screen as far as it is asked whose it is, with its subtasks. */
export type ShownRow = { id: string; children: readonly { id: string }[] }

/** Whether `rows` have the task or the subtask `id`. */
export const hasRow = (rows: readonly ShownRow[], id: string) =>
  rows.some((row) => row.id === id || row.children.some((child) => child.id === id))

/** What the rows of tasks do; the same object as long as their screen is there. */
export type RowActions = {
  /** Tells whether the mark was written; null if the tap was not meant for this row. */
  mark: (id: string, completed: boolean) => Promise<boolean> | null
  /** Takes the skip of a week back. */
  unskip: (id: string) => void
  /** Brings a deleted task back by its `taskId`. */
  restore: (taskId: string) => void
  open: (id: string) => void
  /** Shows the subtasks of a task (`taskId`) under it, or hides them. */
  expand: (taskId: string, shown: boolean) => void
  /** Other rows came under the finger: a second quick tap must not mark one of them. */
  moved: () => void
}

/** Fails a `Command` as the model it ran failed, with the words of the space. */
export function assertDone(tasks: TasksStore, kind: TaskCommandKind, isDone: boolean) {
  if (!isDone) throw new Error(tasks.problem(kind)?.text)
}

/**
 * What the user does with the tasks of one screen: their marks, and whose details are open over it. What
 * could not be done is told there alone and goes with the screen, as another list begins anew.
 */
export class ScreenTasks {
  readonly space: OpenSpace
  readonly complete: Command<[id: string, completed: boolean]>
  /** Skips a week of a repeating task, or takes the skip back. */
  readonly skip: Command<[id: string, skipped: boolean]>
  /** Brings a deleted task back by its `taskId`. */
  readonly restore: Command<[taskId: string]>
  /**
   * Whose details are open; `held` for a task opened from its subtask or found by the search, which
   * the rows may not have. They stay the same ones, `opened` for the first id, when they go on with
   * another day of a series.
   */
  details: { opened: string; id: string; held: boolean } | null = null
  /** The task or the subtask the user marked last, until the rows came without it. */
  private marked: string | null = null
  private readonly moving = createMovingRows()

  constructor(space: OpenSpace) {
    const { tasks } = space.stores
    this.space = space
    this.complete = new Command(async (id, completed) =>
      assertDone(tasks, 'completed', await tasks.occurrenceFor({ id }).setCompleted(completed)),
    )
    this.skip = new Command(async (id, skipped) =>
      assertDone(tasks, 'skipped', await tasks.occurrenceFor({ id }).setSkipped(skipped)),
    )
    this.restore = new Command(async (taskId) => {
      assertDone(tasks, 'restore', await tasks.taskFor(taskId).restore())
      saveWaitingNotes(space.owner)
    })
    makeObservable(this, { details: observableRef })
  }

  readonly open = (id: string, held = false) => this.setDetails({ opened: id, id, held })
  /** Closes the details `shown`; another task may be open by the time this one is written. */
  readonly close = (shown = this.details) => {
    if (this.details === shown) this.setDetails(null)
  }
  /** Goes on with `next` where the lists have `from` no more; the details may show another task by now. */
  readonly goOn = (from: string, next: string) => {
    if (this.details?.id === from) this.setDetails({ ...this.details, id: next })
  }
  private setDetails(details: ScreenTasks['details']) {
    runInAction(() => (this.details = details))
  }

  /** Hears what rows the screen has now; null until they are read. */
  shows(rows: readonly ShownRow[] | null) {
    if (this.marked === null || !rows || hasRow(rows, this.marked)) return
    this.marked = null
    this.moving.moved()
  }

  readonly actions: RowActions = {
    mark: (id, completed) => {
      if (!this.moving.still()) return null
      this.marked = id
      return this.complete.run(id, completed).then((done) => done !== null)
    },
    unskip: (id) => {
      if (!this.moving.still()) return
      void this.skip.run(id, false).then((done) => {
        if (done) AccessibilityInfo.announceForAccessibility('Пропуск снят')
      })
    },
    restore: (taskId) =>
      void this.moving.run(async () => (await this.restore.run(taskId)) !== null),
    open: (id) => this.open(id),
    expand: (taskId, shown) => this.space.stores.place.expand(taskId, shown),
    moved: () => this.moving.moved(),
  }
}
