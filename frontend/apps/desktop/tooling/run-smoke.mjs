// The checks of the packaged app: all of them, only the named ones, or `--part 1/5` of them for one of the
// machines of CI. Each starts it with a clean profile and services of its own, so none needs another.
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync } from 'node:fs'
import { join } from 'node:path'

/**
 * How long each one takes on Linux in CI, in seconds, so that the parts are done at the same time. Machines
 * with Linux come at once, and the ones with macOS took a quarter of an hour or never came; the night runs
 * all of them on a Mac.
 */
const scenarios = {
  base: 76,
  motion: 55,
  'task-editing': 41,
  'task-schedule': 30,
  'task-note': 50,
  'task-removal': 56,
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
  'session-panel': 19,
  report: 21,
  settings: 25,
  auth: 56,
  google: 45,
  assistant: 30,
  'assistant-access': 30,
  proposals: 25,
  'assistant-answers': 25,
  'time-proposals': 30,
  'task-proposals': 30,
  'catalog-proposals': 35,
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
    console.error('Укажите часть, например: --part 1/5.')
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
