// Processes, locks and paths shared by the parts of `mise run mobile:smoke` and the commands beside it.
import { spawn } from 'node:child_process'
import { createWriteStream, existsSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout as sleep } from 'node:timers/promises'

export const appId = 'app.steady.mobile'
export const mobile = resolve(import.meta.dirname, '../..')
export const root = resolve(mobile, '../../..')
/** Native builds and device locks, shared by every worktree of this Mac. CI also runs on Linux. */
export const cache = join(
  homedir(),
  process.platform === 'darwin' ? 'Library/Caches' : '.cache',
  'steady-mobile-smoke',
)

const started = Date.now()
export function say(message) {
  console.log(`[${String(Math.round((Date.now() - started) / 1000)).padStart(3)} с] ${message}`)
}

const running = new Set()
/** Stops the commands a cancelled run still waits for. */
export function stopCommands() {
  for (const child of running) child.kill('SIGTERM')
}

/**
 * Runs a command to its end and resolves with its stdout. `log` appends the whole output to a
 * file; a failure carries its last lines.
 */
export function run(command, args, { log, input, timeout, ...options } = {}) {
  return new Promise((done, fail) => {
    const child = spawn(command, args, {
      cwd: root,
      ...options,
      stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
    })
    running.add(child)
    const file = log && createWriteStream(log, { flags: 'a' })
    const timer = timeout && setTimeout(() => child.kill('SIGKILL'), timeout)
    let stdout = ''
    let tail = ''
    const collect = (chunk) => {
      file?.write(chunk)
      tail = (tail + chunk).slice(-4000)
    }
    child.stdout.on('data', (chunk) => {
      stdout += chunk
      collect(chunk)
    })
    child.stderr.on('data', collect)
    // A command that fails before reading its input reports the exit code, not the broken pipe.
    child.stdin?.on('error', () => {})
    child.stdin?.end(input)
    const settle = (error) => {
      running.delete(child)
      clearTimeout(timer)
      file?.end()
      if (error) fail(error)
      else done(stdout)
    }
    child.on('error', (error) =>
      settle(error.code === 'ENOENT' ? new Error(`Не найдена команда ${command}.`) : error),
    )
    child.on('close', (code, signal) => {
      if (code === 0) return settle()
      const where = log ? `\nПолный лог: ${log}` : ''
      settle(
        new Error(`${command} завершилась с ошибкой (${code ?? signal}):\n${tail.trim()}${where}`),
      )
    })
  })
}

export function succeeds(command, args, options) {
  return run(command, args, options).then(
    () => true,
    () => false,
  )
}

/**
 * Starts a background process that never outlives this one: its stdin is a pipe from here, and
 * its shell kills it once that closes, even if this process dies without a cleanup.
 */
export function background(command, args, { log, ...options }) {
  mkdirSync(dirname(log), { recursive: true })
  const tether =
    'exec 3<&0; "$@" <&3 3<&- & pid=$!; (cat <&3 >/dev/null; kill $pid) 2>/dev/null & wait $pid'
  const child = spawn('sh', ['-c', tether, 'sh', command, ...args], {
    cwd: root,
    ...options,
    // Ctrl-C reaches only this process, which then stops everything in order.
    detached: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  })
  const file = createWriteStream(log)
  child.stdout.pipe(file, { end: false })
  child.stderr.pipe(file, { end: false })
  child.stdin.on('error', () => {})
  const exited = new Promise((done) => child.on('exit', done))
  return {
    stdout: child.stdout,
    alive: () => child.exitCode === null && child.signalCode === null,
    async stop() {
      child.stdin.end()
      await exited
    },
  }
}

/** Polls until `check` returns a value; `check` may throw to give up at once. */
export async function until(check, { timeout, failure, every = 500 }) {
  const deadline = Date.now() + timeout
  for (;;) {
    const value = await check()
    if (value) return value
    if (Date.now() > deadline) throw new Error(failure)
    await sleep(every)
  }
}

/**
 * Takes a named lock of this Mac, or returns null while another process holds it. SQLite holds an
 * OS file lock, so it disappears together with its process.
 */
export function tryLock(name) {
  mkdirSync(join(cache, 'locks'), { recursive: true })
  const db = new DatabaseSync(join(cache, 'locks', name))
  try {
    db.exec('PRAGMA busy_timeout = 0; BEGIN EXCLUSIVE')
    return () => db.close()
  } catch (error) {
    db.close()
    if (error.message.includes('locked')) return null
    throw error
  }
}

/** Brings the dependencies up to the checkout, which may have moved since the last install. */
export function installDependencies() {
  const install = ['--dir', 'frontend', 'install', '--frozen-lockfile', '--prefer-offline']
  return run('pnpm', install, { env: { ...process.env, CI: '1' } })
}

/** Points the tools at Xcode and the Android SDK, whatever the shell has. */
export function locateToolchains() {
  const { env } = process
  env.DEVELOPER_DIR ??= '/Applications/Xcode.app/Contents/Developer'
  env.ANDROID_HOME ??= join(homedir(), 'Library/Android/sdk')
}

/** Checks the toolchains of the platforms and adds JDK 17 to them. */
export async function prepareToolchains(platforms) {
  const { env } = process
  locateToolchains()
  if (platforms.includes('ios') && !existsSync(env.DEVELOPER_DIR))
    throw new Error(`Для iOS нужен Xcode, а ${env.DEVELOPER_DIR} не найден.`)
  if (platforms.includes('android') && !existsSync(env.ANDROID_HOME))
    throw new Error(`Для Android нужен SDK, а ${env.ANDROID_HOME} не найден.`)
  // Linux is CI, which sets JAVA_HOME itself.
  if (process.platform === 'darwin')
    env.JAVA_HOME = (await run('/usr/libexec/java_home', ['-v', '17'])).trim()
  // CocoaPods refuses to run without a UTF-8 locale.
  env.LANG ??= 'en_US.UTF-8'
  env.MAESTRO_DISABLE_UPDATE_CHECK = 'true'
  // The Maestro driver starts slowly on a busy Mac.
  env.MAESTRO_DRIVER_STARTUP_TIMEOUT ??= '180000'
}
