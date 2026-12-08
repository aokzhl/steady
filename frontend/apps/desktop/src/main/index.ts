import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { app, BrowserWindow, dialog, ipcMain } from 'electron'

import { readinessChannel } from '../ipc'
import { readServiceReadiness } from './service-readiness'

const origins = {
  sso: process.env.STEADY_SSO_ORIGIN ?? 'http://127.0.0.1:8001',
  focus: process.env.STEADY_FOCUS_ORIGIN ?? 'http://127.0.0.1:8002',
}

const devUrl = app.isPackaged ? undefined : process.env.ELECTRON_RENDERER_URL
const rendererUrl = devUrl
  ? new URL(devUrl).href
  : pathToFileURL(join(__dirname, '../renderer/index.html')).href
const rendererOrigin = devUrl ? new URL(devUrl).origin : 'file://'

let mainWindow: BrowserWindow | null = null

async function openWindow() {
  const window = new BrowserWindow({
    title: 'Steady',
    width: 720,
    height: 480,
    backgroundColor: '#191a1e',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  })

  mainWindow = window
  window.on('closed', () => {
    mainWindow = null
  })
  window.webContents.on('will-navigate', (event) => event.preventDefault())
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  window.webContents.on('render-process-gone', (_event, details) => {
    if (details.reason === 'clean-exit') return
    console.error('Steady renderer stopped', details)
    dialog.showErrorBox('Steady', 'Окно приложения закрылось. Запустите Steady снова.')
    app.exit(1)
  })

  await window.loadURL(rendererUrl)
}

function startWindow() {
  void openWindow().catch((error: unknown) => {
    console.error(error)
    app.exit(1)
  })
}

void app.whenReady().then(() => {
  ipcMain.handle(readinessChannel, (event, service: unknown) => {
    const frame = event.senderFrame
    if (
      !frame ||
      event.sender !== mainWindow?.webContents ||
      frame !== mainWindow.webContents.mainFrame ||
      frame.origin !== rendererOrigin ||
      frame.url !== rendererUrl
    ) {
      throw new Error('Unrecognized readiness request sender')
    }
    if (service !== 'sso' && service !== 'focus') {
      throw new Error('Unrecognized service')
    }
    return readServiceReadiness(service, origins)
  })

  startWindow()
  app.on('activate', () => {
    if (!mainWindow) startWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('child-process-gone', (_event, details) => {
  if (details.reason !== 'clean-exit') console.error('Steady child process stopped', details)
})
