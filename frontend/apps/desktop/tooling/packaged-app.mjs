import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { chromium, expect } from '@playwright/test'

const defaultBundle = `release/${process.arch === 'arm64' ? 'mac-arm64' : 'mac'}/Steady.app`
const executablePath = resolve(
  process.env.STEADY_DESKTOP_BUNDLE ?? defaultBundle,
  'Contents/MacOS/Steady',
)

export async function openPackagedApp(scratch, env) {
  const electronApp = spawn(
    executablePath,
    [
      '--use-mock-keychain',
      '--remote-debugging-port=0',
      `--user-data-dir=${join(scratch, 'profile')}`,
    ],
    // The checked app stays behind the apps the developer works in.
    { cwd: scratch, env: { ...env, STEADY_BACKGROUND: '1' }, stdio: ['ignore', 'inherit', 'pipe'] },
  )
  let browser
  async function close() {
    try {
      await browser?.close()
    } finally {
      if (electronApp.exitCode === null && electronApp.signalCode === null && electronApp.kill())
        await once(electronApp, 'close')
    }
  }
  try {
    const lines = createInterface({ input: electronApp.stderr })
    const endpoint = await new Promise((resolveEndpoint, rejectEndpoint) => {
      const timer = setTimeout(() => rejectEndpoint(new Error('Steady did not start')), 15_000)
      electronApp.once('error', rejectEndpoint)
      electronApp.once('exit', (code) =>
        rejectEndpoint(new Error(`Steady exited with code ${code}`)),
      )
      lines.on('line', (line) => {
        const match = /^DevTools listening on (ws:\/\/\S+)$/.exec(line)
        if (match) {
          clearTimeout(timer)
          resolveEndpoint(match[1])
        } else {
          console.error(line)
        }
      })
      electronApp.once('close', () => clearTimeout(timer))
    })
    browser = await chromium.connectOverCDP(endpoint)
    const [context] = browser.contexts()
    const window = context.pages()[0] ?? (await context.waitForEvent('page'))
    await expect(window).toHaveURL(/\/app\.asar\/out\/renderer\/index\.html$/)
    window.on('console', (message) => {
      if (message.type() === 'error') console.error(message.text())
    })
    window.on('pageerror', (error) => console.error(error))
    return { window, close }
  } catch (error) {
    await close()
    throw error
  }
}
