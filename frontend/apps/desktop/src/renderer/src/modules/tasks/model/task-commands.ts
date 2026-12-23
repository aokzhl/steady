import { useMutation } from '@tanstack/react-query'
import { refusalOf } from '@steady/task-sync/task-refusal'
import { movedLabel } from '@steady/task-sync/task-schedule'
import {
  deleteTask,
  discardRefusedTask,
  restoreTask,
  setTaskSkipped,
  undoTaskMove,
  type MovedOccurrence,
  undoTaskCreation,
  type TaskOccurrence,
} from '@/shared/api'
import type { Notes } from './notes'
import type { useNotice } from './notice'
import type { useSelection } from './selection'
import type { Subtasks } from './subtasks'

/** A command on a task as a whole, with its subtasks. */
export type TaskCommand = {
  /** Runs it; true once it is done. */
  run: (task: TaskOccurrence) => Promise<boolean>
  /** The occurrence it failed for the last time, with why the space refused it; null after it was done. */
  failed: { id: string; refusal: string | null } | null
}

/** `ask` tells how to run it before it does, or that the user does not want it after all with null. */
function useCommand<Way = undefined>(
  command: (task: TaskOccurrence, way: Way) => Promise<void>,
  ask: (task: TaskOccurrence) => Promise<{ way: Way } | null>,
): TaskCommand {
  const mutation = useMutation({
    mutationFn: ({ task, way }: { task: TaskOccurrence; way: Way }) => command(task, way),
    retry: false,
    gcTime: 0,
    networkMode: 'always',
  })
  return {
    async run(task) {
      // A second press while it runs is the same command.
      if (mutation.isPending) return false
      const asked = await ask(task)
      if (!asked) return false
      try {
        await mutation.mutateAsync({ task, ...asked })
        return true
      } catch {
        return false
      }
    },
    failed: mutation.isError
      ? { id: mutation.variables.task.id, refusal: refusalOf(mutation.error) }
      : null,
  }
}

const atOnce = async () => ({ way: undefined })

type TaskCommandsProps = {
  scope: string
  selection: Pick<ReturnType<typeof useSelection>, 'hold' | 'remove'>
  notes: Notes
  subtasks: Subtasks
  notice: Pick<ReturnType<typeof useNotice>, 'show'>
  /**
   * Whether to stop the session with the deletion of a task: true once the user has confirmed it, false
   * without one of the task, null to leave everything as it is.
   */
  stopsSession: (task: TaskOccurrence) => Promise<boolean | null>
  /** The occurrence `moved` is no more once its move was undone: the lists go on with `next`. */
  onUndone: (moved: string, next: TaskOccurrence) => void
}

/** The commands on a whole task in the space of `scope`, with its place in the details and notes. */
export function useTaskCommands({
  scope,
  selection,
  notes,
  subtasks,
  notice,
  stopsSession,
  onUndone,
}: TaskCommandsProps) {
  /** Runs a command that takes a task away; its details stay until the task is gone. */
  async function takeAway(id: string, command: () => Promise<void>) {
    selection.hold(id)
    await command()
    selection.remove(id)
  }
  /**
   * Runs a command that leaves nothing of a task and of its subtasks; nothing may save their notes any
   * more.
   */
  const takeAwayForGood = (task: TaskOccurrence, command: () => Promise<void>) =>
    takeAway(task.id, async () => {
      await command()
      const gone = subtasks.familyOf(task)
      notes.drop(gone)
      subtasks.typed.drop(gone)
    })
  /** Restores a task and saves what a deletion on another device met in the notes. */
  async function bringBack(task: TaskOccurrence) {
    await restoreTask(scope, task.taskId)
    await notes.save(subtasks.familyOf(task))
  }
  return {
    /** Moves a task to «Удалённые» and tells it with «Отменить»; its details close with it. */
    remove: useCommand(
      async (task, stopSession: boolean) => {
        // A deleted task takes no changes: what is typed for a subtask and in the notes goes first.
        await subtasks.typed.add(task.taskId)
        await notes.save(subtasks.familyOf(task))
        await takeAway(task.id, () => deleteTask(scope, task.taskId, stopSession))
        notice.show({
          label: (task.parent ? 'Подзадача перемещена' : 'Задача перемещена') + ' в «Удалённые»',
          undo: { run: () => bringBack(task), failure: 'Не удалось восстановить задачу.' },
        })
      },
      async (task) => {
        const way = await stopsSession(task)
        return way === null ? null : { way }
      },
    ),
    /** Removes a task whose creation Focus refused from this Mac; its details close with it. */
    discard: useCommand(
      (task) => takeAwayForGood(task, () => discardRefusedTask(scope, task.taskId)),
      atOnce,
    ),
    /** Brings a deleted task back; its details stay open with it. */
    restore: useCommand(async (task) => {
      selection.hold(task.id)
      await bringBack(task)
    }, atOnce),
    /** Tells that an occurrence was moved, with «Отменить», which returns the day it had. */
    tellMoved(moved: MovedOccurrence) {
      notice.show({
        label: movedLabel(moved),
        undo: {
          async run() {
            const next = await undoTaskMove(scope, moved)
            if (next) onUndone(moved.occurrence, next)
          },
          failure: moved.to === null ? 'Не удалось вернуть день.' : 'Не удалось отменить перенос.',
        },
        moved: moved.occurrence,
      })
    },
    /** Tells that a week was skipped from a list that shows it no more, with «Отменить». */
    tellSkipped(occurrence: string) {
      notice.show({
        label: 'Неделя пропущена',
        undo: {
          run: () => setTaskSkipped(scope, occurrence, false),
          failure: 'Не удалось вернуть неделю.',
        },
      })
    },
    /** Tells that a task was created, with «Отменить», which leaves nothing of it. */
    tellCreated(task: TaskOccurrence) {
      notice.show({
        label: 'Задача создана',
        undo: {
          run: () => takeAwayForGood(task, () => undoTaskCreation(scope, task.taskId)),
          failure: 'Не удалось отменить добавление.',
        },
        near: 'line',
        takes: task.taskId,
      })
    },
  }
}
