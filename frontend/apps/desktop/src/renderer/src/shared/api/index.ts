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
export const setTaskCompleted: DesktopApi['setTaskCompleted'] = (scope, occurrence, completed) =>
  window.steady.setTaskCompleted(scope, occurrence, completed)
export const setTaskPlannedTime: DesktopApi['setTaskPlannedTime'] = (scope, occurrence, minutes) =>
  window.steady.setTaskPlannedTime(scope, occurrence, minutes)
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
  TaskList,
  TaskListCounts,
  TaskListItem,
  TaskOccurrence,
  ViewState,
} from '../../../../ipc'
