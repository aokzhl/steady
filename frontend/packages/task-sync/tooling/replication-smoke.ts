// MVP acceptance criteria 27–30 and what came after them on the stand of tooling/stand.sh: real sso,
// Focus, PostgreSQL and PowerSync. Two clients of this package on Node act as the Mac and the iPhone.
// Each device has its own device session (`@steady/native-session`) and its own SQLite file per
// account. The iPhone reaches the stand through tooling/device-link.mjs, so the check can take
// only the phone offline or answer it as after sso closed its session.
//
// All of it runs in one process, or `--part 1/2` of it for one of the machines of CI. A section makes
// what it checks itself, so none needs that another one ran.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { deletion } from './replication/deletion.ts'
import { openDevices, startDeviceLink } from './replication/devices.ts'
import { fields } from './replication/fields.ts'
import { guest } from './replication/guest.ts'
import { labels } from './replication/labels.ts'
import { lists } from './replication/lists.ts'
import { marks } from './replication/marks.ts'
import { notes } from './replication/notes.ts'
import { profile } from './replication/profile.ts'
import { projects } from './replication/projects.ts'
import { results } from './replication/results.ts'
import { seriesSubtasks } from './replication/series-subtasks.ts'
import { series } from './replication/series.ts'
import { subtasks } from './replication/subtasks.ts'

/**
 * The sections in the order they run, with how long each takes in CI, in seconds, so that the parts are
 * done at the same time. They share accounts A and B, so the order matters where a section counts all there
 * is: `marks` the tasks, `projects` the projects, `labels` the labels and `results` the time.
 */
const sections = [
  { name: 'marks', seconds: 19, run: marks },
  { name: 'fields', seconds: 18, run: fields },
  { name: 'notes', seconds: 11, run: notes },
  { name: 'lists', seconds: 8, run: lists },
  { name: 'deletion', seconds: 14, run: deletion },
  { name: 'projects', seconds: 12, run: projects },
  { name: 'labels', seconds: 16, run: labels },
  { name: 'subtasks', seconds: 12, run: subtasks },
  { name: 'series', seconds: 51, run: series },
  { name: 'series-subtasks', seconds: 11, run: seriesSubtasks },
  { name: 'results', seconds: 16, run: results },
  { name: 'guest', seconds: 4, run: guest },
  { name: 'profile', seconds: 9, run: profile },
]

/** The sections of the part `number` out of `count`: the longest first, each to the part with the least. */
function partOf(number: number, count: number) {
  const parts = Array.from({ length: count }, () => ({ seconds: 0, sections: new Set<unknown>() }))
  for (const section of sections.toSorted((a, b) => b.seconds - a.seconds)) {
    const least = parts.reduce((a, b) => (b.seconds < a.seconds ? b : a))
    least.sections.add(section)
    least.seconds += section.seconds
  }
  return sections.filter((section) => parts[number - 1]!.sections.has(section))
}

function chosenBy([option, part, ...rest]: string[]) {
  if (option === undefined) return sections
  const [number, count] = (part ?? '').split('/').map(Number)
  if (option !== '--part' || rest.length > 0 || !(number! >= 1 && number! <= count!)) {
    console.error('Укажите часть, например: --part 1/2.')
    process.exit(2)
  }
  return partOf(number!, count!)
}

const chosen = chosenBy(process.argv.slice(2))
const dir = await mkdtemp(join(tmpdir(), 'steady-two-devices-'))
let link: Awaited<ReturnType<typeof startDeviceLink>> | undefined
try {
  link = await startDeviceLink()
  const devices = await openDevices(link, dir)
  for (const { name, run } of chosen) {
    const started = Date.now()
    try {
      await run(devices)
    } catch (error) {
      console.error(`Не прошёл раздел «${name}».`)
      throw error
    }
    console.log(`Прошёл раздел «${name}»: ${Math.round((Date.now() - started) / 1000)} с.`)
  }
  await devices.macA.close()
  await devices.phoneA.close()
} finally {
  link?.stop()
  await rm(dir, { recursive: true, force: true })
}
