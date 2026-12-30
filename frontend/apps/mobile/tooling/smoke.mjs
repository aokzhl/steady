// mise run mobile:smoke [ios|android] [light] [dark] [flow...]
//
// Runs Maestro flows from this directory on devices without windows. The guest flows of iPhone take the
// release build: it opens and answers faster than the dev one, and no menu of the developer comes over it.
// Android, the flows of an account and `look` take the dev build with Metro.
// Without a platform both run; without flows, every flow that needs no account. A flow is a name
// («guest-today») or a path to a YAML file anywhere.
//
// Flows run in the light theme unless the command names a theme; a flow tagged `themes`, such as
// one that takes screenshots, runs in both.
//
// Each flow starts with a clean app that is open. A flow tagged `account`
// runs on iOS only and gets the HTTPS stand with a fresh account in EMAIL and PASSWORD. An SQL
// file beside it, with the same name, has to answer «t» in the database of Focus once the flow
// has passed.
//
// A flow tagged `sso` runs on both platforms with a stub of sso instead (smoke/sso-stub.mjs), and one tagged
// `assistant` with the scripted Assistant and two accounts besides.
//
// mise run mobile:look ios|android [light|dark] <flow> [screenshot]
//
// Brings the app to a screen with a flow, or with the part of it up to a screenshot, and leaves it
// open there for work on its layout (smoke/look.mjs).
//
// The iOS simulator stays booted for ten minutes after a run, so the next one starts sooner
// (smoke/warm.mjs).
import { existsSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { startAndroid } from './smoke/android.mjs'
import { runTogether } from './smoke/batch.mjs'
import {
  emptyDirectory,
  flowUntil,
  knownFlows,
  maestro,
  readFlow,
  withSeed,
} from './smoke/flows.mjs'
import {
  cache,
  mobile,
  prepareToolchains,
  root,
  run,
  say,
  stopCommands,
  until,
} from './smoke/host.mjs'
import { startIos } from './smoke/ios.mjs'
import { stayOpen } from './smoke/look.mjs'
import { nameServices, nativeBuild, product, withJavaScript } from './smoke/native-build.mjs'
import { startMetro, startStand } from './smoke/servers.mjs'
import { releasePorts, startSsoStub } from './smoke/sso-stub.mjs'

const looking = process.argv[2] === 'look'
// Metro watches the code while a screen is open, and every new picture in this repository would make
// the app show «Refreshing…».
const results = looking ? join(cache, 'look') : join(mobile, 'test-results/smoke')
const start = { ios: startIos, android: startAndroid }
const themes = ['light', 'dark']

function parse(args) {
  const known = knownFlows()
  const platforms = Object.keys(start).filter((platform) => args.includes(platform))
  const flows = args
    .filter((arg) => !themes.includes(arg) && !(arg in start))
    .map((arg) => {
      const flow = known.find(({ name }) => name === arg)
      if (flow) return flow
      if (arg.endsWith('.yaml') && existsSync(resolve(arg))) return readFlow(resolve(arg))
      const names = known.map(({ name, account }) => name + (account ? ' (аккаунт)' : ''))
      throw new Error(`Нет сценария «${arg}». Есть: ${names.join(', ')}.`)
    })
  return {
    platforms: platforms.length ? platforms : Object.keys(start),
    themes: themes.filter((theme) => args.includes(theme)),
    flows: flows.length ? flows : known.filter(({ account }) => !account),
  }
}

/** Opens a clean app for a flow, which has only the tasks of its `.seed.ts`. */
async function openClean({ device, flow, theme, metro, account, stand, stub }) {
  const ca = account ? stand.ca : flow.sso && stub.ca
  if (flow.sso) stub.begin()
  await withSeed(flow, (seed) => device.reset({ theme, metro: metro?.port, ca, seed }))
  await device.open(metro?.url)
  if (!metro) return
  await until(device.connected, {
    timeout: 120_000,
    failure: 'Приложение не подключилось к Metro за 2 минуты.',
  })
}

/** Runs one flow by itself, as those of an account, each with its own. */
async function runFlow({ flow, output, ...run }) {
  const { device, stand } = run
  emptyDirectory(output)
  const account = flow.account && (await stand.createAccount())
  await openClean({ ...run, flow, account })
  const env = account
    ? { EMAIL: account.email, PASSWORD: account.password, MAIL: stand.mail }
    : run.stub?.given
  await maestro({ device, flow, output, env })
  if (account && existsSync(flow.query)) await stand.expectInFocus(flow.query, account.id)
}

const stops = []
let stopping
/** Stops what the run started, the last first; a second call waits for the first. */
function stopAll() {
  stopping ??= (async () => {
    stopCommands()
    for (const stop of stops.reverse()) {
      await stop().catch((error) => console.error(error.message))
    }
  })()
  return stopping
}
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => void stopAll().then(() => process.exit(130)))
}

async function main() {
  const args = process.argv.slice(looking ? 3 : 2)
  const words = args.filter((arg) => !themes.includes(arg) && !(arg in start))
  const screenshot = looking ? words[1] : undefined
  const { platforms, themes: chosen, flows } = parse(args.filter((arg) => arg !== screenshot))
  if (looking && (platforms.length > 1 || !words.length))
    throw new Error('Укажите одну платформу и один сценарий: ios guest-projects [снимок].')
  if (screenshot) {
    flows[0] = flowUntil(flows[0], screenshot)
    stops.push(async () => rmSync(flows[0].file, { force: true }))
  }
  const needsStand = flows.some(({ account }) => account)
  if (needsStand && platforms.includes('android')) {
    throw new Error(
      'Сценарии аккаунта работают только на iOS: порты стенда не проброшены на эмулятор. ' +
        'Укажите в команде ios.',
    )
  }
  const needsStub = flows.some(({ sso }) => sso)
  if (needsStand && needsStub) {
    throw new Error('Сценарии с тегами account и sso запускайте отдельно: сервер у них разный.')
  }
  await prepareToolchains(platforms)
  // The checkout may have moved since the last install.
  const install = ['--dir', 'frontend', 'install', '--frozen-lockfile', '--prefer-offline']
  await run('pnpm', install, { env: { ...process.env, CI: '1' } })
  if (needsStand) {
    for (const service of ['sso', 'focus']) {
      await run('uv', ['sync', '--locked', '--project', `backend/services/${service}`])
    }
  }
  const isReleased = (platform) => platform === 'ios' && !looking && !needsStand
  const builds = {}
  for (const platform of platforms)
    builds[platform] = await nativeBuild(platform, isReleased(platform) ? 'Release' : 'Debug')

  let stand
  let stub
  const failed = []
  // One device at a time: two together starve a laptop and make the flows time out.
  for (const platform of platforms) {
    const released = isReleased(platform)
    const native = builds[platform]
    const packed = join(results, platform, 'app', product[platform])
    const device = await start[platform]({ build: released ? packed : native })
    // The next platform needs the memory of this one.
    const last = platform === platforms.at(-1)
    stops.push(() => (last && device.rest ? device.rest() : device.stop()))
    // It boots while the stand and Metro start.
    const booted = device.boot()
    booted.catch(() => {})
    if (needsStand) {
      stand = await startStand({ log: join(results, `stand-${platform}.log`) })
      // The last to stop.
      stops.unshift(stand.stop)
    }
    if (needsStub) {
      stub = await startSsoStub({ platform, ...(released && { ports: releasePorts }) })
      stops.unshift(stub.stop)
    }
    let metro
    if (released) {
      nameServices(platform)
      const log = join(results, platform, 'repack.log')
      await Promise.all([withJavaScript(platform, { native, output: packed, log }), booted])
    } else
      metro = await startMetro({
        platform,
        log: join(results, platform, 'metro.log'),
        env: (stand ?? stub)?.env,
        watch: looking,
      })
    if (metro) stops.push(metro.stop)
    const [bundle] = await Promise.all([metro?.bundle(), booted])
    if (looking) {
      const [flow] = flows
      const theme = chosen[0] ?? 'light'
      const output = join(results, platform, flow.name)
      // A flow that fails leaves its screen open too: that may be the screen to work on.
      await runFlow({ device, flow, theme, output, metro, stand, stub }).catch(
        (error) => stopping || console.error(error.message),
      )
      if (!stopping) await stayOpen({ device, bundle, output, theme })
      return
    }
    // A theme at a time: switching it restarts nothing but takes the device a moment.
    for (const theme of themes) {
      const suffix = theme === 'dark' ? '-dark' : ''
      const wanted = flows.filter((flow) =>
        (chosen.length ? chosen : flow.themes ? themes : ['light']).includes(theme),
      )
      const together = wanted.filter(({ account }) => !account)
      if (together.length) {
        const output = join(results, platform, 'guest' + suffix)
        emptyDirectory(output)
        const before = failed.length
        await runTogether({
          ...{ device, output, flows: together, given: stub?.given },
          prepare(flow) {
            say(`${platform}: ${flow.name}${suffix}…`)
            return openClean({ device, flow, theme, metro, stand, stub })
          },
          onDone({ name, took, failure }) {
            if (stopping) return
            const variant = `${platform}: ${name}${suffix}`
            say(`${variant} ${failure === null ? 'прошёл' : 'УПАЛ'}${took ? `, ${took}` : ''}`)
            if (failure === null) return
            failed.push(variant)
            console.error(failure)
          },
        })
        if (stopping) return
        if (failed.length > before) console.error(`Снимки и логи: ${output}`)
      }
      for (const flow of wanted.filter(({ account }) => account)) {
        const variant = theme === 'dark' ? `${flow.name}-dark` : flow.name
        const name = `${platform}: ${variant}`
        const output = join(results, platform, variant)
        say(`${name}…`)
        try {
          await runFlow({ device, flow, theme, output, metro, stand, stub })
          say(`${name} прошёл`)
        } catch (error) {
          if (stopping) return
          failed.push(name)
          say(`${name} УПАЛ`)
          console.error(error.message)
          console.error(`Снимки и логи: ${output}`)
        }
      }
    }
    if (metro) await stops.pop()()
    await stops.pop()()
  }
  if (failed.length) {
    throw new Error(`Не прошли: ${failed.join(', ')}. Логи Metro и стенда тоже в ${results}`)
  }
  say('все сценарии прошли')
}

process.chdir(process.env.MISE_ORIGINAL_CWD ?? root)
try {
  await main()
} catch (error) {
  if (!stopping) console.error(error.message)
  process.exitCode = 1
} finally {
  await stopAll()
}
