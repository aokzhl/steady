import type { DraftFile } from '@steady/task-sync/draft-keeper'
import {
  addChild,
  createTask,
  createTaskFromDraft,
  deleteDraft,
  deleteTask,
  discardRefusedTask,
  onSystemResumed,
  readDraft,
  reopenTasks,
  restoreTask,
  saveDraft,
  setTaskNote,
  setTaskSkipped,
  undoTaskCreation,
  undoTaskMove,
  watchFirstLoad,
  watchTask,
  type FirstLoad,
  type MovedOccurrence,
  type TaskDetails,
  type TaskOccurrence,
} from '@/shared/api'

/** The task the quick add line creates. */
export type QuickTask = {
  title: string
  day: string | null
  project: string | null
  labels: readonly string[]
}

/** What the window asks of its space besides the records of the stores. A test gives a fake one. */
export type WindowApi = {
  /** Null tells that it cannot be read. */
  watchFirstLoad(listener: (load: FirstLoad | null) => void): () => void
  /** Opens the file of the space anew after it could not be read. */
  reopen(): Promise<void>
  /** The occurrence as it is now; null if it is gone or cannot be read. */
  readTask(occurrence: string): Promise<TaskDetails | null>
  createTask(task: QuickTask): Promise<TaskOccurrence>
  /** With `stopSession` the session of the task ends too; without it one refuses. */
  deleteTask(task: string, stopSession: boolean): Promise<void>
  restoreTask(task: string): Promise<void>
  /** Removes a task whose creation the server refused from this device. */
  discardRefused(task: string): Promise<void>
  undoCreation(task: string): Promise<void>
  undoSkip(occurrence: string): Promise<void>
  /** The occurrence the lists go on with, if the moved one is no more. */
  undoMove(moved: MovedOccurrence): Promise<TaskOccurrence | null>
  addChild(task: string, title: string): Promise<TaskOccurrence>
  setNote(task: string, note: string | null, basedOn: number | undefined): Promise<void>
  draft: DraftFile
  /** The Mac woke up. */
  onResumed(listener: () => void): () => void
}

/** The space of `scope` in main. */
export const windowApi = (scope: string): WindowApi => ({
  watchFirstLoad: (listener) => watchFirstLoad(scope, listener),
  reopen: () => reopenTasks(scope),
  readTask: (occurrence) =>
    new Promise((resolve) => {
      const stop = watchTask(scope, occurrence, (details) => {
        stop()
        resolve(details)
      })
    }),
  createTask: (task) => createTask(scope, task),
  deleteTask: (task, stopSession) => deleteTask(scope, task, stopSession),
  restoreTask: (task) => restoreTask(scope, task),
  discardRefused: (task) => discardRefusedTask(scope, task),
  undoCreation: (task) => undoTaskCreation(scope, task),
  undoSkip: (occurrence) => setTaskSkipped(scope, occurrence, false),
  undoMove: (moved) => undoTaskMove(scope, moved),
  addChild: (task, title) => addChild(scope, task, title),
  setNote: (task, note, basedOn) => setTaskNote(scope, task, note, basedOn),
  draft: {
    read: () => readDraft(scope),
    save: (draft) => saveDraft(scope, draft),
    remove: () => deleteDraft(scope),
    create: () => createTaskFromDraft(scope),
  },
  onResumed: onSystemResumed,
})
