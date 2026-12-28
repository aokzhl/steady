// Runs many flows in one Maestro: its start takes longer than many of them. Before each flow Maestro asks
// this process for a clean app, by the script of a small flow around it.
import { once } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { appId, run } from './host.mjs'

// The movements of the system; the ones of the app are off by `EXPO_PUBLIC_STEADY_STILL`.
const config = `platform:
  ios:
    disableAnimations: true
`

const script = `
const answer = http.post(ORIGIN + '/' + FLOW, { body: '' })
if (answer.status !== 200) throw new Error(answer.body)
`
const around = (flow, origin) => `appId: ${appId}
name: ${flow.name}
---
- runScript:
    file: prepare.js
    env:
      ORIGIN: ${origin}
      FLOW: ${flow.name}
- runFlow: ${flow.file}
`

/** What each flow of a JUnit report has come to: its name, its seconds and why it failed. */
function resultsOf(report) {
  return [...report.matchAll(/<testcase ([^>]*?)(\/>|>([\s\S]*?)<\/testcase>)/g)].map((found) => {
    const value = (name) => new RegExp(`\\b${name}="([^"]*)"`).exec(found[1])?.[1]
    const failure = /<failure[^>]*>([\s\S]*?)<\/failure>/.exec(found[3] ?? '')?.[1] ?? null
    return { name: value('name'), seconds: Math.round(Number(value('time'))), failure }
  })
}

/**
 * Runs `flows` one after another on `device` and tells how each of them went. `prepare` opens a clean app
 * for a flow. Screenshots and logs go to `output`.
 */
export async function runTogether({ device, flows, output, prepare }) {
  const byName = new Map(flows.map((flow) => [flow.name, flow]))
  const directory = mkdtempSync(join(tmpdir(), 'steady-flows-'))
  const server = createServer((request, response) => {
    const flow = byName.get(request.url.slice(1))
    prepare(flow).then(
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
    writeFileSync(file, around(flow, origin))
    return file
  })
  const report = join(output, 'report.xml')
  try {
    await run(
      'maestro',
      [
        ...['--device', device.id, '--no-ansi', 'test', '--format', 'junit', '--output', report],
        ...['--config', join(directory, 'config.yaml'), '--test-output-dir', output, ...files],
      ],
      { log: join(output, 'maestro.txt') },
    )
  } catch (error) {
    // A flow that failed fails the command too, and the report tells which.
    if (!existsSync(report)) throw error
  } finally {
    server.close()
    rmSync(directory, { recursive: true })
  }
  return resultsOf(readFileSync(report, 'utf8'))
}
