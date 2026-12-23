// sso and Focus of a flow tagged `sso`: enough for a sign-in and a password reset, without Docker
// and on both platforms. The stand checks the real ones (account-reset-password.yaml).
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { run, say } from './host.mjs'

/** The code of every letter; the flows know it. */
const code = '246810'

/** What a release build calls: the addresses of apps/mobile/src/modules/account. */
export const releasePorts = [8001, 8002]

/** How the devices reach this machine. */
const host = { ios: '127.0.0.1', android: '10.0.2.2' }

/** Serves both services on each of the ports, by default on a free one. */
export async function startSsoStub({ platform, ports = [0] }) {
  const directory = mkdtempSync(join(tmpdir(), 'steady-sso-'))
  const [key, ca] = ['key.pem', 'ca.pem'].map((name) => join(directory, name))
  const names = `subjectAltName=DNS:localhost,${Object.values(host).map((ip) => `IP:${ip}`)}`
  await run('openssl', [
    ...['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=Steady stub'],
    ...['-addext', names, '-keyout', key, '-out', ca],
  ])
  const accounts = new Map()
  const tokens = new Map()

  function answer(path, body, access) {
    switch (path) {
      case '/password-resets':
        return [202]
      case '/password-resets/confirmation':
        if (body.code !== code) return [400, { detail: 'invalid_code' }]
        accounts.set(body.email, { id: randomUUID(), password: body.password })
        return [204]
      case '/sessions': {
        const account = accounts.get(body.email)
        if (account?.password !== body.password) return [401, {}]
        const token = randomUUID()
        tokens.set(token, { id: account.id, email: body.email })
        return [200, { access_token: token, refresh_token: randomUUID() }]
      }
      case '/sessions/logout':
        return [204]
      case '/account':
        return tokens.has(access) ? [200, tokens.get(access)] : [401, {}]
      default:
        // Nothing synchronises here: the app keeps its tasks and tries again.
        return [503, {}]
    }
  }

  const servers = []
  async function stop() {
    for (const server of servers) {
      server.closeAllConnections()
      server.close()
    }
    rmSync(directory, { recursive: true, force: true })
  }
  for (const port of ports) {
    const server = createServer({ key: readFileSync(key), cert: readFileSync(ca) }, (req, res) => {
      let input = ''
      req.on('data', (chunk) => (input += chunk))
      req.on('end', () => {
        const access = req.headers.authorization?.replace(/^Bearer /, '')
        const [status, body] = answer(req.url, input ? JSON.parse(input) : {}, access)
        res.writeHead(status, body && { 'Content-Type': 'application/json' })
        res.end(body && JSON.stringify(body))
      })
    })
    servers.push(server)
    server.listen(port, '127.0.0.1')
    await once(server, 'listening').catch(async (error) => {
      await stop()
      throw error
    })
  }
  const origin = `https://${host[platform]}:${servers[0].address().port}`
  say(`${platform}: заглушка sso работает на ${origin}`)
  return {
    ca,
    env: {
      EXPO_PUBLIC_STEADY_SSO_ORIGIN: origin,
      EXPO_PUBLIC_STEADY_FOCUS_ORIGIN: origin,
      EXPO_PUBLIC_STEADY_SYNC_ORIGIN: origin,
    },
    stop,
  }
}
