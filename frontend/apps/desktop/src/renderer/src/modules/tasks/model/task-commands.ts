import { useMutation } from '@tanstack/react-query'
import {
  deleteTask,
  discardRefusedTask,
  restoreTask,
  undoTaskCreation,
  type TaskOccurrence,
} from '@/shared/api'
import type { Notes } from './notes'
import type { useNotice } from './notice'
import type { useSelection } from './selection'

/**
 * A command on a task as a whole. `tasks` are the ids of every task it takes, whose notes go with
 * it: the task itself by default, a parent with its subtasks later (#161).
 */
export type TaskCommand = {
  /** Runs it; true once it is done. */
  run: (task: TaskOccurrence, tasks?: readonly string[]) => Promise<boolean>
  /** The occurrence it failed for the last time; null after it was done. */
  failed: string | null
}

function useCommand(
  command: (task: TaskOccurrence, tasks: readonly string[]) => Promise<void>,
): TaskCommand {
  const mutation = useMutation({
    mutationFn: ({ task, tasks }: { task: TaskOccurrence; tasks: readonly string[] }) =>
      command(task, tasks),
    retry: false,
    gcTime: 0,
    networkMode: 'always',
  })
  return {
    async run(task, tasks = [task.taskId]) {
      // A second press while it runs is the same command.
      if (mutation.isPending) return false
      try {
        await mutation.mutateAsync({ task, tasks })
        return true
      } catch {
        return false
      }
    },
    failed: mutation.isError ? mutation.variables.task.id : null,
  }
}

type TaskCommandsProps = {
  scope: string
  selection: Pick<ReturnType<typeof useSelection>, 'hold' | 'remove'>
  notes: Notes
  notice: Pick<ReturnType<typeof useNotice>, 'show'>
}

/** The commands on a whole task in the space of `scope`, with its place in the details and notes. */
export function useTaskCommands({ scope, selection, notes, notice }: TaskCommandsProps) {
  /** Runs a command that takes a task away; its details stay until the task is gone. */
  async function takeAway(id: string, command: () => Promise<void>) {
    selection.hold(id)
    await command()
    selection.remove(id)
  }
  /** Runs a command that leaves nothing of a task; its details must not save the notes any more. */
  const takeAwayForGood = (id: string, tasks: readonly string[], command: () => Promise<void>) =>
    takeAway(id, async () => {
      await command()
      notes.drop(tasks)
    })
  /** Restores a task and saves what a deletion on another device met in the notes. */
  async function bringBack({ taskId }: TaskOccurrence, tasks: readonly string[]) {
    await restoreTask(scope, taskId)
    await notes.save(tasks)
  }
  return {
    /** Moves a task to «Удалённые» and tells it with «Отменить»; its details close with it. */
    remove: useCommand(async (task, tasks) => {
      // A deleted task takes no changes: what is typed in its note goes first.
      await notes.save(tasks)
      await takeAway(task.id, () => deleteTask(scope, task.taskId))
      notice.show({
        label: 'Задача перемещена в «Удалённые»',
        failure: 'Не удалось восстановить задачу.',
        undo: () => bringBack(task, tasks),
      })
    }),
    /** Removes a task whose creation Focus refused from this Mac; its details close with it. */
    discard: useCommand(({ id, taskId }, tasks) =>
      takeAwayForGood(id, tasks, () => discardRefusedTask(scope, taskId)),
    ),
    /** Brings a deleted task back; its details stay open with it. */
    restore: useCommand(async (task, tasks) => {
      selection.hold(task.id)
      await bringBack(task, tasks)
    }),
    /** Tells that a task was created, with «Отменить», which leaves nothing of it. */
    tellCreated({ id, taskId }: TaskOccurrence, tasks: readonly string[] = [taskId]) {
      notice.show({
        label: 'Задача создана',
        failure: 'Не удалось отменить добавление.',
        undo: () => takeAwayForGood(id, tasks, () => undoTaskCreation(scope, taskId)),
        near: 'line',
      })
    },
  }
}
