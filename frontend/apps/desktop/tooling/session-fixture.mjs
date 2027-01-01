import { execFileSync } from 'node:child_process'
import { randomInt, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:https'
import { join } from 'node:path'
import { createGoogleFixture } from '../../../tooling/google-fixture.mjs'

// Control Focus 401s and sso delivery independently, without changing production token lifetimes. `assistant` is
// the service of the Assistant for its checks, see `assistant-fixture.mjs`.
export async function startSessionFixture(directory, { assistant = null } = {}) {
  const cert = join(directory, 'ca.pem')
  const key = join(directory, 'key.pem')
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '1',
      '-subj',
      '/CN=Steady fixture',
      '-addext',
      'subjectAltName=IP:127.0.0.1',
      '-keyout',
      key,
      '-out',
      cert,
    ],
    { stdio: 'ignore' },
  )
  const accounts = ['a', 'b'].map((name) => ({ id: randomUUID(), email: name + '@example.test' }))
  const password = randomUUID()
  // What sso knows of an email: its password, and whether its code has been entered.
  const logins = new Map(accounts.map(({ email }) => [email, { password, confirmed: true }]))
  const codes = new Map()
  const letters = []
  const tokensByAccess = new Map()
  const tokensByRefresh = new Map()
  /** The ids of the accounts by their tokens for the Assistant. */
  const assistantTokens = new Map()
  const refreshes = []
  const logoutAttempts = []
  const revoked = []
  let canRevoke = false
  let canSignIn = true
  let canRefresh = true
  let canMail = true
  let hourlyWait = 0
  let losesAnswer = false

  function issue(account) {
    const tokens = { access_token: randomUUID(), refresh_token: randomUUID() }
    tokensByAccess.set(tokens.access_token, account)
    tokensByRefresh.set(tokens.refresh_token, account)
    return tokens
  }

  /** Closes the sessions of an account but the one of `kept`. */
  function closeOthers(owner, kept) {
    for (const [token, account] of tokensByRefresh)
      if (account.id === owner.id && token !== kept) tokensByRefresh.delete(token)
  }
  const google = createGoogleFixture({
    ...{ accounts, logins, letters, issue, closeOthers },
    ownerOf: (token) => tokensByRefresh.get(token),
    // No browser opens it there.
    page: 'https://accounts.google.test/auth',
    returnAddress: 'app.steady.desktop:/sign-in',
  })

  /** Answers a request for a code like sso: the same for a known and an unknown email. */
  function requestCode(purpose, email, res) {
    if (!canMail) return res.writeHead(503).end('{}')
    const previous = codes.get(purpose + email)
    const wait = previous ? Math.ceil((previous.sentAt + 60_000 - Date.now()) / 1000) : 0
    const retryAfter = Math.max(wait, hourlyWait)
    if (retryAfter > 0) return res.writeHead(429, { 'Retry-After': retryAfter }).end('{}')
    const code = String(randomInt(1_000_000)).padStart(6, '0')
    codes.set(purpose + email, { code, attempts: 0, sentAt: Date.now() })
    if (logins.has(email) || accounts.some((account) => account.email === email))
      letters.push({ purpose, email, code })
    res.writeHead(202).end()
  }

  /** Ends the wait and the attempts of a code when it is right. */
  function redeemCode(purpose, { email, code, password: chosen, refresh_token: kept }, res) {
    const sent = codes.get(purpose + email)
    if (sent?.attempts >= 5) return res.writeHead(429).end('{}')
    if (!sent || sent.code !== code) {
      if (sent) sent.attempts += 1
      return res.writeHead(400).end('{}')
    }
    codes.delete(purpose + email)
    logins.set(email, { password: chosen, confirmed: true })
    let owner = accounts.find((account) => account.email === email)
    if (!owner) accounts.push((owner = { id: randomUUID(), email }))
    // From the settings the device that asks stays signed in.
    closeOthers(owner, kept)
    if (losesAnswer) {
      losesAnswer = false
      return res.destroy()
    }
    res.writeHead(204).end()
  }

  const server = createServer(
    { cert: await readFile(cert), key: await readFile(key) },
    async (req, res) => {
      function json(status, data) {
        res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(data))
      }
      const token = req.headers.authorization?.replace(/^Bearer /, '')
      if (assistant && req.url.startsWith('/assistant/')) {
        // Neither the token of Focus nor any other opens it.
        if (!assistantTokens.has(token)) return json(401, {})
        let input = ''
        for await (const chunk of req) input += chunk
        const url = new URL(req.url.slice('/assistant'.length), 'https://steady.test')
        const account = assistantTokens.get(token)
        return assistant.handle(req, res, { account, url, body: input ? JSON.parse(input) : null })
      }
      if (req.method === 'GET') {
        if (req.url.endsWith('/health/ready')) return json(200, { status: 'ready' })
        if (req.url === '/sso/account/sign-in-methods') {
          const account = tokensByAccess.get(token)
          return account ? json(200, google.methodsOf(account)) : json(401, {})
        }
        if (req.url !== '/focus/account') return json(404, {})
        const owner = tokensByAccess.get(token)
        return owner ? json(200, owner) : json(401, {})
      }
      if (req.method !== 'POST') return json(405, {})
      if (req.url === '/sso/assistant-tokens') {
        if (!tokensByAccess.has(token)) return json(401, {})
        const issued = 'assistant-' + randomUUID()
        assistantTokens.set(issued, tokensByAccess.get(token).id)
        return json(200, { token: issued, expires_in: 600 })
      }
      let input = ''
      for await (const chunk of req) input += chunk
      const body = JSON.parse(input)
      if (google.handle(req.url.replace('/sso', ''), body, json, res)) return
      if (req.url === '/sso/sessions') {
        if (!canSignIn) return json(503, {})
        const login = logins.get(body.email)
        if (login?.password !== body.password) return json(401, {})
        if (!login.confirmed) return json(403, { detail: 'email_not_confirmed' })
        return json(200, issue(accounts.find((account) => account.email === body.email)))
      }
      if (req.url === '/sso/accounts') {
        if (!logins.get(body.email)?.confirmed)
          logins.set(body.email, { password: body.password, confirmed: false })
        return requestCode('confirm', body.email, res)
      }
      if (req.url === '/sso/accounts/confirmation/code')
        return requestCode('confirm', body.email, res)
      if (req.url === '/sso/accounts/confirmation') return redeemCode('confirm', body, res)
      if (req.url === '/sso/password-resets') return requestCode('reset', body.email, res)
      if (req.url === '/sso/password-resets/confirmation') return redeemCode('reset', body, res)
      if (req.url === '/sso/sessions/refresh') {
        if (!canRefresh) return json(503, {})
        refreshes.push(body.refresh_token)
        const owner = tokensByRefresh.get(body.refresh_token)
        tokensByRefresh.delete(body.refresh_token)
        return owner ? json(200, issue(owner)) : json(401, {})
      }
      if (req.url === '/sso/sessions/logout') {
        logoutAttempts.push(body.refresh_token)
        if (!canRevoke) return json(503, {})
        revoked.push(body.refresh_token)
        tokensByRefresh.delete(body.refresh_token)
        return res.writeHead(204).end()
      }
      json(404, {})
    },
  )
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const base = 'https://127.0.0.1:' + server.address().port
  return {
    env: {
      STEADY_API_CA_FILE: cert,
      STEADY_SSO_ORIGIN: base + '/sso',
      STEADY_FOCUS_ORIGIN: base + '/focus',
      // Nothing answers there: these checks are not about synchronisation.
      STEADY_SYNC_ORIGIN: 'http://127.0.0.1:8003',
      ...(assistant ? { STEADY_ASSISTANT_ORIGIN: base + '/assistant' } : {}),
      STEADY_TEST_EMAIL: accounts[0].email,
      STEADY_TEST_ACCOUNT_ID: accounts[0].id,
      STEADY_TEST_PASSWORD: password,
    },
    accounts,
    google,
    refreshes,
    logoutAttempts,
    revoked,
    expireAccess() {
      tokensByAccess.clear()
    },
    /** Closes every session, as a password reset on another device does. */
    closeSessions() {
      tokensByAccess.clear()
      tokensByRefresh.clear()
      assistantTokens.clear()
    },
    acceptRevocations(accept) {
      canRevoke = accept
    },
    acceptSignIn(accept) {
      canSignIn = accept
    },
    acceptRefresh(accept) {
      canRefresh = accept
    },
    acceptMail(accept) {
      canMail = accept
    },
    /** Refuses codes for this many seconds, as after five of them within an hour. */
    limitCodes(seconds) {
      hourlyWait = seconds
    },
    /** Loses the answer to the next code sso accepts. */
    loseNextAnswer() {
      losesAnswer = true
    },
    /** Passes the minute sso makes the next code wait. */
    passMinute() {
      for (const sent of codes.values()) sent.sentAt -= 60_000
    },
    /** The code of the last letter to `email`; undefined when none came. */
    lastCode(purpose, email) {
      return letters.findLast((letter) => letter.purpose === purpose && letter.email === email)
        ?.code
    },
    refreshFor(owner) {
      return [...tokensByRefresh].find(([, account]) => account.id === owner.id)?.[0]
    },
    close() {
      server.closeAllConnections()
      server.close()
    },
  }
}
