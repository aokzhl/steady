// Builds the native app for one platform. A build is reused while its Expo Fingerprint stays the same; CI
// keeps its release build by the same fingerprint (release-smoke.mjs).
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
import { dirname, join } from 'node:path'

import { cache, mobile, run, say, tryLock, until } from './host.mjs'

const builds = join(cache, 'builds')
const keptBuilds = 6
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

/** Compiles the iOS app into `derived`; `target` are the options and settings of Xcode that tell for what. */
async function compileIos({ derived, log, configuration, target }) {
  await prebuild('ios', log)
  const cwd = join(mobile, 'ios')
  await run('pod', ['install'], { cwd, log })
  await run(
    'xcodebuild',
    // Xcode takes options in pairs.
    [
      ...['-workspace', 'Steady.xcworkspace'],
      ...['-scheme', 'Steady'],
      ...['-configuration', configuration],
      ...['-derivedDataPath', derived],
      ...target,
      'COMPILER_INDEX_STORE_ENABLE=NO',
      'build',
    ],
    { cwd, log },
  )
}

async function buildIos(output, log, configuration) {
  const derived = join(output, 'derived')
  const target = [
    ...['-sdk', 'iphonesimulator'],
    ...['-destination', 'generic/platform=iOS Simulator'],
    `ARCHS=${arm ? 'arm64' : 'x86_64'}`,
  ]
  await compileIos({ derived, log, configuration, target })
  renameSync(
    join(derived, `Build/Products/${configuration}-iphonesimulator`, product.ios),
    join(output, product.ios),
  )
  rmSync(derived, { recursive: true })
}

/**
 * Builds the release app for a real iPhone, signed by the Apple team `team`, and returns its path in the cache.
 * Xcode gets the profile for it from Apple.
 */
export async function buildForIphone({ team, log }) {
  const output = join(cache, 'iphone')
  const derived = join(output, 'derived')
  rmSync(output, { recursive: true, force: true })
  const target = [
    ...['-destination', 'generic/platform=iOS'],
    '-allowProvisioningUpdates',
    `DEVELOPMENT_TEAM=${team}`,
  ]
  await compileIos({ derived, log, configuration: 'Release', target })
  const app = join(output, product.ios)
  renameSync(join(derived, 'Build/Products/Release-iphoneos', product.ios), app)
  rmSync(derived, { recursive: true })
  return app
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

/** The app under test looks for its services on this machine: a release build knows only production. */
export function nameServices(platform) {
  const host = platform === 'android' ? '10.0.2.2' : 'localhost'
  for (const [index, name] of ['SSO', 'FOCUS', 'SYNC', 'ASSISTANT'].entries())
    process.env[`EXPO_PUBLIC_STEADY_${name}_ORIGIN`] = `https://${host}:${8001 + index}`
}

/** Puts the current JavaScript into a copy of the release build `native`. */
export async function withJavaScript(platform, { native, output, log }) {
  rmSync(output, { recursive: true, force: true })
  mkdirSync(dirname(output), { recursive: true })
  await run(
    'mise',
    [
      ...['exec', 'npm:@expo/repack-app@0.11.0', '--', 'repack-app', '--platform', platform],
      ...['--source-app', native, '--output', output, '--verbose', mobile],
    ],
    { log, env: { ...process.env, CI: '1' } },
  )
  say(`${platform}: в готовую нативную сборку вложен новый JavaScript`)
}

async function build(platform, key, configuration) {
  const partial = join(builds, key + '.partial')
  const log = join(cache, key + '.log')
  rmSync(partial, { recursive: true, force: true })
  rmSync(log, { force: true })
  mkdirSync(partial)
  say(`${platform}: нативная часть изменилась, собираю её (${configuration}). Лог: ${log}`)
  try {
    await buildNative(platform, { output: partial, log, configuration })
    renameSync(partial, join(builds, key))
    rmSync(log)
  } finally {
    rmSync(partial, { recursive: true, force: true })
  }
  prune(platform)
}

/**
 * The path of the build for the current native dependencies, built if no worktree has it: the dev build,
 * whose JavaScript comes from Metro, or the release one, see `withJavaScript`.
 */
export async function nativeBuild(platform, configuration = 'Debug') {
  const kind = configuration === 'Debug' ? platform : `${platform}-release`
  const key = `${kind}-${await fingerprint(platform)}`
  const directory = join(builds, key)
  mkdirSync(builds, { recursive: true })
  if (!existsSync(directory)) {
    let release = tryLock(key)
    if (!release) say(`${platform}: такую же сборку уже собирает другой прогон, жду её`)
    release ??= await until(() => tryLock(key), {
      timeout: 60 * 60_000,
      every: 2000,
      failure: 'Другой прогон не закончил сборку за час.',
    })
    try {
      if (!existsSync(directory)) await build(platform, key, configuration)
    } finally {
      release()
    }
  }
  const now = new Date()
  utimesSync(directory, now, now)
  say(`${platform}: сборка ${key} готова`)
  return join(directory, product[platform])
}
