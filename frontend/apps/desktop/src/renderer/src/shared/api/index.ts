import type { DesktopApi } from '../../../../ipc'

declare global {
  interface Window {
    steady: DesktopApi
  }
}

export const getAccountContext: DesktopApi['getAccountContext'] = () =>
  window.steady.getAccountContext()
export const watchTaskList: DesktopApi['watchTaskList'] = (scope, list, today, listener) =>
  window.steady.watchTaskList(scope, list, today, listener)
export const watchTaskCounts: DesktopApi['watchTaskCounts'] = (scope, today, listener) =>
  window.steady.watchTaskCounts(scope, today, listener)
export const watchTasksEmpty: DesktopApi['watchTasksEmpty'] = (scope, listener) =>
  window.steady.watchTasksEmpty(scope, listener)
export const watchFirstLoad: DesktopApi['watchFirstLoad'] = (scope, listener) =>
  window.steady.watchFirstLoad(scope, listener)
export const reopenTasks: DesktopApi['reopenTasks'] = (scope) => window.steady.reopenTasks(scope)
export const readViewState: DesktopApi['readViewState'] = (scope) =>
  window.steady.readViewState(scope)
export const saveViewState: DesktopApi['saveViewState'] = (scope, change) =>
  window.steady.saveViewState(scope, change)
export const onSystemResumed: DesktopApi['onSystemResumed'] = (listener) =>
  window.steady.onSystemResumed(listener)
export const createTask: DesktopApi['createTask'] = (scope, input) =>
  window.steady.createTask(scope, input)
export const undoTaskCreation: DesktopApi['undoTaskCreation'] = (scope, task) =>
  window.steady.undoTaskCreation(scope, task)
export const discardRefusedTask: DesktopApi['discardRefusedTask'] = (scope, task) =>
  window.steady.discardRefusedTask(scope, task)
export const deleteTask: DesktopApi['deleteTask'] = (scope, task) =>
  window.steady.deleteTask(scope, task)
export const restoreTask: DesktopApi['restoreTask'] = (scope, task) =>
  window.steady.restoreTask(scope, task)
export const setTaskCompleted: DesktopApi['setTaskCompleted'] = (scope, occurrence, completed) =>
  window.steady.setTaskCompleted(scope, occurrence, completed)
export const setTaskSchedule: DesktopApi['setTaskSchedule'] = (
  scope,
  occurrence,
  schedule,
  basedOn,
) => window.steady.setTaskSchedule(scope, occurrence, schedule, basedOn)
export const watchTask: DesktopApi['watchTask'] = (scope, occurrence, listener) =>
  window.steady.watchTask(scope, occurrence, listener)
export const renameTask: DesktopApi['renameTask'] = (scope, task, title, basedOn) =>
  window.steady.renameTask(scope, task, title, basedOn)
export const setTaskPriority: DesktopApi['setTaskPriority'] = (scope, task, priority) =>
  window.steady.setTaskPriority(scope, task, priority)
export const setTaskNote: DesktopApi['setTaskNote'] = (scope, task, note, basedOn) =>
  window.steady.setTaskNote(scope, task, note, basedOn)
export const openLink: DesktopApi['openLink'] = (address) => window.steady.openLink(address)
export const readDraft: DesktopApi['readDraft'] = (scope) => window.steady.readDraft(scope)
export const saveDraft: DesktopApi['saveDraft'] = (scope, draft) =>
  window.steady.saveDraft(scope, draft)
export const deleteDraft: DesktopApi['deleteDraft'] = (scope) => window.steady.deleteDraft(scope)
export const createTaskFromDraft: DesktopApi['createTaskFromDraft'] = (scope) =>
  window.steady.createTaskFromDraft(scope)
export const setUnsavedInput: DesktopApi['setUnsavedInput'] = (unsaved) =>
  window.steady.setUnsavedInput(unsaved)
export const onLeaveRequested: DesktopApi['onLeaveRequested'] = (listener) =>
  window.steady.onLeaveRequested(listener)
export const answerLeave: DesktopApi['answerLeave'] = (leave) => window.steady.answerLeave(leave)
export const readUnsentTaskChanges: DesktopApi['readUnsentTaskChanges'] = () =>
  window.steady.readUnsentTaskChanges()
export const signIn: DesktopApi['signIn'] = (credentials) => window.steady.signIn(credentials)
export const signOut: DesktopApi['signOut'] = () => window.steady.signOut()
export const flushRevocations: DesktopApi['flushRevocations'] = () =>
  window.steady.flushRevocations()
export type {
  AccountContext,
  Credentials,
  FirstLoad,
  TaskDetails,
  TaskDraft,
  TaskList,
  TaskListCounts,
  TaskListItem,
  TaskOccurrence,
  TaskPriority,
  TaskSchedule,
  ViewState,
} from '../../../../ipc'
