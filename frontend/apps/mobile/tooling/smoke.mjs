// mise run mobile:smoke [ios|android] [light] [dark] [flow...]
//
// Runs Maestro flows from this directory in the dev build of the app, on devices without windows.
// Without a platform both run; without flows, every flow that needs no account. A flow is a name
// («guest-today») or a path to a YAML file anywhere.
//
// Flows run in the light theme unless the command names a theme; a flow tagged `themes`, such as
// one that takes screenshots, runs in both. The device stays booted for five minutes after a run
// (smoke/warm.mjs), so a rerun starts at once.
//
// Each flow starts with a clean app that is open and connected to Metro. A flow tagged `account`
// runs on iOS only and gets the HTTPS stand with a fresh account in EMAIL and PASSWORD. An SQL
// file beside it, with the same name, has to answer «t» in the database of Focus once the flow
// has passed.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'

import { startAndroid } from './smoke/android.mjs'
import { mobile, prepareToolchains, root, run, say, stopCommands, until } from './smoke/host.mjs'
import { startIos } from './smoke/ios.mjs'
import { nativeBuild } from './smoke/native-build.mjs'
import { startMetro, startStand } from './smoke/servers.mjs'
import { coolDown } from './smoke/warm.mjs'

const flowDirectory = import.meta.dirname
const results = join(mobile, 'test-results/smoke')
const start = { ios: startIos, android: startAndroid }
const themes = ['light', 'dark']

function readFlow(file) {
  const header = readFileSync(file, 'utf8').split(/^---$/m)[0]
  const tagged = (tag) => new RegExp(`^tags:[^:]*\\b${tag}\\b`, 'm').test(header)
  return {
    file,
    name: basename(file, '.yaml'),
    account: tagged('account'),
    themes: tagged('themes'),
    query: file.replace(/\.yaml$/, '.sql'),
  }
}

function parse(args) {
  const known = readdirSync(flowDirectory)
    .filter((name) => name.endsWith('.yaml'))
    .map((name) => readFlow(join(flowDirectory, name)))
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

async function runFlow({ device, flow, theme, output, metro, stand }) {
  rmSync(output, { recursive: true, force: true })
  mkdirSync(output, { recursive: true })
  const account = flow.account && (await stand.createAccount())
  await device.reset({ theme, metro: metro.port, ca: account && stand.ca })
  await device.open(metro.url)
  await until(device.connected, {
    timeout: 120_000,
    failure: 'Приложение не подключилось к Metro за 2 минуты.',
  })
  const env = account ? ['-e', `EMAIL=${account.email}`, '-e', `PASSWORD=${account.password}`] : []
  await run(
    'maestro',
    ['--device', device.id, '--no-ansi', 'test', '--test-output-dir', output, ...env, flow.file],
    { log: join(output, 'maestro.txt') },
  )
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
  const { platforms, themes: chosen, flows } = parse(process.argv.slice(2))
  const needsStand = flows.some(({ account }) => account)
  if (needsStand && platforms.includes('android')) {
    throw new Error(
      'Сценарии аккаунта работают только на iOS: Android не доверяет сертификату стенда. ' +
        'Укажите в команде ios.',
    )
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
  const builds = {}
  for (const platform of platforms) builds[platform] = await nativeBuild(platform)

  let stand
  if (needsStand) {
    stand = await startStand({ log: join(results, `stand-${platforms.join('-')}.log`) })
    stops.push(stand.stop)
  }
  const failed = []
  // One device at a time: two together starve a laptop and make the flows time out.
  for (const platform of platforms) {
    const metro = await startMetro({
      platform,
      log: join(results, platform, 'metro.log'),
      env: stand?.env,
    })
    stops.push(metro.stop)
    // One device at a time also counts the warm one of the other platform.
    await coolDown(platform)
    const device = await start[platform]({ build: builds[platform] })
    stops.push(device.stop)
    await Promise.all([device.boot(), metro.bundle()])
    // A theme at a time: switching it restarts nothing but takes the device a moment.
    for (const theme of themes) {
      for (const flow of flows) {
        const wanted = chosen.length ? chosen : flow.themes ? themes : ['light']
        if (!wanted.includes(theme)) continue
        const variant = theme === 'dark' ? `${flow.name}-dark` : flow.name
        const name = `${platform}: ${variant}`
        const output = join(results, platform, variant)
        say(`${name}…`)
        try {
          await runFlow({ device, flow, theme, output, metro, stand })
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
    stops.pop()
    await (platform === platforms.at(-1) ? device.rest() : device.stop())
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
