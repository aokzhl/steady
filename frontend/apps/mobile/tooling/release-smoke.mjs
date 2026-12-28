// The phone runs of GitHub Actions (.github/workflows/phone.yml), one step per command:
//
//   node release-smoke.mjs fingerprint ios|android   print the Expo Fingerprint, the cache key
//   node release-smoke.mjs build ios|android         make the release app
//   node release-smoke.mjs flows ios|android [light] [dark] [flow…] [--part 1/8]
//                                                    run the named guest flows in it, or all of them;
//                                                    `--part` is for one of several machines
//
// A release build carries its JavaScript, so it needs no Metro. The native part is compiled only
// when its cached copy is missing; otherwise the current JavaScript is put into that copy.
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'

import { startAndroid } from './smoke/android.mjs'
import { runTogether } from './smoke/batch.mjs'
import { emptyDirectory, knownFlows, withSeed } from './smoke/flows.mjs'
import { mobile, prepareToolchains, run, say } from './smoke/host.mjs'
import { startIos } from './smoke/ios.mjs'
import { buildNative, fingerprint, product } from './smoke/native-build.mjs'
import { releasePorts, startSsoStub } from './smoke/sso-stub.mjs'

const [command, platform, ...rest] = process.argv.slice(2)
const at = rest.indexOf('--part')
const part = at < 0 ? undefined : rest[at + 1]
const words = at < 0 ? rest : rest.toSpliced(at, 2)
const themes = ['light', 'dark']
const names = words.filter((word) => !themes.includes(word))
/** The themes of every flow; without them a flow tagged `themes` runs in both, the rest in light. */
const chosenThemes = themes.filter((theme) => words.includes(theme))
const start = { ios: startIos, android: startAndroid }[platform]
if (!start) throw new Error('Укажите платформу: ios или android.')

const results = join(mobile, 'test-results/release', platform)
/** What CI caches: the app as it was compiled. */
const native = join(results, 'native', product[platform])
const repacked = join(results, 'repacked', product[platform])

/**
 * The app under test looks for its services on this machine: a release build knows only production. Its
 * movements are at their end at once, so that no flow waits for them.
 */
function nameServices() {
  process.env.EXPO_PUBLIC_STEADY_STILL = '1'
  const host = platform === 'android' ? '10.0.2.2' : 'localhost'
  for (const [index, name] of ['SSO', 'FOCUS', 'SYNC'].entries())
    process.env[`EXPO_PUBLIC_STEADY_${name}_ORIGIN`] = `https://${host}:${8001 + index}`
}

async function build() {
  nameServices()
  rmSync(join(results, 'repacked'), { recursive: true, force: true })
  if (!existsSync(native)) {
    emptyDirectory(join(results, 'native'))
    const log = join(results, 'build.log')
    await buildNative(platform, { output: join(results, 'native'), log, configuration: 'Release' })
    return say(`${platform}: собрана релизная сборка`)
  }
  mkdirSync(join(results, 'repacked'))
  await run(
    'mise',
    [
      ...['exec', 'npm:@expo/repack-app@0.11.0', '--', 'repack-app', '--platform', platform],
      ...['--source-app', native, '--output', repacked, '--verbose', mobile],
    ],
    { log: join(results, 'repack.log'), env: { ...process.env, CI: '1' } },
  )
  say(`${platform}: в готовую нативную сборку вложен новый JavaScript`)
}

/** What the devices of a slow CI machine need besides what mobile:smoke does with its own. */
const prepare = {
  // Without a GPU a frame takes up to half a second, and Android then reconnects the keyboard to a
  // field that is still fading in: the text Maestro has just typed gets lost.
  async android(id) {
    const adb = join(process.env.ANDROID_HOME, 'platform-tools/adb')
    for (const scale of ['window_animation', 'transition_animation', 'animator_duration'])
      await run(adb, ['-s', id, 'shell', `settings put global ${scale}_scale 0`])
  },
  // A new simulator announces «Ready for Apple Intelligence» minutes after its boot, and the banner
  // takes the tap meant for ☰. This service posts it.
  async ios(id) {
    const service = 'system/com.apple.followupd'
    await run('xcrun', ['simctl', 'spawn', id, 'launchctl', 'bootout', service])
  },
}

/** The flows of the part `number` out of `count`: the longest first, each to the part with the least. */
function partOf(flows, number, count) {
  // About what a flow takes: each one opens a clean app, and then goes step by step.
  const weight = ({ file }) => 20 + (readFileSync(file, 'utf8').match(/^ *- /gm)?.length ?? 0)
  const parts = Array.from({ length: count }, () => ({ weight: 0, flows: [] }))
  for (const flow of flows.toSorted((a, b) => weight(b) - weight(a))) {
    const least = parts.reduce((a, b) => (b.weight < a.weight ? b : a))
    least.flows.push(flow)
    least.weight += weight(flow)
  }
  return parts[number - 1].flows
}

async function flows() {
  const known = knownFlows().filter(({ account }) => !account)
  const unknown = names.find((name) => !known.some((flow) => flow.name === name))
  if (unknown)
    throw new Error(`Нет сценария «${unknown}». Есть: ${known.map(({ name }) => name).join(', ')}.`)
  const named = known.filter(({ name }) => !names.length || names.includes(name))
  const [number, count] = (part ?? '1/1').split('/').map(Number)
  if (!(number >= 1 && number <= count)) throw new Error('Укажите часть, например: --part 1/8.')
  const chosen = partOf(named, number, count)
  const device = await start({ build: existsSync(repacked) ? repacked : native })
  const failed = []
  let recording
  let stub
  try {
    if (chosen.some(({ sso }) => sso)) stub = await startSsoStub({ platform, ports: releasePorts })
    await device.boot()
    await prepare[platform](device.id)
    if (stub) await device.trust?.(stub.ca)
    if (chosen.some(({ seed }) => existsSync(seed))) await device.becomeRoot?.()
    recording = device.record?.(join(results, 'logcat.txt'))
    for (const theme of themes) {
      const wanted = chosen.filter((flow) =>
        (chosenThemes.length ? chosenThemes : flow.themes ? themes : ['light']).includes(theme),
      )
      if (!wanted.length) continue
      const suffix = theme === 'dark' ? '-dark' : ''
      const output = join(results, 'flows' + suffix)
      emptyDirectory(output)
      await runTogether({
        ...{ device, output, flows: wanted },
        async prepare(flow) {
          await withSeed(flow, (seed) => device.reset({ theme, ca: flow.sso && stub.ca, seed }))
          await device.open()
        },
        onDone({ name, took, failure }) {
          say(`${name}${suffix} ${failure === null ? 'прошёл' : 'УПАЛ'}${took ? `, ${took}` : ''}`)
          if (failure === null) return
          failed.push(name + suffix)
          console.error(failure)
        },
      })
    }
  } finally {
    await recording?.stop()
    await stub?.stop()
    await device.stop()
  }
  if (failed.length) throw new Error(`Не прошли: ${failed.join(', ')}.`)
}

const commands = {
  fingerprint: async () => console.log(await fingerprint(platform)),
  build,
  flows,
}
if (!commands[command]) throw new Error('Укажите команду: fingerprint, build или flows.')
try {
  await prepareToolchains([platform])
  await commands[command]()
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
