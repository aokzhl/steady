import { contextBridge, ipcRenderer } from 'electron'

import {
  currentAccountChannel,
  signInChannel,
  signOutChannel,
  flushRevocationsChannel,
  readinessChannel,
  type DesktopApi,
} from '../ipc'

const api: DesktopApi = {
  getAccount: () => ipcRenderer.invoke(currentAccountChannel),
  signIn: (credentials) => ipcRenderer.invoke(signInChannel, credentials),
  signOut: () => ipcRenderer.invoke(signOutChannel),
  flushRevocations: () => ipcRenderer.invoke(flushRevocationsChannel),
  readServiceReadiness: (service) => ipcRenderer.invoke(readinessChannel, service),
}

contextBridge.exposeInMainWorld('steady', api)
