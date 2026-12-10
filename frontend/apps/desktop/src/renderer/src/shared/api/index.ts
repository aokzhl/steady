import type { DesktopApi } from '../../../../ipc'

declare global {
  interface Window {
    steady: DesktopApi
  }
}

export const readServiceReadiness: DesktopApi['readServiceReadiness'] = (service) =>
  window.steady.readServiceReadiness(service)

export type { ServiceId, ServiceStatus } from '../../../../ipc'

export const getAccountContext: DesktopApi['getAccountContext'] = () =>
  window.steady.getAccountContext()
export const readDemoTask: DesktopApi['readDemoTask'] = (scope) => window.steady.readDemoTask(scope)
export const updateDemoTask: DesktopApi['updateDemoTask'] = (scope, patch) =>
  window.steady.updateDemoTask(scope, patch)
export const watchDayTasks: DesktopApi['watchDayTasks'] = (scope, day, listener) =>
  window.steady.watchDayTasks(scope, day, listener)
export const createTask: DesktopApi['createTask'] = (scope, input) =>
  window.steady.createTask(scope, input)
export const setTaskCompleted: DesktopApi['setTaskCompleted'] = (scope, occurrence, completed) =>
  window.steady.setTaskCompleted(scope, occurrence, completed)
export const readUnsentTaskChanges: DesktopApi['readUnsentTaskChanges'] = () =>
  window.steady.readUnsentTaskChanges()
export const signIn: DesktopApi['signIn'] = (credentials) => window.steady.signIn(credentials)
export const signOut: DesktopApi['signOut'] = () => window.steady.signOut()
export const flushRevocations: DesktopApi['flushRevocations'] = () =>
  window.steady.flushRevocations()
export type { AccountContext, Credentials, TaskOccurrence, DemoTask } from '../../../../ipc'
