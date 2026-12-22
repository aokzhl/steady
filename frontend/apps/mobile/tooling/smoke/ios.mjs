// An iOS simulator of this command's own, without a window.
import { join } from 'node:path'

import { appId, run, say, succeeds, tryLock } from './host.mjs'
import { leaveWarm, takeWarm } from './warm.mjs'

const simctl = (...args) => run('xcrun', ['simctl', ...args], { timeout: 300_000 })

async function findOrCreate(name) {
  const { devices } = JSON.parse(await simctl('list', 'devices', '-j'))
  for (const device of Object.values(devices).flat()) {
    if (device.name !== name) continue
    if (device.isAvailable) return device.udid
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
  return (await simctl('create', name, model.identifier, runtime.identifier)).trim()
}

/** Boots the first simulator that no other run uses. */
export async function startIos({ build }) {
  let slot = 1
  let release
  while (!(release = tryLock(`ios-${slot}`))) slot++
  let id
  let preferences
  return {
    platform: 'ios',
    get id() {
      return id
    },
    async boot() {
      const name = `Steady smoke ${slot}`
      id = await findOrCreate(name)
      const warm = takeWarm(`ios-${slot}`)
      await simctl('bootstatus', id, '-b')
      say(`ios: симулятор «${name}» ${warm ? 'ещё включён' : 'запущен'}`)
    },
    /**
     * Reinstalls the app, so neither its files nor its Keychain items are left. Without `metro` the
     * build is a release one: it has no dev client to set up.
     */
    async reset({ theme, metro, ca }) {
      await simctl('ui', id, 'appearance', theme)
      await succeeds('xcrun', ['simctl', 'uninstall', id, appId])
      await simctl('keychain', id, 'reset')
      if (ca) await simctl('keychain', id, 'add-root-cert', ca)
      await simctl('install', id, build)
      if (!metro) return
      preferences = join(
        (await simctl('get_app_container', id, appId, 'data')).trim(),
        `Library/Preferences/${appId}.plist`,
      )
      // The floating button of the dev menu covers the app.
      const button = 'EXDevMenuShowFloatingActionButton'
      await run('defaults', ['write', preferences, button, '-bool', 'false'])
    },
    async open(url) {
      await simctl('launch', id, appId, ...(url ? ['--initialUrl', url] : []))
    },
    /** Whether the dev client remembers Metro, so a relaunch by a flow returns to it. */
    connected() {
      const key = 'expo\\.devlauncher\\.recentlyopenedapps'
      return succeeds('plutil', ['-extract', key, 'xml1', '-o', '-', preferences])
    },
    async stop() {
      if (id) await succeeds('xcrun', ['simctl', 'shutdown', id])
      release()
    },
    /** Ends the run but leaves the simulator booted for the next one. */
    async rest() {
      await succeeds('xcrun', ['simctl', 'terminate', id, appId])
      release()
      leaveWarm({ platform: 'ios', slot, id })
    },
  }
}
