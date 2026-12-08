import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { createInterface } from 'node:readline'

import { chromium, expect } from '@playwright/test'

async function localReadinessFixture(ready) {
  const server = createServer((request, response) => {
    if (request.method !== 'GET' || request.url !== '/health/ready') {
      response.writeHead(404).end()
      return
    }

    response.writeHead(ready ? 200 : 503, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify({ status: ready ? 'ready' : 'unavailable' }))
  })

  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen)
    server.listen(0, '127.0.0.1', resolveListen)
  })

  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    close: () => server.close(),
  }
}

const useFixtures = process.argv.includes('--fixture')
const defaultBundle = `release/${process.arch === 'arm64' ? 'mac-arm64' : 'mac'}/Steady.app`
const executablePath = resolve(
  process.env.STEADY_DESKTOP_BUNDLE ?? defaultBundle,
  'Contents/MacOS/Steady',
)
const scratch = await mkdtemp(join(tmpdir(), 'steady-desktop-smoke-'))
const fixtures = []
let electronApp
let browser

try {
  const env = { ...process.env }
  if (useFixtures) {
    const sso = await localReadinessFixture(true)
    fixtures.push(sso)
    const focus = await localReadinessFixture(false)
    fixtures.push(focus)
    env.STEADY_SSO_ORIGIN = sso.origin
    env.STEADY_FOCUS_ORIGIN = focus.origin
  }

  electronApp = spawn(
    executablePath,
    ['--remote-debugging-port=0', `--user-data-dir=${join(scratch, 'profile')}`],
    { cwd: scratch, env, stdio: ['ignore', 'inherit', 'pipe'] },
  )
  const lines = createInterface({ input: electronApp.stderr })
  const endpoint = await new Promise((resolveEndpoint, rejectEndpoint) => {
    const timer = setTimeout(() => rejectEndpoint(new Error('Steady did not start')), 15_000)
    electronApp.once('error', rejectEndpoint)
    electronApp.once('exit', (code) => rejectEndpoint(new Error(`Steady exited with code ${code}`)))
    lines.on('line', (line) => {
      const match = /^DevTools listening on (ws:\/\/\S+)$/.exec(line)
      if (match) {
        clearTimeout(timer)
        resolveEndpoint(match[1])
      } else {
        console.error(line)
      }
    })
    electronApp.once('close', () => clearTimeout(timer))
  })
  browser = await chromium.connectOverCDP(endpoint)
  const [context] = browser.contexts()
  const window = context.pages()[0] ?? (await context.waitForEvent('page'))
  await expect(window).toHaveURL(/\/app\.asar\/out\/renderer\/index\.html$/)
  window.on('console', (message) => {
    if (message.type() === 'error') console.error(message.text())
  })
  window.on('pageerror', (error) => console.error(error))
  await expect(window.getByRole('status', { name: 'Состояние sso' })).toHaveText('Доступен')
  await expect(window.getByRole('status', { name: 'Состояние Focus' })).toHaveText(
    useFixtures ? 'Недоступен' : 'Доступен',
  )
  expect(await window.evaluate(() => typeof window.require)).toBe('undefined')
  console.log(
    `Packaged Steady.app verified with ${useFixtures ? 'local HTTP fixtures' : 'the Compose APIs'}.`,
  )
} finally {
  await browser?.close()
  if (electronApp?.kill()) await once(electronApp, 'exit')
  for (const fixture of fixtures) fixture.close()
  await rm(scratch, { recursive: true, force: true })
}
