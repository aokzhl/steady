// Leaves the device of the last run booted for a few minutes: the first minute after a boot is
// lost, so a rerun while a flow or a fix is being worked on starts at once.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

import { cache, locateToolchains, run, tryLock } from './host.mjs'

const idle = 5 * 60_000
const notes = join(cache, 'warm')
const noteOf = (name) => join(notes, name + '.json')

function shutdown({ platform, id }) {
  return platform === 'ios'
    ? run('xcrun', ['simctl', 'shutdown', id])
    : run(join(process.env.ANDROID_HOME, 'platform-tools/adb'), ['-s', id, 'emu', 'kill'])
}

/** Leaves a booted device to the next run, which has `idle` to come. */
export function leaveWarm({ platform, slot, id }) {
  const name = `${platform}-${slot}`
  const token = randomUUID()
  mkdirSync(notes, { recursive: true })
  writeFileSync(noteOf(name), JSON.stringify({ platform, id, token }))
  spawn(process.execPath, ['--no-warnings', import.meta.filename, name, token], {
    detached: true,
    stdio: 'ignore',
  }).unref()
}

/** Takes over a device that was left warm; whoever holds its lock may call this. */
export function takeWarm(name) {
  const warm = existsSync(noteOf(name))
  rmSync(noteOf(name), { force: true })
  return warm
}

/** Shuts down the warm devices, except those of `kept`: the memory is needed for something else. */
export async function coolDown(kept) {
  for (const file of existsSync(notes) ? readdirSync(notes) : []) {
    const name = file.replace(/\.json$/, '')
    if (kept && name.startsWith(kept + '-')) continue
    await coolOne(name)
  }
}

async function coolOne(name, token) {
  const release = tryLock(name)
  // A run uses the device now and decides about it itself.
  if (!release) return
  try {
    if (!existsSync(noteOf(name))) return
    const note = JSON.parse(readFileSync(noteOf(name), 'utf8'))
    // A later run has left it warm again, with its own time to wait.
    if (token && note.token !== token) return
    takeWarm(name)
    await shutdown(note).catch(() => {})
  } finally {
    release()
  }
}

// warm.mjs <name> <token> waits and cools one device; warm.mjs --now cools all of them.
if (process.argv[1] === import.meta.filename) {
  locateToolchains()
  const [name, token] = process.argv.slice(2)
  if (name === '--now') await coolDown()
  else {
    await sleep(idle)
    await coolOne(name, token)
  }
}
