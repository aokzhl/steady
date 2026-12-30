// Steady on a real iPhone, as a user gets it: the release build that goes to production.
//   mise run mobile:iphone          builds it and installs it on the iPhone beside this Mac
//   mise run mobile:iphone build    only builds it, without an iPhone
//
// The app is signed by the team of the Apple Development certificate in the Keychain, or by the one that
// STEADY_APPLE_TEAM names. The tasks and the sign-in on the iPhone stay.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
} from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

import { appId, cache, installDependencies, prepareToolchains, run, say } from './smoke/host.mjs'
import { buildForIphone } from './smoke/native-build.mjs'
import { forgetServices, verifyProduction } from './smoke/production.mjs'

const onlyBuilds = process.argv[2] === 'build'

/** The iPhones this Mac is paired with; one that is neither on a cable nor in the same Wi-Fi is not reachable. */
async function pairedIphones() {
  const directory = mkdtempSync(join(tmpdir(), 'steady-devices-'))
  try {
    const file = join(directory, 'devices.json')
    await run('xcrun', ['devicectl', 'list', 'devices', '--json-output', file])
    const { devices } = JSON.parse(readFileSync(file, 'utf8')).result
    return devices
      .filter(({ hardwareProperties: { platform, reality, deviceType } }) => {
        return platform === 'iOS' && reality === 'physical' && deviceType === 'iPhone'
      })
      .map(({ identifier, hardwareProperties, connectionProperties }) => ({
        id: identifier,
        model: hardwareProperties.marketingName,
        isNear: connectionProperties.tunnelState !== 'unavailable',
      }))
  } finally {
    rmSync(directory, { recursive: true })
  }
}

/** The only iPhone that is reachable now. */
async function findIphone() {
  const paired = await pairedIphones()
  const near = paired.filter(({ isNear }) => isNear)
  if (near.length === 1) return near[0]
  if (near.length > 1) throw new Error('Подключено несколько iPhone, оставьте один.')
  throw new Error(
    paired.length > 0
      ? `Mac не видит ${paired[0].model}. Подключите его кабелем, разблокируйте и повторите.`
      : 'Подключите iPhone кабелем, разблокируйте и ответьте на нём «Доверять», затем повторите.',
  )
}

/** The team whose certificate is in the Keychain. */
async function findTeam() {
  if (process.env.STEADY_APPLE_TEAM) return process.env.STEADY_APPLE_TEAM
  const certificate = await run('security', [
    ...['find-certificate', '-c', 'Apple Development', '-p'],
  ]).catch(() => null)
  const subject =
    certificate &&
    (await run('openssl', ['x509', '-noout', '-subject', '-nameopt', 'multiline'], {
      input: certificate,
    }))
  const team = subject?.match(/organizationalUnitName\s*= (\w+)/)?.[1]
  if (!team)
    throw new Error(
      'В Связке ключей нет сертификата Apple Development. Создайте его в Xcode: Settings → Accounts → ' +
        'Manage Certificates → «+».',
    )
  return team
}

/** What a profile of Apple allows: the app it is for, and until when iOS starts it. */
async function readProfile(file) {
  const profile = await run('security', ['cms', '-D', '-i', file])
  return {
    app: profile.match(/<key>application-identifier<\/key>\s*<string>(.+?)<\/string>/)?.[1],
    until: new Date(profile.match(/<key>ExpirationDate<\/key>\s*<date>(.+?)<\/date>/)?.[1]),
  }
}

const profiles = join(homedir(), 'Library/Developer/Xcode/UserData/Provisioning Profiles')
const asideProfiles = join(cache, 'iphone-profiles')
/** The names of the profiles that are put aside until the app has a new one. */
let aside = []
// Whatever ends the command before that, they come back.
process.on('exit', () => {
  for (const name of aside) renameSync(join(asideProfiles, name), join(profiles, name))
})
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, () => process.exit(130))

/**
 * Puts aside the profiles of the app that are about to end, so that Xcode asks Apple for a new one: it would take
 * the old one until its last minute, and with a free Apple ID a profile lasts a week.
 */
async function putAsideOldProfiles(team) {
  mkdirSync(asideProfiles, { recursive: true })
  for (const name of existsSync(profiles) ? readdirSync(profiles) : []) {
    if (!name.endsWith('.mobileprovision')) continue
    const { app, until } = await readProfile(join(profiles, name))
    if (app !== `${team}.${appId}` || !(until - Date.now() < 5 * 86_400_000)) continue
    renameSync(join(profiles, name), join(asideProfiles, name))
    aside.push(name)
  }
}

try {
  await prepareToolchains(['ios'])
  // Before the build, which takes minutes.
  const iphone = onlyBuilds ? null : await findIphone()
  await installDependencies()
  forgetServices()
  mkdirSync(cache, { recursive: true })
  const log = join(cache, 'iphone.log')
  rmSync(log, { force: true })
  say(`iphone: собираю, около пяти минут. Лог: ${log}`)
  const team = await findTeam()
  await putAsideOldProfiles(team)
  const app = await buildForIphone({ team, log })
  aside = []
  verifyProduction(app)
  say(`iphone: собрано, ${app}`)
  if (iphone) {
    await run('xcrun', ['devicectl', 'device', 'install', 'app', '--device', iphone.id, app])
    say(`iphone: Steady установлен на ${iphone.model}`)
  }
  const { until } = await readProfile(join(app, 'embedded.mobileprovision'))
  const end = until.toLocaleString('ru', { dateStyle: 'long', timeStyle: 'short' })
  say(`iphone: подпись действует до ${end}`)
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
