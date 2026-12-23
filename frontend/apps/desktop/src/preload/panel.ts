import { contextBridge, ipcRenderer } from 'electron'

import {
  panelAdjustChannel,
  panelChangeChannel,
  panelCloseChannel,
  panelOpenSteadyChannel,
  panelPlaceChannel,
  panelPointChannel,
  panelPressChannel,
  panelReadChannel,
  panelReadPlaceChannel,
  panelSaveChannel,
  panelSessionChannel,
  panelSizeChannel,
  panelStartChannel,
  type PanelApi,
  type SurfaceSession,
} from '../panel-ipc'

/** Calls `listener` with what main tells on `channel`, and first with what it answers on `readChannel`. */
function follow<T>(channel: string, readChannel: string, listener: (value: T) => void, none?: T) {
  let told = false
  const changed = (_event: unknown, value: T) => {
    told = true
    listener(value)
  }
  ipcRenderer.on(channel, changed)
  // A change that came first is newer than this answer.
  ipcRenderer.invoke(readChannel).then(
    (value: T) => told || listener(value),
    () => told || none === undefined || listener(none),
  )
  return () => {
    ipcRenderer.removeListener(channel, changed)
  }
}

const api: PanelApi = {
  watchSession: (listener) =>
    follow<SurfaceSession | null>(panelSessionChannel, panelReadChannel, listener, null),
  watchPlace: (listener) => follow(panelPlaceChannel, panelReadPlaceChannel, listener),
  point: (inside) => ipcRenderer.invoke(panelPointChannel, inside),
  press: (byKeys) => ipcRenderer.invoke(panelPressChannel, byKeys),
  start: (tool) => ipcRenderer.invoke(panelStartChannel, tool),
  change: (session, action) => ipcRenderer.invoke(panelChangeChannel, session, action),
  adjust: (session, minutes) => ipcRenderer.invoke(panelAdjustChannel, session, minutes),
  save: () => ipcRenderer.invoke(panelSaveChannel),
  resize: (size) => ipcRenderer.invoke(panelSizeChannel, size),
  close: () => ipcRenderer.invoke(panelCloseChannel),
  openSteady: () => ipcRenderer.invoke(panelOpenSteadyChannel),
}

contextBridge.exposeInMainWorld('steadyPanel', api)
