import { performance } from 'node:perf_hooks'

import { BrowserWindow, screen, Tray } from 'electron'
import { sessionTime } from '@steady/task-sync/time-session'

import {
  panelSessionChannel,
  type ActiveSession,
  type SessionAction,
  type SessionTool,
  type SurfaceSession,
} from '../../../../panel-ipc'
import { boundsUnder, type Area } from '../model/place'
import { trayIcon } from './tray-icon'

/** The session of the space that is open, whoever it is of. */
export type OpenSession = {
  /** Calls `listener` with it now, after each change and as another space opens; null while none is. */
  follow: (listener: (read: { session: ActiveSession | null } | null) => void) => void
  start: (tool: SessionTool) => Promise<void>
  change: (session: string, action: SessionAction) => Promise<void>
  adjust: (session: string, minutes: number) => Promise<void>
  save: () => Promise<void>
}

type SurfacePorts = {
  session: Pick<OpenSession, 'follow'>
  /** The page of the panel and its preload. */
  url: string
  preload: string
  /** Checks drive the panel over CDP: it is never seen, takes no clicks and has no icon. */
  background: boolean
  /** Whether the app quits, so its windows close. */
  isQuitting: () => boolean
}

/** A press on the icon takes the focus from the open panel first, which hides it: it is not to open again. */
const samePress = 300

/**
 * The session outside the window: the icon of Steady in the menu bar with the time, and the panel it opens. They
 * have no state of the session of their own. The panel never makes Steady the active app.
 */
export function createSessionSurfaces({
  session,
  url,
  preload,
  background,
  isQuitting,
}: SurfacePorts) {
  let told: { session: ActiveSession | null; at: number } | null = null
  let ticking: NodeJS.Timeout | undefined
  /** Where the panel is, for a height it tells later. */
  let icon: Area | null = null
  let height = 246
  let hiddenAt = -Infinity

  const panel = new BrowserWindow({
    ...{ type: 'panel', title: 'Steady', show: false, width: 360, height: 276 },
    ...{ frame: false, transparent: true, hasShadow: false, resizable: false, movable: false },
    ...{ minimizable: false, maximizable: false, fullscreenable: false },
    ...{ skipTaskbar: true, hiddenInMissionControl: true, enableLargerThanScreen: true },
    webPreferences: {
      preload,
      ...{ contextIsolation: true, sandbox: true, nodeIntegration: false },
      backgroundThrottling: !background,
    },
  })
  panel.setAlwaysOnTop(true, 'status')
  panel.webContents.on('will-navigate', (event) => event.preventDefault())
  panel.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  const load = () =>
    panel.loadURL(url).catch((error: unknown) => console.error('Steady panel', error))
  panel.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit' || isQuitting()) return
    console.error('Steady panel stopped', details)
    hide()
    void load()
  })
  panel.on('close', (event) => {
    if (isQuitting()) return
    event.preventDefault()
    hide()
  })
  if (background) {
    panel.setOpacity(0)
    panel.setIgnoreMouseEvents(true)
    panel.showInactive()
  } else {
    panel.on('blur', hide)
  }
  void load()

  const tray = background ? null : new Tray(trayIcon())
  tray?.setToolTip('Steady')
  tray?.on('click', (_event, bounds) => {
    if (panel.isVisible()) return hide()
    if (performance.now() - hiddenAt < samePress) return
    icon = bounds
    place()
    // A window of this type takes the keys without the app becoming active.
    panel.show()
  })

  function hide() {
    // The checks find it by its page, which has to stay as it was.
    if (background || !panel.isVisible()) return
    panel.hide()
    hiddenAt = performance.now()
  }
  function place() {
    if (!icon) return
    panel.setBounds(boundsUnder(icon, height, screen.getDisplayMatching(icon).bounds))
  }

  function showTime() {
    clearTimeout(ticking)
    if (!tray || tray.isDestroyed()) return
    if (!told?.session) return tray.setTitle('')
    const { text, changesIn } = sessionTime(told.session, performance.now() - told.at)
    tray.setTitle(text, { fontType: 'monospacedDigit' })
    if (changesIn !== null) ticking = setTimeout(showTime, changesIn)
  }
  const read = (): SurfaceSession | null =>
    told && { session: told.session, passed: performance.now() - told.at }

  session.follow((next) => {
    told = next && { session: next.session, at: performance.now() }
    showTime()
    if (!panel.isDestroyed()) panel.webContents.send(panelSessionChannel, read())
  })

  return {
    read,
    hide,
    resize(next: number) {
      height = next
      place()
    },
    contents: () => (panel.isDestroyed() ? null : panel.webContents),
  }
}
