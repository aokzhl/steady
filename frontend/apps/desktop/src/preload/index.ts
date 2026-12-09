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
  type DesktopApi,
} from '../ipc'

const api: DesktopApi = {
  getAccount: () => ipcRenderer.invoke(currentAccountChannel),
  getAccountContext: () => ipcRenderer.invoke(accountContextChannel),
  readDemoTask: (scope) => ipcRenderer.invoke(readDemoTaskChannel, scope),
  updateDemoTask: (scope, patch) => ipcRenderer.invoke(updateDemoTaskChannel, scope, patch),
  signIn: (credentials) => ipcRenderer.invoke(signInChannel, credentials),
  signOut: () => ipcRenderer.invoke(signOutChannel),
  flushRevocations: () => ipcRenderer.invoke(flushRevocationsChannel),
  readServiceReadiness: (service) => ipcRenderer.invoke(readinessChannel, service),
}

contextBridge.exposeInMainWorld('steady', api)
