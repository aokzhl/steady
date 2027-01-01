import { spawn, spawnSync } from 'node:child_process'
import { once } from 'node:events'
import { appendFileSync, existsSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { chromium, expect } from '@playwright/test'

const desktop = resolve(import.meta.dirname, '..')
// CI names the app it has already packaged. Otherwise the checks build their own.
const given = process.env.STEADY_DESKTOP_BUNDLE
const isLinux = process.platform === 'linux'
// A machine without a screen waits for frames that nobody shows: every step took twice the time.
const withoutScreen = ['--disable-gpu-vsync', '--disable-frame-rate-limit']
const built = isLinux
  ? 'linux-unpacked'
  : `${process.arch === 'arm64' ? 'mac-arm64' : 'mac'}/Steady.app`
const bundle = given ? resolve(given) : join(desktop, 'release/check', built)
const executablePath = join(bundle, isLinux ? 'Steady' : 'Contents/MacOS/Steady')

// What the packaged app is built from: its own sources, the workspace packages and the build.
const sources = [
  join(desktop, 'src'),
  join(desktop, 'build'),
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
  const code = join(bundle, isLinux ? 'resources/app.asar' : 'Contents/Resources/app.asar')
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

// A failed check leaves a directory for each launch: the last look of the windows, their console,
// the output of the app and a Playwright trace. Whether the check failed shows only when it ends,
// so they are always written and a passed check removes them.
const scenario = basename(process.argv[1], '.mjs').replace(/-?smoke$/, '') || 'base'
const results = join(desktop, 'test-results/smoke', scenario)
rmSync(results, { recursive: true, force: true })
/** The apps that still run: a check that ends in any way takes them along. */
const running = new Set()
process.on('exit', (code) => {
  for (const app of running) app.kill('SIGKILL')
  if (code === 0) rmSync(results, { recursive: true, force: true })
  else if (existsSync(results)) console.error('Снимки и логи: ' + results)
})
// A signal alone would end the check without its `exit`.
for (const [signal, number] of Object.entries({ SIGHUP: 1, SIGINT: 2, SIGTERM: 15 }))
  process.once(signal, () => process.exit(128 + number))
// An app that quits by itself, as after «Повторить» over an unsaved note, takes the files of its trace
// with it while Playwright may still write to them. Nothing of the check depends on that write.
process.on('unhandledRejection', (error) => {
  if (error?.code !== 'ENOENT' || !error.path?.includes('playwright-artifacts-')) throw error
})
let launches = 0

/** Clicks what ends the app, which may be gone before the click is over; `quitted` tells whether it is. */
export const clickToQuit = (button) =>
  button.click().catch((error) => {
    if (!error.message.includes('has been closed')) throw error
  })

/** What a text answers to on Linux in place of a shortcut of macOS; the ones of Steady itself stay. */
const ofLinux = {
  ArrowRight: 'End',
  ArrowLeft: 'Home',
  ArrowUp: 'Control+Home',
  ArrowDown: 'Control+End',
  ...Object.fromEntries([...'abihuzxcv'].map((key) => [key, 'Control+' + key])),
}
/** Lets the scenarios press the shortcuts of macOS on Linux too. */
function pressAsOnLinux(page) {
  const own = (keys) => {
    // A word at a time.
    if (/Alt\+.*Arrow(Left|Right)$/.test(keys)) return keys.replace('Alt', 'Control')
    const parts = keys.split('+')
    const key = ofLinux[parts.at(-1)]
    if (!parts.includes('Meta') || !key) return keys
    return [...parts.slice(0, -1).filter((part) => part !== 'Meta'), key].join('+')
  }
  const { keyboard } = page
  const locators = Object.getPrototypeOf(page.locator('body'))
  for (const target of [keyboard, locators]) {
    if (target.isOwnPress) continue
    const press = target.press
    target.isOwnPress = true
    target.press = function (keys, options) {
      return press.call(this, own(keys), options)
    }
  }
}

// No secret store of the system: it would ask for a password.
const keychain = isLinux ? '--password-store=basic' : '--use-mock-keychain'
const launchServices =
  '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister'

/** See `openWith` of an opened app. */
function openAddress(scratch, address) {
  // With several apps of the checks open macOS would choose one of them by itself.
  const isAmbiguous = isLinux || running.size > 1
  const [command, args] = isAmbiguous
    ? [executablePath, [keychain, `--user-data-dir=${join(scratch, 'profile')}`]]
    : ['open', ['-g', '-a', bundle]]
  const { status, stderr } = spawnSync(command, [...args, address], {
    encoding: 'utf8',
    env: { ...process.env, STEADY_BACKGROUND: '1' },
    timeout: 20_000,
  })
  if (status !== 0) throw new Error('Steady was not opened with the address: ' + stderr)
}

/**
 * Makes macOS forget the app of the checks: otherwise the browser of the developer could open it in the place of
 * their own Steady.
 */
export function forgetBundle() {
  if (!isLinux && !given) spawnSync(launchServices, ['-u', bundle])
}

/**
 * The app asks for less motion, so that a check never waits for what moves or meets it halfway; `moves`
 * leaves it all, for the check of the motion itself. `production` is only for the check that is meant for it: the
 * app goes to the addresses it was packaged with. `address` is the one that starts the app, as from a browser.
 */
export async function openPackagedApp(
  scratch,
  env,
  { moves = false, production = false, address = null } = {},
) {
  // Without the addresses of a stand the packaged app goes to production.
  if (!production)
    for (const name of ['STEADY_SSO_ORIGIN', 'STEADY_FOCUS_ORIGIN', 'STEADY_SYNC_ORIGIN'])
      if (!env?.[name]) throw new Error('A check must name ' + name)
  freshBundle()
  launches += 1
  const output = join(results, 'launch-' + launches)
  mkdirSync(output, { recursive: true })
  const record = (file, text) => appendFileSync(join(output, file), text)
  const electronApp = spawn(
    executablePath,
    [
      keychain,
      '--remote-debugging-port=0',
      ...(isLinux ? withoutScreen : []),
      `--user-data-dir=${join(scratch, 'profile')}`,
      ...(address === null ? [] : [address]),
    ],
    // The checked app stays behind the apps the developer works in.
    // Only the checks that name an address have the Assistant, and only the one of production has that one.
    {
      cwd: scratch,
      env: {
        ...(production ? {} : { STEADY_ASSISTANT_ORIGIN: '' }),
        ...env,
        STEADY_BACKGROUND: '1',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  )
  running.add(electronApp)
  electronApp.once('exit', () => running.delete(electronApp))
  electronApp.stdout.on('data', (chunk) => {
    process.stdout.write(chunk)
    record('app.log', chunk)
  })
  let browser
  // A trace keeps what was typed. A check that signs in, which takes HTTPS and so the certificate of
  // its services, types a password and leaves no trace.
  const traced = !env.STEADY_API_CA_FILE && !production
  /** What the app wrote to its log, such as the links it would open outside. */
  const log = []
  async function recordWindows() {
    if (!browser?.isConnected()) return
    const [context] = browser.contexts()
    const missed = (error) => record('console.log', `[steady checks] ${error}\n`)
    for (const [index, page] of context.pages().entries())
      await page
        .screenshot({ path: join(output, `window-${index + 1}.png`), timeout: 5000 })
        .catch(missed)
    if (traced) await context.tracing.stop({ path: join(output, 'trace.zip') }).catch(missed)
  }
  async function close() {
    try {
      await recordWindows()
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
          record('app.log', line + '\n')
          console.error(line)
        }
      })
      electronApp.once('close', () => clearTimeout(timer))
    })
    browser = await chromium.connectOverCDP(endpoint)
    const [context] = browser.contexts()
    context.on('console', (message) => {
      record('console.log', `[${message.type()}] ${message.text()}\n`)
      if (message.type() === 'error') console.error(message.text())
    })
    context.on('weberror', (webError) => {
      const error = webError.error()
      record('console.log', `[uncaught] ${error.stack ?? error}\n`)
      console.error(error)
    })
    if (traced) await context.tracing.start({ snapshots: true })
    /** The window and the panel of the session are pages of one app, in whatever order they came. */
    const pageAt = async (name) => {
      const url = new RegExp(`/app\\.asar/out/renderer/${name}\\.html$`)
      const found = () => context.pages().find((page) => url.test(page.url()))
      await expect.poll(() => found() !== undefined, { timeout: 15_000 }).toBe(true)
      return found()
    }
    const window = await pageAt('index')
    const panel = await pageAt('panel')
    if (isLinux) pressAsOnLinux(window)
    if (!moves)
      for (const page of [window, panel]) await page.emulateMedia({ reducedMotion: 'reduce' })
    /**
     * Asks the app to quit as ⌘Q does, without waiting: the app may ask about unsaved input. Once
     * for each run: the next signal ends the process at once.
     */
    const quit = () => electronApp.kill()
    /** Closes the window as ⌘W or its red button do. */
    const closeWindow = () => electronApp.kill('SIGUSR2')
    /** Ends the app at once, as a crash does: it saves nothing more. */
    const crash = () => electronApp.kill('SIGKILL')
    /**
     * Opens the app with an address as the page of a browser does: macOS hands it to the app that runs, without
     * bringing anything to the front. Linux starts a second copy with it, which hands it over.
     */
    const openWith = (address) => openAddress(scratch, address)
    /** Settles once the app has quit. */
    const quitted = new Promise((resolveQuit) => electronApp.once('close', resolveQuit))
    return { window, panel, close, closeWindow, quit, crash, quitted, log, openWith }
  } catch (error) {
    await close()
    throw error
  }
}
