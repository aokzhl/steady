// What the app talks to: Metro of this worktree and, for account flows, the HTTPS stand.
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'

import { background, mobile, root, run, say, succeeds, until } from './host.mjs'

function freePort() {
  return new Promise((done, fail) => {
    const probe = createServer()
    probe.on('error', fail)
    probe.listen(0, () => {
      const { port } = probe.address()
      probe.close(() => done(port))
    })
  })
}

/**
 * Metro for one platform on a free port; `env` carries the stand addresses into its bundle. With
 * `watch` it sends every edit of the code to the app.
 */
export async function startMetro({ platform, log, env, watch }) {
  const port = await freePort()
  const url = `http://127.0.0.1:${port}`
  const metro = background(
    join(mobile, 'node_modules/.bin/expo'),
    ['start', '--dev-client', '--port', String(port)],
    {
      log,
      cwd: mobile,
      // CI: no reloads, so an edit during the run cannot restart the app in the middle of a flow.
      env: {
        ...process.env,
        ...env,
        CI: watch ? '' : '1',
        EXPO_PUBLIC_STEADY_SMOKE: '1',
        EXPO_PUBLIC_STEADY_STILL: watch ? '' : '1',
      },
    },
  )
  const get = (address, headers) => fetch(address, { headers }).catch(() => null)
  try {
    await until(
      async () => {
        if (!metro.alive()) throw new Error(`Metro не запустился. Лог: ${log}`)
        return (await get(url + '/status'))?.ok
      },
      { timeout: 180_000, failure: `Metro не ответил за 3 минуты. Лог: ${log}` },
    )
  } catch (error) {
    await metro.stop()
    throw error
  }
  say(`${platform}: Metro работает на порту ${port}`)
  return {
    port,
    url,
    /**
     * Builds the bundle ahead of the app, so a broken import fails here with its message. Resolves
     * with its address.
     */
    async bundle() {
      const manifest = await get(url, {
        'expo-platform': platform,
        accept: 'application/expo+json,application/json',
      })
      if (!manifest?.ok) throw new Error(`Metro не отдал манифест. Лог: ${log}`)
      const { url: address } = (await manifest.json()).launchAsset
      const bundle = await get(address)
      const code = await bundle?.text()
      if (!bundle?.ok) {
        const { message } = JSON.parse(code ?? '{}')
        throw new Error(`JS не собирается: ${message ?? 'Metro не ответил'}\nЛог: ${log}`)
      }
      say(`${platform}: JS собран`)
      return address
    },
    stop: metro.stop,
  }
}

async function startDocker() {
  if (await succeeds('docker', ['info'])) return
  say('запускаю Docker')
  // -g keeps Docker Desktop in the background.
  await run('open', ['-g', '-a', 'Docker'])
  await until(() => succeeds('docker', ['info']), {
    timeout: 180_000,
    every: 2000,
    failure: 'Docker не запустился за 3 минуты.',
  })
}

/** An isolated stand of this run: tooling/stand.sh picks its own names and ports. */
export async function startStand({ log }) {
  await startDocker()
  say('поднимаю стенд')
  // The stand lives as long as the command it runs, and this one ends together with its stdin.
  // Its log must not get the whole environment of the shell, which may hold tokens.
  const command = `
    const { env } = process
    const names = Object.keys(env).filter((name) => /^STEADY_|^SSO_DATABASE_URL$/.test(name))
    console.log('STAND ' + JSON.stringify(Object.fromEntries(names.map((name) => [name, env[name]]))))
    process.stdin.resume()`
  const stand = background('bash', ['tooling/stand.sh', 'node', '-e', command], { log })
  let output = ''
  stand.stdout.on('data', (chunk) => (output += chunk))
  let env
  try {
    env = await until(
      () => {
        if (!stand.alive()) throw new Error(`Стенд не поднялся. Лог: ${log}`)
        const line = output.match(/^STAND (.+)\n/m)
        return line && JSON.parse(line[1])
      },
      { timeout: 300_000, failure: `Стенд не поднялся за 5 минут. Лог: ${log}` },
    )
  } catch (error) {
    await stand.stop()
    throw error
  }
  say('стенд готов')
  return {
    ca: env.STEADY_API_CA_FILE,
    /** Mailpit, which gets the letters of sso. */
    mail: env.STEADY_MAIL_ORIGIN,
    /** The stand addresses for the JS bundle. */
    env: {
      EXPO_PUBLIC_STEADY_SSO_ORIGIN: env.STEADY_SSO_ORIGIN,
      EXPO_PUBLIC_STEADY_FOCUS_ORIGIN: env.STEADY_FOCUS_ORIGIN,
      EXPO_PUBLIC_STEADY_SYNC_ORIGIN: env.STEADY_SYNC_ORIGIN,
    },
    /** A fresh account, so a flow never sees the tasks of another one. */
    async createAccount() {
      const email = `smoke-${randomUUID()}@example.test`
      const password = randomUUID()
      const sso = join(root, 'backend/services/sso')
      const id = await run(
        join(sso, '.venv/bin/python'),
        ['-m', 'sso.accounts', '--password-stdin', email],
        {
          cwd: sso,
          env: { ...process.env, ...env, PYTHONPATH: 'src' },
          input: password + '\n',
        },
      )
      return { id: id.trim(), email, password }
    },
    /** Waits until the query answers «t» in the database of Focus; it gets `:'owner'`. */
    async expectInFocus(file, owner) {
      const query = readFileSync(file, 'utf8')
      const psql = ['psql', '-X', '-q', '-t', '-A', '-v', 'ON_ERROR_STOP=1', '-v', 'owner=' + owner]
      await until(
        async () => {
          const answer = await run(
            'docker',
            ['exec', '-i', env.STEADY_POSTGRES_CONTAINER, ...psql, '-U', 'focus', '-d', 'focus'],
            { input: query },
          )
          return answer.trim() === 't'
        },
        { timeout: 30_000, every: 1000, failure: `Focus не получил ожидаемого: ${file}` },
      )
    },
    stop: stand.stop,
  }
}
