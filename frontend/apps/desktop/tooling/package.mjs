// Packages Steady.app. The Keychain recognises the app from build to build only by a stable
// signature, so the build signs it with the developer's Apple Development certificate. Without
// one, as in CI, it signs ad hoc, and the packaged app asks for the Keychain password after
// every build.
//
// `--check` packages the app for the smokes: they use a mock Keychain, so it is signed ad hoc,
// which is three times faster, and goes to `release/check`, beside the developer's own app.
import { execFileSync, spawnSync } from 'node:child_process'

// STEADY_SIGNING_IDENTITY picks a certificate by name or SHA-1; otherwise the first valid
// Apple Development certificate in the Keychain signs the app.
function signingIdentity() {
  if (process.env.STEADY_SIGNING_IDENTITY) return process.env.STEADY_SIGNING_IDENTITY
  const identities = execFileSync('security', ['find-identity', '-v', '-p', 'codesigning'], {
    encoding: 'utf8',
  })
  return identities.match(/^\s*\d+\) ([0-9A-F]{40}) "Apple Development: /m)?.[1]
}

// CI checks most scenarios on Linux, whose machines come at once: the app is the same, and it is not shipped.
if (process.platform === 'linux') {
  const options = ['--linux', '--dir', '-c.directories.output=release/check']
  process.exit(spawnSync('electron-builder', options, { stdio: 'inherit' }).status ?? 1)
}

const check = process.argv.includes('--check')
const identity = check ? null : signingIdentity()
const build = spawnSync(
  'electron-builder',
  [
    '--mac',
    '--dir',
    // A local build needs no secure timestamp, and asking Apple's server for one for every
    // file of the bundle makes signing take minutes.
    ...(identity ? [`-c.mac.identity=${identity}`, '-c.mac.timestamp=none'] : []),
    ...(check ? ['-c.mac.identity=-', '-c.directories.output=release/check'] : []),
  ],
  { stdio: 'inherit' },
)
if (!identity && !check)
  console.warn(
    'Steady.app is signed ad hoc: no Apple Development certificate in the Keychain. The packaged ' +
      'app will ask for the Keychain password after every build; see docs/https-and-builds.md.',
  )
process.exit(build.status ?? 1)
