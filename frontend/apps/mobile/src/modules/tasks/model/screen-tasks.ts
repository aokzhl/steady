import { OpenedTask } from '@steady/stores'
import { makeObservable, observableRef, reaction, runInAction } from 'mobx'
import { AccessibilityInfo } from 'react-native'
import { createMovingRows } from '@/shared/lib/moving-rows'
import type { OpenSpace } from './open-space'
import { RowCommands } from '../commons/model/row-commands'
import { hasRow, type RowActions, type ShownRow, type ShownRows } from '../commons/model/rows'
import { TaskSheet } from '../task-details'

/** What the user does with the tasks of one screen: their marks, and whose details are open over it. */
export class ScreenTasks {
  readonly space: OpenSpace
  readonly commands: RowCommands
  /** The details the user opened over the screen. */
  sheet: TaskSheet | null = null
  /** The tasks that keep their details open; null until they are read. */
  private listed: readonly ShownRow[] | null = null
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
  /** A task as the space has it already, for its details until they are read. */
  private known(id: string) {
    const occurrence = this.space.stores.tasks.occurrence(id)
    return occurrence && new OpenedTask({ occurrence })
  }

  /** Follows what the screen shows until the returned stop is called. */
  follow(shown: ShownRows) {
    return reaction(
      () => [shown.rows, shown.all] as const,
      ([rows, all]) => this.show(rows, all),
      {
        equals: (before, next) => before.every((rows, at) => rows === next[at]),
        fireImmediately: true,
      },
    )
  }
  private show(rows: ShownRows['rows'], all: ShownRows['all']) {
    runInAction(() => (this.listed = all))
    if (this.marked === null || !rows || hasRow(rows, this.marked)) return
    this.marked = null
    this.moving.moved()
  }

  readonly actions: RowActions = {
    mark: (id, completed) => {
      if (!this.moving.still()) return null
      this.marked = id
      return this.commands.complete.run({ id, completed }).then((done) => {
        // The row that left with the mark is back, and the others moved under the finger.
        if (done === null && this.marked !== id) this.moving.moved()
        return done !== null
      })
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
