// The checks of the packaged app: all of them, or only the named ones. Each starts it with a clean
// profile and services of its own, so none needs another.
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'

const scenarios = [
  'base',
  'task-editing',
  'task-schedule',
  'task-note',
  'task-removal',
  'projects',
  'auth',
]
const named = process.argv.slice(2)
const unknown = named.filter((name) => !scenarios.includes(name))
if (unknown.length > 0) {
  console.error(`Нет сценария «${unknown.join('», «')}». Есть: ${scenarios.join(', ')}.`)
  process.exit(2)
}
for (const name of named.length > 0 ? named : scenarios) {
  const file = name === 'base' ? 'smoke.mjs' : name + '-smoke.mjs'
  const check = spawnSync(process.execPath, [join(import.meta.dirname, file)], { stdio: 'inherit' })
  if (check.status !== 0) {
    console.error(`Не прошёл сценарий «${name}».`)
    process.exit(check.status ?? 1)
  }
}
