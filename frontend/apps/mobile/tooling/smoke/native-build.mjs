// Builds the native app for one platform. The dev build is reused while its Expo Fingerprint stays
// the same; CI keeps its release build by the same fingerprint (release-smoke.mjs).
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  utimesSync,
} from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

import { cache, mobile, run, say, tryLock, until } from './host.mjs'

const builds = join(cache, 'builds')
const keptBuilds = 4
export const product = { ios: 'Steady.app', android: 'app-debug.apk' }
const arm = process.arch === 'arm64'

export async function fingerprint(platform) {
  // Loaded late: the command installs the dependencies first.
  const load = createRequire(join(mobile, 'package.json'))
  const { createFingerprintAsync, SourceSkips } = load('expo/fingerprint')
  // The flags of Reanimated in `package.json` are compiled in, and Expo does not know them.
  const { reanimated = {} } = load('./package.json')
  const { hash } = await createFingerprintAsync(mobile, {
    platforms: [platform],
    extraSources: [
      {
        type: 'contents',
        id: 'reanimated',
        contents: JSON.stringify(reanimated),
        reasons: ['reanimated'],
      },
    ],
    // Neither package scripts nor what an earlier prebuild left behind change the build.
    sourceSkips: SourceSkips.PackageJsonScriptsAll,
    ignorePaths: ['ios/**', 'android/**'],
    silent: true,
  })
  return hash
}

async function prebuild(platform, log) {
  await run(
    join(mobile, 'node_modules/.bin/expo'),
    ['prebuild', '--platform', platform, '--clean', '--no-install'],
    { cwd: mobile, log, env: { ...process.env, CI: '1', EXPO_NO_GIT_STATUS: '1' } },
  )
}

async function buildIos(output, log, configuration) {
  await prebuild('ios', log)
  const cwd = join(mobile, 'ios')
  const derived = join(output, 'derived')
  await run('pod', ['install'], { cwd, log })
  await run(
    'xcodebuild',
    // Xcode takes options in pairs.
    [
      ...['-workspace', 'Steady.xcworkspace'],
      ...['-scheme', 'Steady'],
      ...['-configuration', configuration],
      ...['-sdk', 'iphonesimulator'],
      ...['-destination', 'generic/platform=iOS Simulator'],
      ...['-derivedDataPath', derived],
      `ARCHS=${arm ? 'arm64' : 'x86_64'}`,
      'COMPILER_INDEX_STORE_ENABLE=NO',
      'build',
    ],
    { cwd, log },
  )
  renameSync(
    join(derived, `Build/Products/${configuration}-iphonesimulator`, product.ios),
    join(output, product.ios),
  )
  rmSync(derived, { recursive: true })
}

async function buildAndroid(output, log, configuration) {
  await prebuild('android', log)
  const cwd = join(mobile, 'android')
  const abi = arm ? 'arm64-v8a' : 'x86_64'
  // A Gradle daemon would hold gigabytes of memory for hours after a rare build.
  const gradle = [
    `:app:assemble${configuration}`,
    `-PreactNativeArchitectures=${abi}`,
    '--build-cache',
    '--no-daemon',
    '--console=plain',
  ]
  for (let attempt = 1; ; attempt += 1)
    try {
      await run('./gradlew', gradle, { cwd, log })
      break
    } catch (error) {
      // The repository of Gradle plugins refuses a request now and then, and the build stops at once.
      const isOffline = /could not (resolve|get|download)|was not found in any/i.test(error.message)
      if (!isOffline || attempt === 3) throw error
      say(`android: Gradle не скачал зависимость, попытка ${attempt + 1}`)
      await new Promise((resolve) => setTimeout(resolve, 20_000))
    }
  const variant = configuration.toLowerCase()
  copyFileSync(
    join(cwd, `app/build/outputs/apk/${variant}/app-${variant}.apk`),
    join(output, product.android),
  )
}

/** Builds the app of a platform, Debug or Release, into the directory `output`. */
export function buildNative(platform, { output, log, configuration }) {
  return (platform === 'ios' ? buildIos : buildAndroid)(output, log, configuration)
}

/** Keeps the most recently used builds of the platform. */
function prune(platform) {
  const used = (name) => statSync(join(builds, name)).mtimeMs
  const old = readdirSync(builds)
    .filter((name) => name.startsWith(platform + '-') && !name.endsWith('.partial'))
    .sort((a, b) => used(b) - used(a))
    .slice(keptBuilds)
  for (const name of old) rmSync(join(builds, name), { recursive: true })
}

async function build(platform, key) {
  const partial = join(builds, key + '.partial')
  const log = join(cache, key + '.log')
  rmSync(partial, { recursive: true, force: true })
  rmSync(log, { force: true })
  mkdirSync(partial)
  say(`${platform}: нативная часть изменилась, собираю dev-сборку. Лог: ${log}`)
  try {
    await buildNative(platform, { output: partial, log, configuration: 'Debug' })
    renameSync(partial, join(builds, key))
    rmSync(log)
  } finally {
    rmSync(partial, { recursive: true, force: true })
  }
  prune(platform)
}

/** The path of the dev build for the current native dependencies, built if no worktree has it. */
export async function nativeBuild(platform) {
  const key = `${platform}-${await fingerprint(platform)}`
  const directory = join(builds, key)
  mkdirSync(builds, { recursive: true })
  if (!existsSync(directory)) {
    let release = tryLock(key)
    if (!release) say(`${platform}: такую же dev-сборку уже собирает другой прогон, жду её`)
    release ??= await until(() => tryLock(key), {
      timeout: 60 * 60_000,
      every: 2000,
      failure: 'Другой прогон не закончил сборку за час.',
    })
    try {
      if (!existsSync(directory)) await build(platform, key)
    } finally {
      release()
    }
  }
  const now = new Date()
  utimesSync(directory, now, now)
  say(`${platform}: dev-сборка ${key} готова`)
  return join(directory, product[platform])
}
