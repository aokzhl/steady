import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { chromium, expect } from '@playwright/test'

const desktop = resolve(import.meta.dirname, '..')
// CI names the app it has already packaged. Otherwise the checks build their own.
const given = process.env.STEADY_DESKTOP_BUNDLE
const bundle = given
  ? resolve(given)
  : join(desktop, `release/check/${process.arch === 'arm64' ? 'mac-arm64' : 'mac'}/Steady.app`)
const executablePath = join(bundle, 'Contents/MacOS/Steady')

// What the packaged app is built from: its own sources, the workspace packages and the build.
const sources = [
  join(desktop, 'src'),
  join(desktop, '../../packages'),
  join(desktop, 'package.json'),
  join(desktop, 'electron-builder.yml'),
  join(desktop, 'electron.vite.config.ts'),
  join(desktop, 'tooling/package.mjs'),
  join(desktop, '../../pnpm-lock.yaml'),
]

function lastChange(path) {
  const stat = statSync(path)
  if (!stat.isDirectory()) return stat.mtimeMs
  let last = 0
  for (const entry of readdirSync(path)) {
    if (entry === 'node_modules' || entry.startsWith('.')) continue
    last = Math.max(last, lastChange(join(path, entry)))
  }
  return last
}

// A bundle packaged before the last change checks old code, such as a window that comes to
// the front, so a stale one is packaged again before it launches.
function freshBundle() {
  const code = join(bundle, 'Contents/Resources/app.asar')
  const isFresh = () => {
    if (!existsSync(code)) return false
    const packagedAt = statSync(code).mtimeMs
    return sources.every((path) => lastChange(path) <= packagedAt)
  }
  if (isFresh()) return
  if (given) throw new Error('Steady.app is older than its sources: ' + bundle)
  console.log('Packaging Steady.app for the checks…')
  const build = spawnSync('pnpm', ['run', 'package', '--check'], { cwd: desktop, encoding: 'utf8' })
  if (build.status !== 0 || !isFresh())
    throw new Error('Steady.app was not packaged:\n' + build.stdout + build.stderr)
}

export async function openPackagedApp(scratch, env) {
  freshBundle()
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
  /** What the app wrote to its log, such as the links it would open outside. */
  const log = []
  async function close() {
    try {
      await browser?.close()
    } finally {
      if (electronApp.exitCode === null && electronApp.signalCode === null && electronApp.kill()) {
        // An app with unsaved input asks before it quits, as when a check failed over a form.
        const timer = setTimeout(() => electronApp.kill('SIGKILL'), 5000)
        await once(electronApp, 'close')
        clearTimeout(timer)
      }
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
          log.push(line)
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
    /**
     * Asks the app to quit as ⌘Q does, without waiting: the app may ask about unsaved input. Once
     * for each run: the next signal ends the process at once.
     */
    const quit = () => electronApp.kill()
    /** Settles once the app has quit. */
    const quitted = new Promise((resolveQuit) => electronApp.once('close', resolveQuit))
    return { window, close, quit, quitted, log }
  } catch (error) {
    await close()
    throw error
  }
}
