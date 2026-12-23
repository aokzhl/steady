// The Maestro flows of this directory and how one of them runs.
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'

import { run, until } from './host.mjs'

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
    shortPomodoro: tagged('short-pomodoro'),
    query: file.replace(/\.yaml$/, '.sql'),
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
 * Makes the work intervals of the guest a minute long, the shortest there is, in the file the app has just
 * created. The app hears of it only as it starts anew, which the flow does itself.
 */
export function shortenPomodoro(device) {
  let problem
  const settings = `INSERT OR REPLACE INTO ps_data_local__pomodoro_settings (id, data)
    VALUES ('settings', '{"work":1}');`
  const written = () =>
    device.guestSql(settings).then(
      () => true,
      (error) => void (problem = error),
    )
  return until(written, {
    timeout: 60_000,
    failure: 'Файл гостя не принял параметры помодоро.',
  }).catch((error) => {
    throw new Error([error.message, problem?.message].join('\n'))
  })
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
