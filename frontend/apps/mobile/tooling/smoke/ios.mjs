// An iOS simulator of this command's own, without a window.
import { copyFileSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'

import { appId, run, say, succeeds } from './host.mjs'
import { lockDevice, shutDown, shutDownLater } from './warm.mjs'

const simctl = (...args) => run('xcrun', ['simctl', ...args], { timeout: 300_000 })

async function findOrCreate(name) {
  const { devices } = JSON.parse(await simctl('list', 'devices', '-j'))
  for (const device of Object.values(devices).flat()) {
    if (device.name !== name) continue
    if (device.isAvailable) return { id: device.udid, booted: device.state === 'Booted' }
    // Its runtime left together with an older Xcode.
    await simctl('delete', device.udid)
  }
  const { runtimes } = JSON.parse(await simctl('list', 'runtimes', 'ios', '-j'))
  const runtime = runtimes.filter((candidate) => candidate.isAvailable).at(-1)
  if (!runtime) throw new Error('В Xcode не установлен симулятор iOS.')
  // The references are drawn for an iPhone Pro.
  const model = runtime.supportedDeviceTypes
    .filter((type) => /^iPhone \d+ Pro$/.test(type.name))
    .sort((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }))
    .at(-1)
  say(`ios: создаю симулятор «${name}», ${model.name}, ${runtime.name}`)
  const id = (await simctl('create', name, model.identifier, runtime.identifier)).trim()
  return { id, booted: false }
}

/** Boots the first simulator that no other run uses. */
export async function startIos({ build }) {
  let slot = 1
  let release
  while (!(release = await lockDevice(`ios-${slot}`))) slot++
  const lock = `ios-${slot}`
  let id
  let healthy = false
  let preferences
  return {
    platform: 'ios',
    get id() {
      return id
    },
    async boot() {
      const name = `Steady smoke ${slot}`
      const found = await findOrCreate(name)
      id = found.id
      await shutDownLater(lock, id)
      const answers = ['simctl', 'ui', id, 'appearance']
      if (found.booted && (await succeeds('xcrun', answers, { timeout: 20_000 }))) {
        say(`ios: симулятор «${name}» ещё включён`)
      } else {
        if (found.booted) await succeeds('xcrun', ['simctl', 'shutdown', id])
        await simctl('bootstatus', id, '-b')
        // The simulator says it has booted, but this hangs until it really answers.
        await simctl('uninstall', id, appId)
        say(`ios: симулятор «${name}» запущен`)
      }
      healthy = true
    },
    /**
     * Reinstalls the app, so neither its files nor its Keychain items are left, and brings back the
     * settings a flow or a person may have changed. Without `metro` the build is a release one: it
     * has no dev client to set up. `seed` is a file of tasks to begin with, see `withSeed`.
     */
    async reset({ theme, metro, ca, seed }) {
      healthy = false
      await this.theme(theme)
      await this.textSize('large')
      await simctl('ui', id, 'increase_contrast', 'disabled')
      await succeeds('xcrun', ['simctl', 'uninstall', id, appId])
      await simctl('privacy', id, 'reset', 'all')
      await simctl('keychain', id, 'reset')
      if (ca) await simctl('keychain', id, 'add-root-cert', ca)
      await simctl('install', id, build)
      healthy = true
      const data = (await simctl('get_app_container', id, appId, 'data')).trim()
      if (seed) {
        const place = join(data, 'Library', seed.owner)
        mkdirSync(place, { recursive: true })
        copyFileSync(seed.file, join(place, 'tasks.sqlite'))
      }
      if (!metro) return
      preferences = join(data, `Library/Preferences/${appId}.plist`)
      // The floating button of the dev menu covers the app.
      const button = 'EXDevMenuShowFloatingActionButton'
      // `defaults` of the Mac does not write into the container of an app any more, and says nothing.
      mkdirSync(dirname(preferences), { recursive: true })
      await run('plutil', ['-create', 'xml1', preferences])
      await run('plutil', ['-insert', button, '-bool', 'false', preferences])
    },
    theme(name) {
      return simctl('ui', id, 'appearance', name)
    },
    /** From «extra-small» to «accessibility-extra-extra-extra-large», see `simctl ui`. */
    async textSize(name) {
      await simctl('ui', id, 'content_size', name)
      // simctl takes an unknown name without a word.
      if ((await simctl('ui', id, 'content_size')).trim() !== name)
        throw new Error(`Нет размера шрифта «${name}». Есть: xcrun simctl help ui.`)
    },
    screenshot(file) {
      return simctl('io', id, 'screenshot', file)
    },
    async open(url) {
      await simctl('launch', id, appId, ...(url ? ['--initialUrl', url] : []))
    },
    /** Ends the app at once, as the system does with one in the background. */
    async endProcess() {
      await simctl('terminate', id, appId)
    },
    /** Whether the dev client remembers Metro, so a relaunch by a flow returns to it. */
    connected() {
      const key = 'expo\\.devlauncher\\.recentlyopenedapps'
      return succeeds('plutil', ['-extract', key, 'xml1', '-o', '-', preferences])
    },
    async stop() {
      if (id) await shutDown(lock, id)
      release()
    },
    /** Ends the run but leaves a simulator that works booted for the next one. */
    async rest() {
      if (!healthy) return this.stop()
      await succeeds('xcrun', ['simctl', 'terminate', id, appId], { timeout: 10_000 })
      await shutDownLater(lock, id)
      release()
    },
  }
}
