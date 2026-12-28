import { OpenedTask } from '@steady/stores'
import type { TaskListItem } from '@steady/task-sync'
import { makeObservable, observableRef, runInAction } from 'mobx'
import { AccessibilityInfo } from 'react-native'
import { createMovingRows } from '@/shared/lib/moving-rows'
import type { OpenSpace } from './open-space'
import { RowCommands } from './row-commands'
import { TaskSheet } from './task-sheet'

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

/** What the user does with the tasks of one screen: their marks, and whose details are open over it. */
export class ScreenTasks {
  readonly space: OpenSpace
  readonly commands: RowCommands
  /** The details the user opened over the screen. */
  sheet: TaskSheet | null = null
  /** The tasks that keep their details open; null until they are read. */
  private listed: readonly (ShownRow | TaskListItem)[] | null = null
  /** The task or the subtask the user marked last, until the rows came without it. */
  private marked: string | null = null
  private readonly moving = createMovingRows()

  constructor(space: OpenSpace) {
    this.space = space
    this.commands = new RowCommands(space)
    makeObservable<this, 'listed'>(this, { sheet: observableRef, listed: observableRef })
  }

  /**
   * Opens the details of a task or a subtask; `isHeld` for one opened from its subtask or found by the
   * search, which the rows may not have.
   */
  readonly open = (id: string, isHeld = false) => {
    if (this.sheet?.id === id) return
    const { space } = this
    const sheet: TaskSheet = new TaskSheet({
      ...{ id, space, isHeld, commands: this.commands, first: this.known(id) },
      owner: {
        // Another task may be open by the time this one is written.
        close: (sheet) => {
          if (this.sheet === sheet) this.setSheet(null)
        },
        openParent: (parent) => this.open(parent.id, true),
        leave: (next) => {
          this.setSheet(null)
          next()
        },
        // They may show another task by now.
        goOn: (from, next) => {
          if (this.sheet?.id === from) this.sheet.goOn(next)
        },
      },
      isListed: () => this.listed !== null && hasRow(this.listed, sheet.id),
    })
    this.setSheet(sheet)
  }
  private setSheet(sheet: TaskSheet | null) {
    runInAction(() => (this.sheet = sheet))
  }
  /** A task as the rows have it, for its details until they are read. */
  private known(id: string) {
    const { tasks } = this.space.stores
    const occurrence = tasks.occurrence(id)
    if (occurrence) return new OpenedTask({ occurrence })
    const item = this.listed
      ?.flatMap((row) => [row, ...row.children])
      .find((row): row is TaskListItem => row.id === id && 'taskId' in row)
    return item ? tasks.openedItem(item) : null
  }

  /**
   * Hears what rows the screen has now, null until they are read, and all the tasks it is of, if some have
   * no row.
   */
  shows(rows: readonly ShownRow[] | null, listed: ScreenTasks['listed'] = rows) {
    runInAction(() => (this.listed = listed))
    if (this.marked === null || !rows || hasRow(rows, this.marked)) return
    this.marked = null
    this.moving.moved()
  }

  readonly actions: RowActions = {
    mark: (id, completed) => {
      if (!this.moving.still()) return null
      this.marked = id
      return this.commands.complete.run({ id, completed }).then((done) => done !== null)
    },
    unskip: (id) => {
      if (!this.moving.still()) return
      void this.commands.skip.run({ id, skipped: false }).then((done) => {
        if (done) AccessibilityInfo.announceForAccessibility('Пропуск снят')
      })
    },
    restore: (taskId) =>
      void this.moving.run(async () => (await this.commands.restore.run(taskId)) !== null),
    open: (id) => this.open(id),
    expand: (taskId, shown) => this.space.stores.place.expand(taskId, shown),
    moved: () => this.moving.moved(),
  }
}
