// An Android emulator of this command's own, without a window.
import { spawn } from 'node:child_process'
import { mkdirSync, openSync, readdirSync } from 'node:fs'
import { connect } from 'node:net'
import { join } from 'node:path'

import { appId, background, cache, run, say, succeeds, tryLock, until } from './host.mjs'
import { coolDown } from './warm.mjs'

const sdk = (...path) => join(process.env.ANDROID_HOME, ...path)
const adb = (args, options) =>
  run(sdk('platform-tools/adb'), args, { timeout: 300_000, ...options })

/** The newest installed plain Android image. */
function systemImage() {
  const abi = process.arch === 'arm64' ? 'arm64-v8a' : 'x86_64'
  const image = readdirSync(sdk('system-images'))
    .sort((a, b) => a.localeCompare(b, 'en', { numeric: true }))
    .flatMap((api) => readdirSync(sdk('system-images', api)).map((tag) => [api, tag]))
    .filter(([, tag]) => tag === 'default')
    .at(-1)
  if (!image) throw new Error('В Android SDK нет образа эмулятора с тегом default.')
  return ['system-images', ...image, abi].join(';')
}

function occupied(port) {
  return new Promise((done) => {
    const socket = connect(port, '127.0.0.1')
    socket.on('connect', () => done(true) || socket.destroy())
    socket.on('error', () => done(false))
  })
}

/** Boots the first emulator that no other run uses. */
export async function startAndroid({ build }) {
  await coolDown()
  let slot = 0
  let release
  let port
  let name
  let id
  let running = false
  for (;;) {
    slot++
    release = tryLock(`android-${slot}`)
    if (!release) continue
    // The usual 5554 and 5556 stay free for emulators started by hand.
    port = 5558 + slot * 2
    id = `emulator-${port}`
    name = `Steady_smoke_${slot}`
    if (!(await occupied(port))) break
    // A run that was killed leaves its emulator behind; any other one is not ours.
    const avd = await adb(['-s', id, 'emu', 'avd', 'name']).catch(() => '')
    if (avd.startsWith(name)) {
      await shutdown()
      break
    }
    release()
  }

  async function shutdown() {
    await adb(['-s', id, 'emu', 'kill']).catch(() => {})
    await until(async () => !(await occupied(port)), {
      timeout: 60_000,
      failure: `Эмулятор ${name} не остановился.`,
    })
  }
  const device = (args, options) => adb(['-s', id, ...args], options)
  const shell = (command, options) => device(['shell', command], options)
  const setTheme = (name) => shell(`cmd uimode night ${name === 'dark' ? 'yes' : 'no'}`)
  /** A factor: 1 is the usual size, 2 the largest in the settings of Android. */
  const setTextSize = (scale) => shell(`settings put system font_scale ${Number(scale)}`)

  async function start() {
    if (!(await run(sdk('emulator/emulator'), ['-list-avds'])).split('\n').includes(name)) {
      const image = systemImage()
      say(`android: создаю эмулятор ${name}, ${image}`)
      await run(
        sdk('cmdline-tools/latest/bin/avdmanager'),
        ['create', 'avd', '-n', name, '-k', image, '-d', 'pixel_7'],
        { input: 'no\n' },
      )
    }
    mkdirSync(cache, { recursive: true })
    const log = join(cache, name + '.log')
    const file = openSync(log, 'w')
    const emulator = spawn(
      sdk('emulator/emulator'),
      [
        ...['-avd', name, '-port', String(port)],
        ...['-no-window', '-no-audio', '-no-boot-anim', '-no-snapshot'],
      ],
      { detached: true, stdio: ['ignore', file, file] },
    )
    emulator.unref()
    return () => {
      if (emulator.exitCode !== null) throw new Error('Эмулятор не запустился. Лог: ' + log)
    }
  }

  /**
   * Lets the commands here change files of the system and of the app, until the emulator stops. It restarts
   * adbd, which ends a `record`, so a run that needs both does this first.
   */
  async function becomeRoot() {
    const isRoot = async () => (await shell('id -u').catch(() => '')).trim() === '0'
    if (await isRoot()) return
    // adbd may end the connection before it answers («unable to connect for root: closed»): what counts is
    // whether it has become root.
    await until(
      async () => {
        await device(['root']).catch(() => {})
        await device(['wait-for-device'])
        return isRoot()
      },
      { timeout: 60_000, failure: `Эмулятор ${name} не дал прав root.` },
    )
  }

  let trusted
  /**
   * Adds a certificate to those of the system, which the app trusts, until the emulator restarts.
   * Android 14 keeps them in an APEX, and every zygote has its own view of the file system.
   */
  async function trust(ca) {
    if (trusted === ca) return
    const hash = await run('openssl', ['x509', '-subject_hash_old', '-noout', '-in', ca])
    const pushed = '/data/local/tmp/steady-ca.pem'
    await device(['push', ca, pushed])
    await becomeRoot()
    const script = `set -e
      apex=/apex/com.android.conscrypt/cacerts
      store=/system/etc/security/cacerts
      copy=/data/local/tmp/steady-cacerts
      rm -rf $copy; mkdir $copy; cp $apex/* $copy/
      mount -t tmpfs tmpfs $store
      cp $copy/* $store/
      cp ${pushed} $store/${hash.trim()}.0
      chmod 755 $store; chmod 644 $store/*
      chcon u:object_r:system_file:s0 $store $store/*
      for pid in 1 $(pidof zygote64) $(pidof zygote); do
        nsenter --mount=/proc/$pid/ns/mnt -- /system/bin/mount --bind $store $apex
      done`
    await shell('sh', { input: script })
    trusted = ca
  }

  /** Puts a file of tasks in place before the app opens it. A release build lets only root in. */
  async function plant({ file, owner }) {
    const pushed = '/data/local/tmp/steady-tasks.sqlite'
    await device(['push', file, pushed])
    await becomeRoot()
    const script = `set -e
      home=/data/data/${appId}
      mkdir -p $home/databases/${owner}
      cp ${pushed} $home/databases/${owner}/tasks.sqlite
      chown -R $(stat -c %u:%g $home) $home/databases
      find $home/databases -type d -exec chmod 771 {} +
      chmod 660 $home/databases/${owner}/tasks.sqlite
      restorecon -R $home/databases`
    await shell('sh', { input: script })
  }

  return {
    platform: 'android',
    id,
    async boot() {
      const check = await start()
      running = true
      await until(
        async () => {
          check()
          const booted = await shell('getprop sys.boot_completed').catch(() => '')
          return booted.trim() === '1'
        },
        { timeout: 300_000, failure: `Эмулятор ${name} не загрузился за 5 минут.` },
      )
      // «System UI isn't responding» of a slow boot would cover the app.
      await shell('settings put global hide_error_dialogs 1')
      await device(['install', '-r', build])
      say(`android: эмулятор ${name} запущен`)
    },
    becomeRoot,
    trust,
    /** Writes everything the system logs to a file until the returned process is stopped. */
    record(log) {
      return background(sdk('platform-tools/adb'), ['-s', id, 'logcat', '-b', 'all'], { log })
    },
    /**
     * Without `metro` the build is a release one: it has no dev client to set up. `seed` is a file of tasks
     * to begin with, see `withSeed`.
     */
    async reset({ theme, metro, ca, seed }) {
      // adb loses a device for a moment soon after its boot, and CI ran every flow into that gap.
      let problem
      const cleared = async () => {
        await setTheme(theme)
        await setTextSize(1)
        await shell(`pm clear ${appId}`)
        return true
      }
      await until(() => cleared().catch((error) => void (problem = error)), {
        timeout: 60_000,
        failure: `Эмулятор ${name} не отвечает.`,
      }).catch((error) => {
        throw new Error([error.message, problem?.message].join('\n'))
      })
      if (ca) await trust(ca)
      if (seed) await plant(seed)
      if (!metro) return
      await device(['reverse', `tcp:${metro}`, `tcp:${metro}`])
      // The dev client asks for it on its first launch.
      await shell(`pm grant ${appId} android.permission.ACCESS_LOCAL_NETWORK`)
      // The floating button of the dev menu covers the app.
      const preferences = 'shared_prefs/expo.modules.devmenu.sharedpreferences.xml'
      await shell(
        `run-as ${appId} sh -c 'mkdir -p shared_prefs && chmod 771 shared_prefs && cat > ${preferences}'`,
        { input: '<map><boolean name="showFab" value="false" /></map>\n' },
      )
    },
    theme: setTheme,
    textSize: setTextSize,
    async screenshot(file) {
      const taken = '/data/local/tmp/shot.png'
      await shell(`screencap -p ${taken}`)
      await device(['pull', taken, file])
    },
    async open(url) {
      if (!url) return shell(`am start -W -n ${appId}/.MainActivity`)
      const link = `exp+steady-mobile://?__expo_url=${encodeURIComponent(url)}`
      await shell(`am start -W -a android.intent.action.VIEW -d '${link}' ${appId}`)
    },
    /**
     * Ends the process as the system does when it needs the memory: its activities stay in their tasks, and the
     * next address or tap starts it anew. `killApp` of Maestro leaves the process running (#423).
     */
    async endProcess() {
      const running = async () => (await shell(`pidof ${appId}`).catch(() => '')).trim()
      const before = await running()
      if (!before) throw new Error('Steady не запущен, завершать нечего.')
      await becomeRoot()
      await shell(`kill -9 ${before}`)
      await until(async () => (await running()) !== before, {
        timeout: 10_000,
        failure: 'Процесс Steady не завершился.',
      })
    },
    /** Whether the dev client remembers Metro, so a relaunch by a flow returns to it. */
    connected() {
      const file = 'shared_prefs/expo.modules.devlauncher.recentyopenedapps.xml'
      return succeeds(sdk('platform-tools/adb'), [
        ...['-s', id, 'shell', `run-as ${appId} grep -q http ${file}`],
      ])
    },
    async stop() {
      if (running) await shutdown()
      release()
    },
  }
}
