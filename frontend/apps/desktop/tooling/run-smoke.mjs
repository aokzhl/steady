// The checks of the packaged app: all of them, only the named ones, or for the machines of CI `linux --part
// 1/4`, a part of the ones that Linux does as macOS, and `mac`, the others. Each starts it with a clean
// profile and services of its own, so none needs another.
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync } from 'node:fs'
import { join } from 'node:path'

/**
 * How long each one takes on Linux in CI, in seconds, so that the parts are done at the same time; null for
 * those of macOS alone: its shortcuts in a text, its way to close a window and to quit, the motion that a
 * screen shows, and the panel of the menu bar. Machines with Linux come at once, and the ones with macOS
 * took a quarter of an hour or never came. The night runs all of them on a Mac.
 */
const scenarios = {
  base: 76,
  motion: null,
  'task-editing': null,
  'task-schedule': 30,
  'task-note': null,
  'task-removal': null,
  projects: 30,
  labels: 30,
  filters: 29,
  completed: 27,
  subtasks: 26,
  search: 15,
  repeats: 23,
  series: 22,
  calendar: 16,
  stopwatch: 25,
  focus: 34,
  pomodoro: 30,
  'pomodoro-plan': 25,
  'session-owner': 25,
  'session-panel': null,
  report: 21,
  settings: 25,
  auth: 56,
}
const all = Object.keys(scenarios)
const ofLinux = all.filter((name) => scenarios[name] !== null)

/** The scenarios of the part `number` out of `count`: the longest first, each to the part with the least. */
function partOf(number, count) {
  const parts = Array.from({ length: count }, () => ({ seconds: 0, names: [] }))
  for (const name of ofLinux.toSorted((a, b) => scenarios[b] - scenarios[a])) {
    const least = parts.reduce((a, b) => (b.seconds < a.seconds ? b : a))
    least.names.push(name)
    least.seconds += scenarios[name]
  }
  return parts[number - 1].names
}

function chosenBy([first, second, third, ...rest]) {
  if (first === 'mac') return all.filter((name) => scenarios[name] === null)
  if (first !== 'linux') return first ? [first, second, third, ...rest].filter(Boolean) : all
  if (second === undefined) return ofLinux
  const [number, count] = (third ?? '').split('/').map(Number)
  if (second !== '--part' || !(number >= 1 && number <= count)) {
    console.error('Укажите часть, например: linux --part 1/4.')
    process.exit(2)
  }
  return partOf(number, count)
}

const chosen = chosenBy(process.argv.slice(2))
const unknown = chosen.filter((name) => !all.includes(name))
if (unknown.length > 0) {
  console.error(`Нет сценария «${unknown.join('», «')}». Есть: ${all.join(', ')}.`)
  process.exit(2)
}

function passes(name) {
  const file = name === 'base' ? 'smoke.mjs' : name + '-smoke.mjs'
  const { status } = spawnSync(process.execPath, [join(import.meta.dirname, file)], {
    stdio: 'inherit',
  })
  return status === 0
}
/** Keeps what the failed try has left: the next one begins with an empty directory. */
function keepResults(name) {
  const results = join(import.meta.dirname, '../test-results/smoke', name)
  if (existsSync(results)) cpSync(results, results + '-first-try', { recursive: true })
}

const failed = []
for (const name of chosen) {
  if (passes(name)) continue
  console.error(`Не прошёл сценарий «${name}».`)
  // A machine of CI may stall for a moment. The second try tells it from a mistake, and the warning keeps it
  // in sight; on the Mac of a developer a failure is looked at at once.
  if (process.env.CI) {
    keepResults(name)
    if (passes(name)) {
      console.log(`::warning title=Нестабильный сценарий::«${name}» прошёл только со второго раза.`)
      continue
    }
  }
  failed.push(name)
}
// The others run all the same, so that one run tells everything there is to fix.
if (failed.length > 0) {
  console.error(`Не прошли: ${failed.join(', ')}.`)
  process.exit(1)
}
