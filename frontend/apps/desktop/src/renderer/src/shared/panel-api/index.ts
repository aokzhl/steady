import type { PanelApi } from '../../../../panel-ipc'

declare global {
  interface Window {
    steadyPanel: PanelApi
  }
}

/** What the page of the panel has of main, in place of `shared/api` of the window. */
export const panelApi: PanelApi = {
  watchSession: (listener) => window.steadyPanel.watchSession(listener),
  start: (tool) => window.steadyPanel.start(tool),
  change: (session, action) => window.steadyPanel.change(session, action),
  adjust: (session, minutes) => window.steadyPanel.adjust(session, minutes),
  save: () => window.steadyPanel.save(),
  watchPlace: (listener) => window.steadyPanel.watchPlace(listener),
  resize: (size) => window.steadyPanel.resize(size),
  point: (inside) => window.steadyPanel.point(inside),
  press: (byKeys) => window.steadyPanel.press(byKeys),
  close: () => window.steadyPanel.close(),
  openSteady: () => window.steadyPanel.openSteady(),
}
export type { PanelApi, PanelPlace, SurfaceSession } from '../../../../panel-ipc'
