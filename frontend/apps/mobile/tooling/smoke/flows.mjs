// The Maestro flows of this directory and how one of them runs.
import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'

import { run } from './host.mjs'

const directory = resolve(import.meta.dirname, '..')

export function readFlow(file) {
  const header = readFileSync(file, 'utf8').split(/^---$/m)[0]
  const tagged = (tag) => new RegExp(`^tags:[^:]*\\b${tag}\\b`, 'm').test(header)
  return {
    file,
    name: basename(file, '.yaml'),
    account: tagged('account'),
    themes: tagged('themes'),
    query: file.replace(/\.yaml$/, '.sql'),
  }
}

export function knownFlows() {
  return readdirSync(directory)
    .filter((name) => name.endsWith('.yaml'))
    .map((name) => readFlow(join(directory, name)))
}

export function emptyDirectory(path) {
  rmSync(path, { recursive: true, force: true })
  mkdirSync(path, { recursive: true })
}

/** Runs a flow in the app that is already open; screenshots and logs go to `output`. */
export async function maestro({ device, flow, output, env = {} }) {
  const variables = Object.entries(env).flatMap(([name, value]) => ['-e', `${name}=${value}`])
  await run(
    'maestro',
    [
      ...['--device', device.id, '--no-ansi', 'test'],
      ...['--test-output-dir', output, ...variables, flow.file],
    ],
    { log: join(output, 'maestro.txt') },
  )
}
