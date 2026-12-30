// The Assistant of production in the release build on an iPhone simulator (#368), with the real model, for about a
// cent:
//   mise run assistant:phone outside    an account that is not in the beta has no Assistant
//   mise run assistant:phone            the consent, tasks from a text, a move with «Отменить», a note by its meaning,
//                                       the stopwatch, a chat begun on a Mac, two replies the app is away from, and
//                                       turning it off
// A Mac with the packaged Steady.app signs in to the same account and does its steps when the flow asks. The account
// is the one of assistant:production, whose tasks both delete: docs/assistant-production.md tells how to make and
// remove it.
import { once } from 'node:events'
import { existsSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { homedir } from 'node:os'
import { join } from 'node:path'

import {
  closeMacs,
  dayAfter,
  deleteTasks,
  email,
  expect,
  field,
  inPanel,
  isStand,
  openAssistant,
  openMac,
  panel,
  password,
  settled,
  slow,
  tasks,
  turnOff,
  writeNote,
} from '../../desktop/tooling/production-mac.mjs'
import { runTogether } from './smoke/batch.mjs'
import { emptyDirectory, readFlow } from './smoke/flows.mjs'
import { installDependencies, mobile, prepareToolchains, say, stopCommands } from './smoke/host.mjs'
import { startIos } from './smoke/ios.mjs'
import { nativeBuild, product, withJavaScript } from './smoke/native-build.mjs'
import { forgetServices, verifyProduction } from './smoke/production.mjs'

const started = Date.now()
const isOutside = process.argv[2] === 'outside'
const results = join(mobile, 'test-results/production')
const flow = readFlow(
  join(import.meta.dirname, 'production', (isOutside ? 'outside-beta' : 'assistant') + '.yaml'),
)

/** The release build as a user gets it, which knows only production. */
async function buildApp() {
  forgetServices()
  const native = await nativeBuild('ios', 'Release')
  const output = join(results, 'app', product.ios)
  await withJavaScript('ios', { native, output, log: join(results, 'repack.log') })
  verifyProduction(output)
  return output
}

/** Leaves the account without tasks and without the consent. */
async function begin(page) {
  await deleteTasks(page)
  await openAssistant(page)
  await expect(field(page).or(inPanel(page, 'Разрешить'))).toBeVisible(slow)
  if (await field(page).isVisible()) await turnOff(page)
  await openAssistant(page)
}

/** What the Mac does while the flow waits, by the names the flow calls it. */
function stepsOf(page) {
  const question = 'Что у меня запланировано на завтра?'
  const days = async () => (await tasks(page)).map((task) => task.scheduledOn).sort()
  return {
    async hasTasks() {
      await expect.poll(days, slow).toEqual([dayAfter(1), dayAfter(2)])
      say('mac: пришли обе задачи')
    },
    async hasMovedVisit() {
      await expect.poll(days, slow).toEqual([dayAfter(2), dayAfter(2)])
      say('mac: перенос пришёл')
    },
    async hasVisitBack() {
      await expect.poll(days, slow).toEqual([dayAfter(1), dayAfter(2)])
      say('mac: отмена пришла')
    },
    async writesNote() {
      const note = 'Полис ОСАГО заканчивается 14 марта'
      await writeNote(page, { title: 'Документы на машину', note })
      say('mac: заметка записана')
    },
    async beginsChat() {
      await openAssistant(page)
      await expect(field(page)).toBeEnabled(slow)
      await inPanel(page, 'Новый чат').click()
      await field(page).fill(question)
      await field(page).press('Enter')
      await expect(panel(page).locator('.assistant-text').last()).toBeVisible(slow)
      await settled(page)
      say('mac: чат начат, согласия Mac не спросил')
    },
    async hasReplyOfPhone() {
      // As when the person comes back to the window.
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
      await expect(panel(page)).toContainText('А на послезавтра?', slow)
      say('mac: в чате есть сообщение с телефона')
    },
    async isTurnedOff() {
      await openAssistant(page)
      await openAssistant(page)
      await expect(inPanel(page, 'Разрешить')).toBeVisible(slow)
      say('mac: Ассистент отключён и здесь')
    },
  }
}

/** Serves the steps to `production/on-mac.js`. */
async function serve(steps) {
  const server = createServer((request, response) => {
    const step = steps[request.url.slice(1)]
    Promise.resolve(step ? step() : Promise.reject(new Error('Нет шага ' + request.url))).then(
      () => response.end(),
      (error) => {
        say('mac: ' + error.message)
        response.writeHead(500).end(error.message)
      },
    )
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return server
}

/** Removes the logs of this run that have the password: Maestro writes down whatever it types. */
function forgetPassword(directory) {
  if (!existsSync(directory)) return
  for (const name of readdirSync(directory, { recursive: true })) {
    const file = join(directory, name)
    const stat = statSync(file)
    if (!stat.isFile() || stat.mtimeMs < started) continue
    if (readFileSync(file, 'latin1').includes(password)) rmSync(file)
  }
}

if (isStand) throw new Error('Телефон проверяется только с production')
const output = join(results, flow.name)
// Also when the run is cancelled, which ends this process at once.
process.on('exit', () => {
  stopCommands()
  for (const logs of [output, join(homedir(), '.maestro/tests')]) forgetPassword(logs)
})
let device
let server
let failure
try {
  await prepareToolchains(['ios'])
  await installDependencies()
  emptyDirectory(results)
  emptyDirectory(output)
  const build = await buildApp()
  device = await startIos({ build })
  const [page] = await Promise.all([isOutside ? null : openMac(), device.boot()])
  // What a run that failed has left.
  if (page) await begin(page)
  server = await serve(page ? stepsOf(page) : {})
  const given = {
    ...{ EMAIL: email, PASSWORD: password },
    MAC: `http://127.0.0.1:${server.address().port}`,
  }
  await runTogether({
    ...{ device, output, given, flows: [flow] },
    async prepare() {
      await device.reset({ theme: 'light' })
      await device.open()
    },
    onDone({ took, failure: why }) {
      failure = why
      say(`ios: ${flow.name} ${why === null ? 'прошёл' : 'УПАЛ'}${took ? `, ${took}` : ''}`)
    },
  })
} finally {
  server?.close()
  await closeMacs()
  await device?.rest()
}
say(`Снимки: ${output}`)
if (failure !== null) {
  console.error(failure)
  process.exitCode = 1
}
