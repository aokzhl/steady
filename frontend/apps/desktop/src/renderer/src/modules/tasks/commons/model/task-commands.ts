import { refusalOf } from '@steady/task-sync/task-refusal'
import { movedLabel } from '@steady/task-sync/task-schedule'
import { makeObservable, observableRef, runInAction } from 'mobx'
import type { MovedOccurrence, TaskOccurrence } from '@/shared/api'
import type { WindowApi } from '../api/window-api'
import type { NoticeStore } from '@/shared/ui/notice'
import type { Notes } from '@/modules/task-note'
import type { SelectionStore } from './selection'
import type { Subtasks } from './subtasks'

/** The task a command is on, as a row, the details or an answer of the space have it. */
export type CommandedTask = {
  id: string
  taskId: string
  parent?: object | null
  children?: readonly { taskId: string }[]
}

/** A command on a task as a whole, with its subtasks. */
export class TaskCommand<Way = undefined> {
  /** The occurrence it failed for the last time, with why the space refused it; null after it was done. */
  failed: { id: string; refusal: string | null } | null = null
  private isRunning = false
  private readonly command: (task: CommandedTask, way: Way) => Promise<void>
  private readonly ask: (task: CommandedTask) => Promise<{ way: Way } | null>

  /** `ask` tells how to run it before it does, or that the user does not want it after all with null. */
  constructor(
    command: (task: CommandedTask, way: Way) => Promise<void>,
    ask: (task: CommandedTask) => Promise<{ way: Way } | null>,
  ) {
    this.command = command
    this.ask = ask
    makeObservable(this, { failed: observableRef })
  }

  /** Runs it; true once it is done. */
  readonly run = async (task: CommandedTask) => {
    // A second press while it runs is the same command.
    if (this.isRunning) return false
    const asked = await this.ask(task)
    if (!asked) return false
    this.isRunning = true
    runInAction(() => (this.failed = null))
    try {
      await this.command(task, asked.way)
      return true
    } catch (error) {
      runInAction(() => (this.failed = { id: task.id, refusal: refusalOf(error) }))
      return false
    } finally {
      this.isRunning = false
    }
  }

  /** Why it failed for an occurrence the last time, `otherwise` if the space did not refuse it. */
  failureOf(id: string, otherwise: string) {
    return this.failed?.id === id ? (this.failed.refusal ?? otherwise) : null
  }
}

const atOnce = async () => ({ way: undefined })

type TaskCommandsProps = {
  api: Pick<
    WindowApi,
    'deleteTask' | 'restoreTask' | 'discardRefused' | 'undoCreation' | 'undoMove' | 'undoSkip'
  >
  selection: Pick<SelectionStore, 'hold' | 'remove'>
  notes: Notes
  subtasks: Subtasks
  notice: Pick<NoticeStore, 'show'>
  /** See `StopQuestion.ask`. */
  stopsSession: (task: CommandedTask) => Promise<boolean | null>
  /** The occurrence `moved` is no more once its move was undone: the lists go on with `next`. */
  onUndone: (moved: string, next: TaskOccurrence) => void
}

/** The commands on a whole task, with its place in the details and its notes. */
export class TaskCommands {
  /** Moves a task to «Удалённые» and tells it with «Отменить»; its details close with it. */
  readonly remove: TaskCommand<boolean>
  /** Removes a task whose creation Focus refused from this Mac; its details close with it. */
  readonly discard: TaskCommand
  /** Brings a deleted task back; its details stay open with it. */
  readonly restore: TaskCommand
  private readonly parts: TaskCommandsProps

  constructor(parts: TaskCommandsProps) {
    this.parts = parts
    const { api, selection, notes, subtasks, notice, stopsSession } = parts
    this.remove = new TaskCommand(
      async (task, stopSession) => {
        // A deleted task takes no changes: what is typed for a subtask and in the notes goes first.
        await subtasks.typed.add(task.taskId)
        await notes.save(subtasks.familyOf(task))
        await this.takeAway(task.id, () => api.deleteTask(task.taskId, stopSession))
        notice.show({
          label: (task.parent ? 'Подзадача перемещена' : 'Задача перемещена') + ' в «Удалённые»',
          undo: { run: () => this.bringBack(task), failure: 'Не удалось восстановить задачу.' },
        })
      },
      async (task) => {
        const way = await stopsSession(task)
        return way === null ? null : { way }
      },
    )
    this.discard = new TaskCommand(
      (task) => this.takeAwayForGood(task, () => api.discardRefused(task.taskId)),
      atOnce,
    )
    this.restore = new TaskCommand(async (task) => {
      selection.hold(task.id)
      await this.bringBack(task)
    }, atOnce)
  }

  /** Tells that an occurrence was moved, with «Отменить», which returns the day it had. */
  tellMoved(moved: MovedOccurrence) {
    const { api, notice, onUndone } = this.parts
    notice.show({
      label: movedLabel(moved),
      undo: {
        async run() {
          const next = await api.undoMove(moved)
          if (next) onUndone(moved.occurrence, next)
        },
        failure: moved.to === null ? 'Не удалось вернуть день.' : 'Не удалось отменить перенос.',
      },
      moved: moved.occurrence,
    })
  }
  /** Tells that a week was skipped from a list that shows it no more, with «Отменить». */
  tellSkipped(occurrence: string) {
    const { api, notice } = this.parts
    notice.show({
      label: 'Неделя пропущена',
      undo: {
        run: () => api.undoSkip(occurrence),
        failure: 'Не удалось вернуть неделю.',
      },
    })
  }
  /** Tells that a task was created, with «Отменить», which leaves nothing of it. */
  tellCreated(task: CommandedTask) {
    const { api, notice } = this.parts
    notice.show({
      label: 'Задача создана',
      undo: {
        run: () => this.takeAwayForGood(task, () => api.undoCreation(task.taskId)),
        failure: 'Не удалось отменить добавление.',
      },
      near: 'line',
      takes: task.taskId,
    })
  }

  /** Runs a command that takes a task away; its details stay until the task is gone. */
  private async takeAway(id: string, command: () => Promise<void>) {
    const { selection } = this.parts
    selection.hold(id)
    await command()
    selection.remove(id)
  }
  /**
   * Runs a command that leaves nothing of a task and of its subtasks; nothing may save their notes any
   * more.
   */
  private takeAwayForGood(task: CommandedTask, command: () => Promise<void>) {
    const { notes, subtasks } = this.parts
    return this.takeAway(task.id, async () => {
      await command()
      const gone = subtasks.familyOf(task)
      notes.drop(gone)
      subtasks.typed.drop(gone)
    })
  }
  /** Restores a task and saves what a deletion on another device met in the notes. */
  private async bringBack(task: CommandedTask) {
    const { api, notes, subtasks } = this.parts
    await api.restoreTask(task.taskId)
    await notes.save(subtasks.familyOf(task))
  }
}
