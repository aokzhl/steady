import { contextBridge, ipcRenderer } from 'electron'

import {
  currentAccountChannel,
  accountContextChannel,
  readDemoTaskChannel,
  updateDemoTaskChannel,
  signInChannel,
  signOutChannel,
  flushRevocationsChannel,
  readinessChannel,
  watchDayTasksChannel,
  unwatchDayTasksChannel,
  dayTasksChangedChannel,
  createTaskChannel,
  setTaskCompletedChannel,
  unsentTaskChangesChannel,
  type TaskOccurrence,
  type DesktopApi,
} from '../ipc'

const api: DesktopApi = {
  getAccount: () => ipcRenderer.invoke(currentAccountChannel),
  getAccountContext: () => ipcRenderer.invoke(accountContextChannel),
  readDemoTask: (scope) => ipcRenderer.invoke(readDemoTaskChannel, scope),
  updateDemoTask: (scope, patch) => ipcRenderer.invoke(updateDemoTaskChannel, scope, patch),
  createTask: (scope, input) => ipcRenderer.invoke(createTaskChannel, scope, input),
  setTaskCompleted: (scope, occurrence, completed) =>
    ipcRenderer.invoke(setTaskCompletedChannel, scope, occurrence, completed),
  watchDayTasks(scope, day, listener) {
    // The renderer names the watch so no change can arrive before its id is known.
    const id = crypto.randomUUID()
    const changed = (_event: unknown, watch: unknown, tasks: TaskOccurrence[] | null) => {
      if (watch === id) listener(tasks)
    }
    ipcRenderer.on(dayTasksChangedChannel, changed)
    ipcRenderer.invoke(watchDayTasksChannel, scope, day, id).catch(() => listener(null))
    return () => {
      ipcRenderer.removeListener(dayTasksChangedChannel, changed)
      ipcRenderer.invoke(unwatchDayTasksChannel, id).catch(() => {})
    }
  },
  readUnsentTaskChanges: () => ipcRenderer.invoke(unsentTaskChangesChannel),
  signIn: (credentials) => ipcRenderer.invoke(signInChannel, credentials),
  signOut: () => ipcRenderer.invoke(signOutChannel),
  flushRevocations: () => ipcRenderer.invoke(flushRevocationsChannel),
  readServiceReadiness: (service) => ipcRenderer.invoke(readinessChannel, service),
}

contextBridge.exposeInMainWorld('steady', api)
