import { contextBridge, ipcRenderer } from 'electron'

import { currentAccountChannel, signInChannel, readinessChannel, type DesktopApi } from '../ipc'

const api: DesktopApi = {
  getAccount: () => ipcRenderer.invoke(currentAccountChannel),
  signIn: (credentials) => ipcRenderer.invoke(signInChannel, credentials),
  readServiceReadiness: (service) => ipcRenderer.invoke(readinessChannel, service),
}

contextBridge.exposeInMainWorld('steady', api)
