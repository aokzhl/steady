// Keeps an iOS simulator booted between runs. After a boot the first real simctl command hangs for
// most of a minute, so a run on a booted device reaches Maestro that much sooner.
//
// A note in the cache names every device that is, or may still be, booted: a run writes it before it
// boots one. The device is shut down after ten minutes without a run, and before anything else heavy
// starts: this Mac has no memory for both. The note of a killed run lets the next command do it.
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

import { cache, locateToolchains, run, succeeds, tryLock, until } from './host.mjs'

const idleSeconds = 600
const notes = join(cache, 'warm')
const noteOf = (name) => join(notes, name + '.json')

function readNote(name) {
  return existsSync(noteOf(name)) ? JSON.parse(readFileSync(noteOf(name), 'utf8')) : null
}

/** Removes the note together with the process that waits to shut the device down. */
async function dropNote(name) {
  const note = readNote(name)
  if (!note) return
  rmSync(noteOf(name))
  if (note.waiting === process.pid) return
  // Its number may already belong to another process.
  const command = await run('ps', ['-o', 'command=', '-p', String(note.waiting)]).catch(() => '')
  if (command.includes(note.token)) process.kill(-note.waiting)
}

/** Shuts the device down ten minutes from now, unless a later call for the same one renews that. */
export async function shutDownLater(name, id) {
  await dropNote(name)
  const token = randomUUID()
  // The shell waits instead of Node, which would hold 40 MB meanwhile.
  const wait = `sleep ${idleSeconds}; exec "$@"`
  const command = [process.execPath, '--no-warnings', import.meta.filename, name, token]
  const waiting = spawn('sh', ['-c', wait, 'sh', ...command], { detached: true, stdio: 'ignore' })
  waiting.unref()
  mkdirSync(notes, { recursive: true })
  writeFileSync(noteOf(name), JSON.stringify({ id, token, waiting: waiting.pid }))
}

/** Shuts the device down now; whoever holds its lock may call this. */
export async function shutDown(name, id) {
  await succeeds('xcrun', ['simctl', 'shutdown', id], { timeout: 60_000 })
  await dropNote(name)
}

/** Takes the lock of a device, or returns null while a run uses it. */
export async function lockDevice(name) {
  const release = tryLock(name)
  if (release || !existsSync(noteOf(name))) return release
  // It may be shutting down right now, which takes a few seconds.
  return until(() => tryLock(name), { timeout: 20_000, failure: 'занято' }).catch(() => null)
}

/** Returns false while a run uses the device: that run decides about it. */
async function coolOne(name, token) {
  const release = tryLock(name)
  if (!release) return false
  try {
    const note = readNote(name)
    if (note && (!token || note.token === token)) await shutDown(name, note.id)
    return true
  } finally {
    release()
  }
}

/** Shuts down every device that no run uses. */
export async function coolDown() {
  if (!existsSync(notes)) return
  for (const file of readdirSync(notes)) await coolOne(file.replace(/\.json$/, ''))
}

// warm.mjs --now shuts all of them down; warm.mjs <name> <token> is the end of `shutDownLater`.
if (process.argv[1] === import.meta.filename) {
  locateToolchains()
  const [name, token] = process.argv.slice(2)
  if (name === '--now') await coolDown()
  else while (!(await coolOne(name, token))) await sleep(idleSeconds * 1000)
}
