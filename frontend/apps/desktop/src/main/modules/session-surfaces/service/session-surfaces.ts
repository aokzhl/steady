import { readFileSync } from 'node:fs'
import { performance } from 'node:perf_hooks'

import { BrowserWindow, powerMonitor, screen, Tray } from 'electron'

import { panelPlaceChannel, panelSessionChannel } from '../../../../panel-ipc'
import { probeScreens } from '../api/screens-probe'
import type { KnownDisplay } from '../model/plan'
import { createSurfaces, type OpenSession, type PanelWindow, type SurfacesPorts } from './surfaces'
import { trayIcon } from './tray-icon'

type SessionSurfacesPorts = {
  session: Pick<OpenSession, 'follow'>
  /** The page of the panel and its preload. */
  url: string
  preload: string
  /**
   * Checks drive the panel over CDP: it is never seen, takes no clicks, has no icon and does not look at the pointer
   * and the screens of the Mac somebody works at.
   */
  background: boolean
  /** In the checks alone: a file with the screens to take, `{ displays, probe }`; none have a notch without it. */
  screens: string | undefined
  /** Whether the app quits, so its windows close. */
  isQuitting: () => boolean
}

/** The session outside the window, see `createSurfaces`, with what of Electron it needs. */
export function createSessionSurfaces({
  session,
  url,
  preload,
  background,
  screens,
  isQuitting,
}: SessionSurfacesPorts) {
  const window = new BrowserWindow({
    type: 'panel',
    title: 'Steady',
    show: false,
    frame: false,
    transparent: true,
    hasShadow: false,
    resizable: false,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    hiddenInMissionControl: true,
    // Else macOS moves it from over the menu bar.
    enableLargerThanScreen: true,
    // The first press on a window without the keys is a press all the same.
    acceptFirstMouse: true,
    webPreferences: {
      preload,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      backgroundThrottling: !background,
    },
  })
  window.setAlwaysOnTop(true, 'status')
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  const load = () =>
    window.loadURL(url).catch((error: unknown) => console.error('Steady panel', error))
  if (background) {
    window.setOpacity(0)
    window.setIgnoreMouseEvents(true)
    window.showInactive()
  }

  const send = (channel: string, value: unknown) => {
    if (!window.isDestroyed()) window.webContents.send(channel, value)
  }
  const panel: PanelWindow = {
    setBounds: (bounds) => window.isDestroyed() || window.setBounds(bounds),
    show(takesKeys) {
      if (background || window.isDestroyed()) return
      // A window of this type takes the keys without the app becoming active.
      if (takesKeys) window.show()
      else if (!window.isVisible()) window.showInactive()
    },
    hide() {
      // The checks find it by its page, which has to stay as it was.
      if (!background && !window.isDestroyed()) window.hide()
    },
    hasKeys: () => !background && !window.isDestroyed() && window.isFocused(),
    tell: (place) => send(panelPlaceChannel, place),
    tellSession: (read) => send(panelSessionChannel, read),
  }

  const surfaces = createSurfaces({
    session,
    panel,
    now: () => performance.now(),
    screenOf: (area) => screen.getDisplayMatching(area).bounds,
    ...(background ? checkedScreens(screens) : realScreens()),
  })
  void load()
  if (!background) window.on('blur', surfaces.lostKeys)
  if (!background) {
    powerMonitor.on('resume', surfaces.refresh)
    // A Mac that wakes may still be locked, or be of another user.
    powerMonitor.on('suspend', () => surfaces.rest('asleep', true))
    powerMonitor.on('resume', () => surfaces.rest('asleep', false))
    powerMonitor.on('lock-screen', () => surfaces.rest('locked', true))
    powerMonitor.on('unlock-screen', () => surfaces.rest('locked', false))
    powerMonitor.on('user-did-resign-active', () => surfaces.rest('switched', true))
    powerMonitor.on('user-did-become-active', () => surfaces.rest('switched', false))
  }
  window.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit' || isQuitting()) return
    console.error('Steady panel stopped', details)
    surfaces.dismiss()
    void load()
  })
  window.on('close', (event) => {
    if (isQuitting()) return
    event.preventDefault()
    surfaces.dismiss()
  })
  window.on('closed', surfaces.stop)

  return { ...surfaces, contents: () => (window.isDestroyed() ? null : window.webContents) }
}

type Screens = Pick<SurfacesPorts, 'displays' | 'onDisplays' | 'probe' | 'pointer' | 'addIcon'>

const realScreens = (): Screens => ({
  displays: () =>
    screen.getAllDisplays().map(({ id, internal, bounds }) => ({ id, internal, bounds })),
  onDisplays(changed) {
    screen.on('display-added', changed)
    screen.on('display-removed', changed)
    screen.on('display-metrics-changed', changed)
  },
  probe: probeScreens,
  pointer: () => screen.getCursorScreenPoint(),
  addIcon(press) {
    const tray = new Tray(trayIcon())
    tray.setToolTip('Steady')
    tray.on('click', (_event, bounds) => press(bounds))
    return {
      setTime: (time) => tray.isDestroyed() || tray.setTitle(time, { fontType: 'monospacedDigit' }),
      remove: () => tray.destroy(),
    }
  },
})

/** The screens a check gives in a file, and nothing in the menu bar of the developer. */
function checkedScreens(file: string | undefined): Screens {
  const given = file
    ? (JSON.parse(readFileSync(file, 'utf8')) as { displays: KnownDisplay[]; probe: unknown })
    : { displays: [], probe: [] }
  return {
    displays: () => given.displays,
    onDisplays: () => {},
    probe: async () => JSON.stringify(given.probe),
    pointer: null,
    addIcon: () => ({ setTime: () => {}, remove: () => {} }),
  }
}
