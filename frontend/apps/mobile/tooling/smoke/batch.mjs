// Runs many flows in one Maestro: its start takes longer than many of them. Before each flow Maestro asks
// this process for a clean app, by the script of a small flow around it.
import { once } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { appId, run } from './host.mjs'

// The system asks for less motion, and Steady follows it as for any user: no flow waits for what moves.
const config = `platform:
  ios:
    disableAnimations: true
`

const script = `
const answer = http.post(ORIGIN + '/' + FLOW, { body: '' })
if (answer.status !== 200) throw new Error(answer.body)
`
/** `given` are the variables of the flow, by their names. */
const around = (flow, origin, given) => `appId: ${appId}
name: ${flow.name}
---
- runScript:
    file: prepare.js
    env:
      ORIGIN: ${origin}
      FLOW: ${flow.name}
- runFlow:
    file: ${flow.file}
    env: ${JSON.stringify(given)}
`

/** How Maestro tells the end of a flow: «[Failed] guest-draft (1m 3s) (Element not found: …)». */
const ending = /^\[(Passed|Failed)\] (\S+) \((.+?)\)(?: \((.*)\))?$/gm

/**
 * Runs `flows` one after another on `device`. `prepare` opens a clean app for a flow, and `onDone` tells of
 * each one as it ends: its name, how long it took and why it failed, null if it passed. Screenshots and
 * logs go to `output`. Every flow gets the variables `given`.
 */
export async function runTogether({ device, flows, output, given = {}, prepare, onDone }) {
  const left = new Map(flows.map((flow) => [flow.name, flow]))
  const directory = mkdtempSync(join(tmpdir(), 'steady-flows-'))
  const log = join(output, 'maestro.txt')
  const tell = () => {
    if (!existsSync(log)) return
    for (const [, how, name, took, why] of readFileSync(log, 'utf8').matchAll(ending))
      if (left.delete(name)) onDone({ name, took, failure: how === 'Passed' ? null : (why ?? '') })
  }
  const server = createServer((request, response) => {
    // The one before has just ended.
    tell()
    prepare(left.get(request.url.slice(1))).then(
      () => response.end(),
      (error) => response.writeHead(500).end(error.message),
    )
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const origin = `http://127.0.0.1:${server.address().port}`
  writeFileSync(join(directory, 'prepare.js'), script)
  writeFileSync(join(directory, 'config.yaml'), config)
  const files = flows.map((flow) => {
    const file = join(directory, flow.name + '.yaml')
    writeFileSync(file, around(flow, origin, given))
    return file
  })
  const began = Date.now()
  let failure = null
  try {
    await run(
      'maestro',
      [
        ...['--device', device.id, '--no-ansi', 'test', '--config', join(directory, 'config.yaml')],
        ...['--test-output-dir', output, ...files],
      ],
      { log },
    )
  } catch (error) {
    // It fails with any of the flows, which are told already.
    failure = error.message
  } finally {
    server.close()
    rmSync(directory, { recursive: true })
  }
  tell()
  // Of a single flow Maestro tells its steps instead, and its exit code how it went.
  if (flows.length === 1 && failure === null && left.delete(flows[0].name))
    onDone({
      ...{ name: flows[0].name, failure: null },
      took: `${Math.round((Date.now() - began) / 1000)}s`,
    })
  for (const name of left.keys())
    onDone({ name, took: null, failure: failure ?? 'Maestro о нём не сообщил.' })
}
