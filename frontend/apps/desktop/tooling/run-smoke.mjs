// The checks of the packaged app: all of them, only the named ones, or `--part 1/3` of them for one of
// the machines of CI. Each starts it with a clean profile and services of its own, so none needs another.
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync } from 'node:fs'
import { join } from 'node:path'

/** How long each one takes in CI, in seconds, so that the parts are done at the same time. */
const scenarios = {
  base: 46,
  motion: 61,
  'task-editing': 42,
  'task-schedule': 21,
  'task-note': 55,
  'task-removal': 47,
  projects: 25,
  labels: 22,
  filters: 20,
  completed: 17,
  subtasks: 40,
  search: 9,
  repeats: 32,
  series: 29,
  calendar: 29,
  stopwatch: 15,
  focus: 15,
  pomodoro: 18,
  'pomodoro-plan': 15,
  'session-owner': 14,
  'session-panel': 17,
  report: 20,
  settings: 9,
  auth: 44,
}
const all = Object.keys(scenarios)

/** The scenarios of the part `number` out of `count`: the longest first, each to the part with the least. */
function partOf(number, count) {
  const parts = Array.from({ length: count }, () => ({ seconds: 0, names: [] }))
  for (const name of all.toSorted((a, b) => scenarios[b] - scenarios[a])) {
    const least = parts.reduce((a, b) => (b.seconds < a.seconds ? b : a))
    least.names.push(name)
    least.seconds += scenarios[name]
  }
  return parts[number - 1].names
}

function chosenBy([first, second, ...rest]) {
  if (first !== '--part') return first ? [first, second, ...rest].filter(Boolean) : all
  const [number, count] = (second ?? '').split('/').map(Number)
  if (!(number >= 1 && number <= count)) {
    console.error('Укажите часть, например: --part 1/3.')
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
