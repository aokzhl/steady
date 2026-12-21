import { contextBridge, ipcRenderer } from 'electron'

import {
  accountContextChannel,
  signInChannel,
  signOutChannel,
  flushRevocationsChannel,
  watchDayTasksChannel,
  unwatchTasksChannel,
  tasksChangedChannel,
  createTaskChannel,
  setTaskCompletedChannel,
  setTaskPlannedTimeChannel,
  unsentTaskChangesChannel,
  type TaskOccurrence,
  type DesktopApi,
} from '../ipc'

const api: DesktopApi = {
  getAccountContext: () => ipcRenderer.invoke(accountContextChannel),
  createTask: (scope, input) => ipcRenderer.invoke(createTaskChannel, scope, input),
  setTaskCompleted: (scope, occurrence, completed) =>
    ipcRenderer.invoke(setTaskCompletedChannel, scope, occurrence, completed),
  setTaskPlannedTime: (scope, occurrence, minutes) =>
    ipcRenderer.invoke(setTaskPlannedTimeChannel, scope, occurrence, minutes),
  watchDayTasks(scope, day, listener) {
    // The renderer names the watch so no change can arrive before its id is known.
    const id = crypto.randomUUID()
    const changed = (_event: unknown, watch: unknown, tasks: TaskOccurrence[] | null) => {
      if (watch === id) listener(tasks)
    }
    ipcRenderer.on(tasksChangedChannel, changed)
    ipcRenderer.invoke(watchDayTasksChannel, scope, day, id).catch(() => listener(null))
    return () => {
      ipcRenderer.removeListener(tasksChangedChannel, changed)
      ipcRenderer.invoke(unwatchTasksChannel, id).catch(() => {})
    }
  },
  readUnsentTaskChanges: () => ipcRenderer.invoke(unsentTaskChangesChannel),
  signIn: (credentials) => ipcRenderer.invoke(signInChannel, credentials),
  signOut: () => ipcRenderer.invoke(signOutChannel),
  flushRevocations: () => ipcRenderer.invoke(flushRevocationsChannel),
}

contextBridge.exposeInMainWorld('steady', api)
