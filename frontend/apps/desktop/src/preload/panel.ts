import { contextBridge, ipcRenderer } from 'electron'

import {
  panelAdjustChannel,
  panelChangeChannel,
  panelCloseChannel,
  panelOpenSteadyChannel,
  panelReadChannel,
  panelSaveChannel,
  panelSessionChannel,
  panelSizeChannel,
  panelStartChannel,
  type PanelApi,
  type SurfaceSession,
} from '../panel-ipc'

const api: PanelApi = {
  watchSession(listener) {
    let told = false
    const changed = (_event: unknown, read: SurfaceSession | null) => {
      told = true
      listener(read)
    }
    ipcRenderer.on(panelSessionChannel, changed)
    // A change that came first is newer than this answer.
    ipcRenderer.invoke(panelReadChannel).then(
      (read: SurfaceSession | null) => told || listener(read),
      () => told || listener(null),
    )
    return () => {
      ipcRenderer.removeListener(panelSessionChannel, changed)
    }
  },
  start: (tool) => ipcRenderer.invoke(panelStartChannel, tool),
  change: (session, action) => ipcRenderer.invoke(panelChangeChannel, session, action),
  adjust: (session, minutes) => ipcRenderer.invoke(panelAdjustChannel, session, minutes),
  save: () => ipcRenderer.invoke(panelSaveChannel),
  resize: (height) => ipcRenderer.invoke(panelSizeChannel, height),
  close: () => ipcRenderer.invoke(panelCloseChannel),
  openSteady: () => ipcRenderer.invoke(panelOpenSteadyChannel),
}

contextBridge.exposeInMainWorld('steadyPanel', api)
