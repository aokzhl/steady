// The checks of the packaged app: all of them, only the named ones, or with `--except` all but the
// named ones, so that the two machines of CI miss no new one. Each starts it with a clean
// profile and services of its own, so none needs another.
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'

const scenarios = [
  'base',
  'motion',
  'task-editing',
  'task-schedule',
  'task-note',
  'task-removal',
  'projects',
  'labels',
  'filters',
  'completed',
  'subtasks',
  'search',
  'repeats',
  'series',
  'calendar',
  'stopwatch',
  'focus',
  'pomodoro',
  'pomodoro-plan',
  'session-owner',
  'session-panel',
  'report',
  'settings',
  'auth',
]
const except = process.argv[2] === '--except'
const named = process.argv.slice(except ? 3 : 2)
const unknown = named.filter((name) => !scenarios.includes(name))
if (unknown.length > 0) {
  console.error(`Нет сценария «${unknown.join('», «')}». Есть: ${scenarios.join(', ')}.`)
  process.exit(2)
}
const chosen = except ? scenarios.filter((name) => !named.includes(name)) : named
const failed = []
for (const name of chosen.length > 0 ? chosen : scenarios) {
  const file = name === 'base' ? 'smoke.mjs' : name + '-smoke.mjs'
  const check = spawnSync(process.execPath, [join(import.meta.dirname, file)], {
    stdio: 'inherit',
  })
  if (check.status !== 0) {
    console.error(`Не прошёл сценарий «${name}».`)
    failed.push(name)
  }
}
// The others run all the same, so that one run tells everything there is to fix.
if (failed.length > 0) {
  console.error(`Не прошли: ${failed.join(', ')}.`)
  process.exit(1)
}
