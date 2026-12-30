// sso and Focus of a flow tagged `sso`: enough for a sign-in and a password reset, without Docker
// and on both platforms. The stand checks the real ones (account-reset-password.yaml).
//
// A flow tagged `assistant` gets the service of the Assistant as well, which replays the recorded streams, and two
// accounts that are ready to sign in. It tells the service what to do with `assistant.js`.
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer as createControl } from 'node:http'
import { createServer } from 'node:https'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createAssistantFixture } from '../../../../tooling/assistant-fixture.mjs'
import { run, say } from './host.mjs'

/** The code of every letter; the flows know it. */
const code = '246810'

/** What a release build calls: the addresses of apps/mobile/src/modules/account and assistant. */
export const releasePorts = [8001, 8002, 8004]

/** The accounts of a flow tagged `assistant`; a seed goes into the file of the first one. */
export const readyAccounts = [
  { id: 'a11ce000-0000-4000-8000-000000000001', email: 'alisa@example.test' },
  { id: 'b0b00000-0000-4000-8000-000000000002', email: 'boris@example.test' },
]
const readyPassword = 'steady-ready-password'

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
  let accounts
  let tokens
  /** The ids of the accounts by their tokens for the Assistant. */
  let assistantTokens
  let assistant
  /** Forgets everything of the flow before. */
  function begin() {
    accounts = new Map(
      readyAccounts.map(({ id, email }) => [email, { id, password: readyPassword }]),
    )
    tokens = new Map()
    assistantTokens = new Map()
    assistant = createAssistantFixture()
  }
  begin()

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
      case '/assistant-tokens': {
        if (!tokens.has(access)) return [401, {}]
        const token = 'assistant-' + randomUUID()
        assistantTokens.set(token, tokens.get(access).id)
        return [200, { token, expires_in: 600 }]
      }
      default:
        // Nothing synchronises here: the app keeps its tasks and tries again.
        return [503, {}]
    }
  }

  /** What a flow may do besides the functions of the service. */
  const ofAccounts = {
    /** Closes every session, as a password reset on another device does. */
    closeSessions() {
      tokens.clear()
      assistantTokens.clear()
    },
  }
  /** Calls a function of the service of the Assistant for `assistant.js`, or tells what it has under that name. */
  const control = createControl((req, res) => {
    let input = ''
    req.on('data', (chunk) => (input += chunk))
    req.on('end', async () => {
      try {
        const own = { ...assistant, ...ofAccounts }[req.url.slice(1)]
        if (own === undefined) throw new Error('Заглушка Ассистента не знает ' + req.url)
        const value = typeof own === 'function' ? await own(...JSON.parse(input || '[]')) : own
        res.end(JSON.stringify(value ?? null))
      } catch (error) {
        res.writeHead(500).end(error.message)
      }
    })
  })
  control.listen(0, '127.0.0.1')
  await once(control, 'listening')

  const servers = []
  async function stop() {
    for (const server of [control, ...servers]) {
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
        const account = assistantTokens.get(access)
        if (account !== undefined) {
          const url = new URL(req.url, 'https://steady.test')
          const body = input ? JSON.parse(input) : null
          return void assistant.handle(req, res, { account, url, body }).catch((error) => {
            // The flow has not named the answer, or a function the model calls has failed.
            console.error(error.message)
            res.destroy()
          })
        }
        const [status, body] = answer(req.url, input ? JSON.parse(input) : {}, access)
        res.writeHead(status, {
          // As the services answer: iOS keeps nothing of it on the disk.
          'Cache-Control': 'no-store',
          ...(body && { 'Content-Type': 'application/json' }),
        })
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
      EXPO_PUBLIC_STEADY_ASSISTANT_ORIGIN: origin,
    },
    begin,
    /** What a flow gets: where `assistant.js` talks to, and who is ready to sign in. */
    given: {
      ASSISTANT: `http://127.0.0.1:${control.address().port}`,
      EMAIL: readyAccounts[0].email,
      ACCOUNT: readyAccounts[0].id,
      OTHER_EMAIL: readyAccounts[1].email,
      OTHER_ACCOUNT: readyAccounts[1].id,
      PASSWORD: readyPassword,
    },
    stop,
  }
}
