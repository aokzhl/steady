// Packages Steady.app. The Keychain recognises the app from build to build only by a stable
// signature, so the build signs it with the developer's Apple Development certificate. Without
// one, as in CI, it signs ad hoc, and the packaged app asks for the Keychain password after
// every build.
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

const identity = signingIdentity()
const build = spawnSync(
  'electron-builder',
  [
    '--mac',
    '--dir',
    // A local build needs no secure timestamp, and asking Apple's server for one for every
    // file of the bundle makes signing take minutes.
    ...(identity ? [`-c.mac.identity=${identity}`, '-c.mac.timestamp=none'] : []),
  ],
  { stdio: 'inherit' },
)
if (!identity)
  console.warn(
    'Steady.app is signed ad hoc: no Apple Development certificate in the Keychain. The packaged ' +
      'app will ask for the Keychain password after every build; see docs/https-and-builds.md.',
  )
process.exit(build.status ?? 1)
