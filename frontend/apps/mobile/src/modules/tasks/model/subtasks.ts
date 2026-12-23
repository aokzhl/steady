import { createSubtaskKeeper, type SubtaskKeeper } from '@steady/task-sync/subtask-keeper'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { AppState } from 'react-native'
import { tasksFor } from '@/modules/task-space'
import { holdUnsavedInput } from '@/shared/lib/unsaved-input'

/**
 * The titles the user types for new subtasks of the saved tasks of `owner`. They live with the open
 * space, not with the details: one that could not be added waits there for the next ones.
 */
export function useSubtaskTitles(owner: string) {
  const [titles] = useState(() =>
    createSubtaskKeeper({
      async add(task, title) {
        try {
          return await tasksFor(owner).addChild(task, { title })
        } catch (error) {
          console.error('Steady subtask', error)
          throw error
        }
      },
      hold: (save) =>
        holdUnsavedInput({
          save,
          loss: 'Подзадача не добавлена. Если сменить аккаунт, её название пропадёт.',
        }),
    }),
  )
  useEffect(() => titles.end, [titles])
  return titles
}

/** What is typed for the next subtask of the task `taskId`, as its open details show it. */
export function useTypedSubtask(titles: SubtaskKeeper, taskId: string) {
  const typed = useSyncExternalStore(titles.subscribe, () => titles.state(taskId))
  useEffect(() => {
    const app = AppState.addEventListener('change', (state) => {
      // «inactive» is also a glance at the notifications: a half-typed title is not finished yet.
      if (state === 'background') void titles.add(taskId)
    })
    return () => app.remove()
  }, [titles, taskId])
  return {
    ...typed,
    /** Whether anything is typed that is no subtask yet. */
    unsaved: typed.text.trim() !== '',
    change: (text: string) => titles.change(taskId, text),
    /** Adds what is typed; false if it could not be, and then `problemNow` tells why. */
    add: () => titles.add(taskId),
    problemNow: () => titles.state(taskId).problem,
    discard: () => titles.drop([taskId]),
  }
}
