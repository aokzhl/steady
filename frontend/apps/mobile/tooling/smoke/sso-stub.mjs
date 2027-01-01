// sso and Focus of a flow tagged `sso`: enough for a registration, a sign-in, also through Google, and a password
// reset, without Docker and on both platforms. The browser of the device opens its page of Google. The stand checks
// the real ones (account-reset-password.yaml, account-google.yaml).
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
import { createGoogleFixture } from '../../../../tooling/google-fixture.mjs'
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

/** As the services answer: iOS keeps nothing of it on the disk. */
const fresh = { 'Cache-Control': 'no-store' }

/** How the devices reach this machine. */
const host = { ios: '127.0.0.1', android: '10.0.2.2' }

/** Serves both services on each of the ports, by default on a free one. */
export async function startSsoStub({ device, ports = [0] }) {
  const { platform } = device
  const directory = mkdtempSync(join(tmpdir(), 'steady-sso-'))
  const [key, ca] = ['key.pem', 'ca.pem'].map((name) => join(directory, name))
  const names = `subjectAltName=DNS:localhost,${Object.values(host).map((ip) => `IP:${ip}`)}`
  await run('openssl', [
    ...['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1', '-subj', '/CN=Steady stub'],
    ...['-addext', names, '-keyout', key, '-out', ca],
  ])
  /** What of them there is, `{ id, email }`, and how each email signs in: `{ password, confirmed }`. */
  let accounts
  let logins
  let tokens
  let refreshTokens
  /** The ids of the accounts by their tokens for the Assistant. */
  let assistantTokens
  let assistant
  let google
  let canMail
  /** Where the devices find this stub. */
  let origin
  /** Forgets everything of the flow before. */
  function begin() {
    accounts = [...readyAccounts]
    logins = new Map(
      readyAccounts.map(({ email }) => [email, { password: readyPassword, confirmed: true }]),
    )
    tokens = new Map()
    refreshTokens = new Map()
    assistantTokens = new Map()
    assistant = createAssistantFixture()
    canMail = true
    google = createGoogleFixture({
      ...{ accounts, logins, issue },
      letters: [],
      ownerOf: (token) => refreshTokens.get(token),
      closeOthers(owner, kept) {
        for (const [token, { id }] of refreshTokens)
          if (id === owner.id && token !== kept) refreshTokens.delete(token)
      },
      page: origin + '/google',
      returnAddress: 'app.steady.mobile:/sign-in',
    })
  }

  function issue(account) {
    const issued = { access_token: randomUUID(), refresh_token: randomUUID() }
    tokens.set(issued.access_token, account)
    refreshTokens.set(issued.refresh_token, account)
    return issued
  }
  /** The code proves the email, and the account gets the password that came with it. */
  function redeem(body) {
    if (body.code !== code) return [400, { detail: 'invalid_code' }]
    logins.set(body.email, { password: body.password, confirmed: true })
    if (!accounts.some(({ email }) => email === body.email))
      accounts.push({ id: randomUUID(), email: body.email })
    return [204]
  }

  function answer(path, body, access) {
    switch (path) {
      case '/accounts':
        if (!canMail) return [503, {}]
        if (!logins.get(body.email)?.confirmed)
          logins.set(body.email, { password: body.password, confirmed: false })
        return [202]
      case '/accounts/confirmation/code':
      case '/password-resets':
        return canMail ? [202] : [503, {}]
      case '/accounts/confirmation':
      case '/password-resets/confirmation':
        return redeem(body)
      case '/sessions': {
        const login = logins.get(body.email)
        if (login?.password !== body.password) return [401, {}]
        if (!login.confirmed) return [403, { detail: 'email_not_confirmed' }]
        return [200, issue(accounts.find(({ email }) => email === body.email))]
      }
      case '/sessions/refresh': {
        const account = refreshTokens.get(body.refresh_token)
        refreshTokens.delete(body.refresh_token)
        return account ? [200, issue(account)] : [401, {}]
      }
      case '/sessions/logout':
        return [204]
      case '/account':
        return tokens.has(access) ? [200, tokens.get(access)] : [401, {}]
      case '/account/sign-in-methods':
        return tokens.has(access) ? [200, google.methodsOf(tokens.get(access))] : [401, {}]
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

  /** The people at the page of Google: whom the links of it choose. */
  const people = [
    { email: 'anna@gmail.com' },
    { email: 'vera@gmail.com' },
    { email: 'gleb@mail.test', vouches: false },
    { title: 'Отказаться', refusal: 'cancelled' },
  ]
  /** The page of Google in the browser of the device, which leads back into the app. */
  function browse(url, res) {
    const chosen = people[url.searchParams.get('person')]
    if (chosen) {
      const { email, ...how } = chosen
      return res.writeHead(303, { Location: google.googleReturns(email, how) }).end()
    }
    const links = people.map(
      ({ title, email }, index) =>
        `<p><a href="/google?person=${index}">${title ?? 'Выбрать ' + email}</a></p>`,
    )
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' })
    res.end(
      '<!doctype html><meta name="viewport" content="width=device-width">' +
        `<title>Google</title><h1>Подставной Google</h1>${links.join('')}`,
    )
  }

  /** What a flow may do besides the functions of the service. */
  const ofAccounts = {
    /** Closes every session, as a password reset on another device does. */
    closeSessions() {
      tokens.clear()
      refreshTokens.clear()
      assistantTokens.clear()
    },
    /** Whether sso can send letters. */
    acceptMail(accept) {
      canMail = accept
    },
    setUpGoogle: (isOn) => google.setUp(isOn),
    goOffline: (isOffline) => google.goOffline(isOffline),
    hasGoogle: (email, chosen) => google.hasGoogle(email, chosen),
    /** The system ends the app behind the browser, and nothing of its memory is left. */
    endApp: () => device.endProcess(),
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
        const url = new URL(req.url, origin)
        if (url.pathname === '/google') return browse(url, res)
        const given = input ? JSON.parse(input) : {}
        const json = (status, data) =>
          res
            .writeHead(status, { ...fresh, 'Content-Type': 'application/json' })
            .end(JSON.stringify(data))
        if (req.method === 'POST' && google.handle(url.pathname, given, json, res)) return
        const [status, body] = answer(url.pathname, given, access)
        res.writeHead(status, {
          ...fresh,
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
  origin = `https://${host[platform]}:${servers[0].address().port}`
  begin()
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
