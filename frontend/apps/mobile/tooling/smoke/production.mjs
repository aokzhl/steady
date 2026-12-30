// The release app as a user gets it, which goes to production. Only the commands that are meant for that take it: the
// smokes name their own services.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { productionOrigins } from '../../../../packages/native-session/model/production-origins.ts'

/** Leaves the app the addresses of production, whatever the shell has. */
export function forgetServices() {
  for (const name of Object.keys(process.env))
    if (name.startsWith('EXPO_PUBLIC_')) delete process.env[name]
}

/** Fails unless the release build at `app` knows every address of production. */
export function verifyProduction(app) {
  const code = readFileSync(join(app, 'main.jsbundle'), 'latin1')
  const unknown = Object.values(productionOrigins).filter((origin) => !code.includes(origin))
  if (unknown.length > 0) throw new Error('Сборка не знает адресов ' + unknown.join(', '))
}
