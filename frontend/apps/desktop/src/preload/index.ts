import { contextBridge, ipcRenderer } from 'electron'

import { readinessChannel, type DesktopApi } from '../ipc'

const api: DesktopApi = {
  readServiceReadiness: (service) => ipcRenderer.invoke(readinessChannel, service),
}

contextBridge.exposeInMainWorld('steady', api)
