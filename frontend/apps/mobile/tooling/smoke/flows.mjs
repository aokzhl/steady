// The Maestro flows of this directory and how one of them runs.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'

import { run } from './host.mjs'

const directory = resolve(import.meta.dirname, '..')
const partial = 'look-until-'

export function readFlow(file) {
  const header = readFileSync(file, 'utf8').split(/^---$/m)[0]
  const tagged = (tag) => new RegExp(`^tags:[^:]*\\b${tag}\\b`, 'm').test(header)
  return {
    file,
    name: basename(file, '.yaml'),
    account: tagged('account'),
    sso: tagged('sso'),
    themes: tagged('themes'),
    query: file.replace(/\.yaml$/, '.sql'),
    seed: file.replace(/\.yaml$/, '.seed.ts'),
  }
}

export function knownFlows() {
  return readdirSync(directory)
    .filter((name) => name.endsWith('.yaml') && !name.startsWith(partial))
    .map((name) => readFlow(join(directory, name)))
}

/**
 * A copy of a flow that ends with one of its screenshots. It lies beside the flow, whose paths to
 * other files are relative; the caller removes it.
 */
export function flowUntil(flow, screenshot) {
  const text = readFileSync(flow.file, 'utf8')
  const shots = [...text.matchAll(/^- takeScreenshot: (.+)$/gm)]
  const last = shots.find(([, name]) => name === screenshot)
  if (!last) {
    const names = shots.map(([, name]) => name).join(', ')
    throw new Error(`В ${flow.name} нет снимка «${screenshot}». Есть: ${names || 'ни одного'}.`)
  }
  const file = join(dirname(flow.file), `${partial}${screenshot}.yaml`)
  writeFileSync(file, text.slice(0, last.index) + last[0] + '\n')
  return { ...flow, file }
}

/**
 * Runs `act` with the file of a guest that has the tasks of the flow: its `.seed.ts` beside it makes them,
 * see `writeGuestFile`. Without one the app begins empty, and there is no file.
 */
export async function withSeed(flow, act) {
  if (!existsSync(flow.seed)) return act(null)
  const directory = mkdtempSync(join(tmpdir(), 'steady-seed-'))
  try {
    // The flag is for a Node before 24, which `node` of a shell may be.
    const options = ['--no-warnings', '--experimental-strip-types']
    await run(process.execPath, [...options, flow.seed, directory])
    return await act(join(directory, 'tasks.sqlite'))
  } finally {
    rmSync(directory, { recursive: true })
  }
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
