import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { readFile } from 'node:fs/promises'
import { createServer } from 'node:https'
import { join } from 'node:path'

// Control Focus 401s and sso delivery independently, without changing production token lifetimes.
export async function startSessionFixture(directory) {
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
  const tokensByAccess = new Map()
  const tokensByRefresh = new Map()
  const refreshes = []
  const logoutAttempts = []
  const revoked = []
  let canRevoke = false
  let canSignIn = true
  let canRefresh = true

  function issue(account) {
    const tokens = { access_token: randomUUID(), refresh_token: randomUUID() }
    tokensByAccess.set(tokens.access_token, account)
    tokensByRefresh.set(tokens.refresh_token, account)
    return tokens
  }

  const server = createServer(
    { cert: await readFile(cert), key: await readFile(key) },
    async (req, res) => {
      function json(status, data) {
        res.writeHead(status, { 'Content-Type': 'application/json' }).end(JSON.stringify(data))
      }
      if (req.method === 'GET') {
        if (req.url.endsWith('/health/ready')) return json(200, { status: 'ready' })
        if (req.url !== '/focus/account') return json(404, {})
        const owner = tokensByAccess.get(req.headers.authorization?.replace(/^Bearer /, ''))
        return owner ? json(200, owner) : json(401, {})
      }
      if (req.method !== 'POST') return json(405, {})
      let input = ''
      for await (const chunk of req) input += chunk
      const body = JSON.parse(input)
      if (req.url === '/sso/sessions') {
        if (!canSignIn) return json(503, {})
        const owner = accounts.find((account) => account.email === body.email)
        return owner && body.password === password ? json(200, issue(owner)) : json(401, {})
      }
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
      STEADY_TEST_EMAIL: accounts[0].email,
      STEADY_TEST_ACCOUNT_ID: accounts[0].id,
      STEADY_TEST_PASSWORD: password,
    },
    accounts,
    refreshes,
    logoutAttempts,
    revoked,
    expireAccess() {
      tokensByAccess.clear()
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
    refreshFor(owner) {
      return [...tokensByRefresh].find(([, account]) => account.id === owner.id)?.[0]
    },
    close() {
      server.closeAllConnections()
      server.close()
    },
  }
}
