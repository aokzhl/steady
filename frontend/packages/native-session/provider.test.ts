import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import test from 'node:test'
import { createNativeSession, type SessionState } from '@steady/native-session'
import {
  createProviderApi,
  createProviderSignIn,
  type ProviderAnswer,
  type StartedProvider,
} from '@steady/native-session/provider'

const back = 'app.steady.desktop:/sign-in'
const anna = { id: 'anna', email: 'anna@example.test' }
const annaTokens = { access_token: 'anna-access', refresh_token: 'anna-refresh' }
const google = { access_token: 'google-access', refresh_token: 'google-refresh' }
const challengeOf = (verifier: string) => createHash('sha256').update(verifier).digest('base64url')

type Body = Record<string, string>
type Answer = [status: number, body?: unknown, headers?: Record<string, string>]

/** An app in front of an sso whose answers the test chooses by the end of the path. */
function device(tokens: SessionState['tokens'] = null, kept: StartedProvider | null = null) {
  let state: SessionState = { tokens, pendingRevocations: [] }
  const revoked: string[] = []
  const focus = { isDown: false }
  const session = createNativeSession({
    vault: {
      read: async () => structuredClone(state),
      async write(next) {
        state = structuredClone(next)
      },
    },
    api: {
      signIn: async () => annaTokens,
      async refresh() {
        answers['refresh']?.({})
        return { access_token: 'next-access', refresh_token: 'next-refresh' }
      },
      async account() {
        if (focus.isDown) throw new Error('unavailable')
        return anna
      },
      async revoke(token) {
        revoked.push(token)
      },
    },
  })
  const requests: { path: string; body: Body }[] = []
  const answers: Record<string, (body: Body) => Answer | Promise<Answer>> = {
    '/start': () => [200, { authorization_url: 'https://google.test/auth', expires_in: 900 }],
  }
  const opened: string[] = []
  const heard: [string, ProviderAnswer][] = []
  const secret = { kept }
  const parts = {
    session,
    app: 'mac' as const,
    returnAddress: back,
    openBrowser: async (address: string) => void opened.push(address),
    secret: {
      read: async () => secret.kept,
      write: async (next: StartedProvider | null) => void (secret.kept = next),
    },
    randomBytes: (count: number) => new Uint8Array(randomBytes(count)),
    sha256: async (text: string) => new Uint8Array(createHash('sha256').update(text).digest()),
    onReturn: (purpose: string, answer: ProviderAnswer) => void heard.push([purpose, answer]),
    api: createProviderApi({
      origin: 'https://steady.test/sso',
      async fetch(request) {
        const path = new URL(request.url).pathname.replace('/sso', '')
        const body = request.method === 'GET' ? {} : ((await request.json()) as Body)
        requests.push({ path, body })
        const answer = Object.entries(answers).find(([end]) => path.endsWith(end))?.[1]
        if (!answer) throw new TypeError('fetch failed')
        const [status, data, headers] = await answer(body)
        return new Response(data === undefined ? null : JSON.stringify(data), {
          status,
          headers: { 'Content-Type': 'application/json', ...headers },
        })
      },
    }),
  }
  return {
    ...{ provider: createProviderSignIn(parts), session, requests, answers, opened, heard, secret },
    ...{ revoked, focus },
    vault: () => state,
  }
}
const detail = (name: string) => ({ detail: name })
const signedIn = { outcome: 'signed_in', tokens: google, linked: true }

test('a sign-in returns with a code that only its own secret opens, and enters when it is told to', async () => {
  const { provider, answers, requests, heard, secret, session, vault } = device()
  assert.equal(await provider.start('signIn'), null)
  const { verifier } = secret.kept!
  assert.match(verifier, /^[\w-]{43}$/)
  assert.deepEqual(requests[0], {
    path: '/sign-in/google/start',
    body: { app: 'mac', code_challenge: challengeOf(verifier) },
  })
  answers['/result'] = ({ code, code_verifier }) => {
    assert.deepEqual([code, code_verifier], ['c0de', verifier])
    return [200, signedIn]
  }
  assert.equal(await provider.returned(back + '?code=c0de'), true)
  assert.deepEqual(heard, [['signIn', { step: 'opened', email: anna.email, linked: true }]])
  // Nothing of this device has changed yet: the person may be warned first.
  assert.deepEqual([vault().tokens, secret.kept], [null, null])
  // The page of sso opens the app once more with the same address.
  assert.equal(await provider.returned(back + '?code=c0de'), false)
  assert.deepEqual(await provider.enter(), anna)
  assert.deepEqual(vault(), { tokens: google, pendingRevocations: [] })
  assert.deepEqual(await session.getAccount(), anna)
  assert.equal(heard.length, 1)
})

test('an answer never carries a token, a code or a secret', async () => {
  const { provider, answers, heard, secret } = device()
  await provider.start('signIn')
  const { verifier } = secret.kept!
  answers['/result'] = () => [
    200,
    { outcome: 'account_missing', pending: 'p3nding', email: 'new@gmail.com', expires_in: 1800 },
  ]
  await provider.returned(back + '?code=c0de')
  answers['/sign-in/account'] = ({ pending }) => {
    assert.equal(pending, 'p3nding')
    return [200, { ...signedIn, linked: false }]
  }
  const told = JSON.stringify([heard, await provider.createAccount(), await provider.enter()])
  for (const hidden of [verifier, 'c0de', 'p3nding', google.access_token, google.refresh_token])
    assert.ok(!told.includes(hidden), hidden)
})

test('a return the app has not begun says nothing and leaves the sign-in waiting', async () => {
  const idle = device()
  assert.equal(await idle.provider.returned(back + '?code=c0de'), false)
  const old = device(null, { verifier: 'v', purpose: 'signIn', until: Date.now() - 1 })
  assert.equal(await old.provider.returned(back + '?code=c0de'), false)
  assert.deepEqual([idle.requests, old.requests], [[], []])

  const { provider, answers, heard, secret, requests } = device()
  await provider.start('signIn')
  for (const address of [
    'app.steady.mobile:/sign-in?code=c0de',
    back + '-in?code=c0de',
    back,
    back + '?code=',
    back + '?code=a&code=b',
    back + '?code=%0A',
  ])
    assert.equal(await provider.returned(address), false)
  assert.equal(requests.length, 1)
  answers['/result'] = () => [400, detail('invalid_sign_in')]
  assert.equal(await provider.returned(back + '?code=foreign'), false)
  assert.deepEqual(heard, [])
  assert.ok(secret.kept)
  answers['/result'] = ({ code }) =>
    code === 'c0de' ? [200, signedIn] : [400, detail('invalid_sign_in')]
  // A foreign link that comes just before does not take the place of the real one.
  const returns = [back + '?code=foreign', back + '?code=c0de'].map(provider.returned)
  assert.deepEqual(await Promise.all(returns), [false, true])
  assert.equal(heard.length, 1)
})

test('a return finishes the sign-in of an app that was closed meanwhile', async () => {
  const first = device()
  await first.provider.start('signIn')
  const again = device(null, first.secret.kept)
  again.answers['/result'] = ({ code_verifier }) => {
    assert.equal(code_verifier, first.secret.kept!.verifier)
    return [200, signedIn]
  }
  assert.equal(await again.provider.returned(back + '?code=c0de'), true)
  assert.deepEqual(await again.provider.enter(), anna)
})

test('a return does not take a signed-in person to another account', async () => {
  const { provider, answers, session, heard, requests, secret } = device()
  await provider.start('signIn')
  await session.signIn({ email: anna.email, password: 'x' })
  answers['/result'] = () => [200, signedIn]
  assert.equal(await provider.returned(back + '?code=c0de'), false)
  assert.deepEqual([heard, requests.length, secret.kept], [[], 1, null])
})

test('a cancel leaves nothing behind, and a session that came after it is closed', async () => {
  const { provider, answers, heard, secret, revoked, session, vault } = device()
  await provider.start('signIn')
  const asked = Promise.withResolvers<void>()
  const late = Promise.withResolvers<Answer>()
  answers['/result'] = () => {
    asked.resolve()
    return late.promise
  }
  const returned = provider.returned(back + '?code=c0de')
  await asked.promise
  await provider.cancel()
  late.resolve([200, signedIn])
  await returned
  await session.flushRevocations()
  assert.deepEqual([heard, secret.kept, revoked], [[], null, [google.refresh_token]])
  // So is one that was opened and not entered.
  await provider.start('signIn')
  answers['/result'] = () => [200, signedIn]
  await provider.returned(back + '?code=c0de')
  await provider.cancel()
  await session.flushRevocations()
  assert.equal(revoked.length, 2)
  assert.equal(await provider.enter(), null)
  assert.equal(vault().tokens, null)
})

test('no network, a slow sso and a named refusal are told apart', async () => {
  const { provider, answers, opened, heard, secret } = device()
  const start = answers['/start']!
  delete answers['/start']
  assert.deepEqual(await provider.start('signIn'), { step: 'failed', reason: 'offline' })
  answers['/start'] = () => {
    throw new DOMException('slow', 'TimeoutError')
  }
  assert.deepEqual(await provider.start('signIn'), { step: 'failed', reason: 'failed' })
  answers['/start'] = () => [503, detail('provider_unavailable')]
  assert.deepEqual(await provider.start('signIn'), {
    ...{ step: 'failed', reason: 'provider_unavailable' },
  })
  answers['/start'] = () => [503, detail('Something else')]
  assert.deepEqual(await provider.start('signIn'), { step: 'failed', reason: 'failed' })
  assert.deepEqual(opened, [])

  answers['/start'] = start
  for (const reason of [
    'cancelled',
    'provider_failed',
    'email_unusable',
    'account_has_other_link',
  ]) {
    await provider.start('signIn')
    answers['/result'] = () => [409, detail(reason)]
    await provider.returned(back + '?code=c0de')
    assert.deepEqual(heard.pop(), ['signIn', { step: 'failed', reason }])
    assert.equal(secret.kept, null)
  }
  // The code of a request that never reached sso is still good.
  await provider.start('signIn')
  delete answers['/result']
  await provider.returned(back + '?code=c0de')
  assert.deepEqual(heard.pop(), ['signIn', { step: 'failed', reason: 'offline' }])
  answers['/result'] = () => [200, signedIn]
  assert.equal(await provider.returned(back + '?code=c0de'), true)
})

test('a sign-in whose account Focus has not named is over and can begin again', async () => {
  const { provider, answers, heard, focus, revoked, session } = device()
  await provider.start('signIn')
  answers['/result'] = () => [200, signedIn]
  focus.isDown = true
  await provider.returned(back + '?code=c0de')
  assert.deepEqual(heard.pop(), ['signIn', { step: 'failed', reason: 'account_unconfirmed' }])
  await session.flushRevocations()
  assert.deepEqual(revoked, [google.refresh_token])
  focus.isDown = false
  await provider.start('signIn')
  await provider.returned(back + '?code=c0de')
  assert.equal(heard.pop()![1].step, 'opened')
  // The app quits while the person is asked whether to enter it.
  await provider.close()
  await session.flushRevocations()
  assert.equal(revoked.length, 2)
})

test('a code sso could not look at leaves the sign-in to the real one', async () => {
  const { provider, answers } = device()
  await provider.start('signIn')
  answers['/result'] = () => [500, detail('Internal')]
  assert.equal(await provider.returned(back + '?code=foreign'), true)
  answers['/result'] = () => [200, signedIn]
  assert.equal(await provider.returned(back + '?code=c0de'), true)
  assert.deepEqual(await provider.enter(), anna)
})

test('the code from the letter goes on until it is right', async () => {
  const { provider, answers } = device()
  await provider.start('signIn')
  answers['/result'] = () => [
    200,
    { outcome: 'email_code_required', pending: 'p', email: 'g@mail.test', expires_in: 1800 },
  ]
  await provider.returned(back + '?code=c0de')
  answers['/email-code'] = () => [429, detail('too_many_codes'), { 'Retry-After': '41' }]
  assert.deepEqual(await provider.sendEmailCode(), { step: 'wait', seconds: 41 })
  answers['/email-code'] = () => [503, detail('mail_unavailable')]
  assert.deepEqual(await provider.sendEmailCode(), { step: 'failed', reason: 'mail_unavailable' })
  answers['/email-code'] = () => [202]
  assert.deepEqual(await provider.sendEmailCode(), { step: 'sent' })
  answers['/confirmation'] = () => [400, detail('wrong_code')]
  assert.deepEqual(await provider.confirmEmail('000000'), { step: 'failed', reason: 'wrong_code' })
  answers['/confirmation'] = () => [
    200,
    { outcome: 'account_missing', pending: 'p', email: 'g@mail.test', expires_in: 1700 },
  ]
  assert.deepEqual(await provider.confirmEmail('123456'), {
    ...{ step: 'accountMissing', email: 'g@mail.test' },
  })
})

test('«Войти в существующий» links the chosen Google once the device is in the account', async () => {
  const { provider, answers, session, requests } = device()
  await provider.start('signIn')
  answers['/result'] = () => [
    200,
    { outcome: 'account_missing', pending: 'p', email: 'g@gmail.com', expires_in: 1800 },
  ]
  await provider.returned(back + '?code=c0de')
  await session.signIn({ email: anna.email, password: 'x' })
  answers['/account/sign-in-methods'] = () => [204]
  assert.deepEqual(await provider.linkPending(), { step: 'linked' })
  assert.deepEqual(requests.at(-1)!.body, {
    ...{ pending: 'p', refresh_token: annaTokens.refresh_token },
  })
  assert.deepEqual(await provider.linkPending(), { step: 'failed', reason: 'invalid_sign_in' })
})

test('a request with the refresh token and a renewal of the session take turns', async () => {
  const { provider, answers, session, requests } = device(annaTokens)
  const order: string[] = []
  const unlinking = Promise.withResolvers<Answer>()
  const asked = Promise.withResolvers<void>()
  answers['/removal'] = ({ refresh_token }) => {
    order.push('unlink ' + refresh_token)
    asked.resolve()
    return unlinking.promise
  }
  answers['refresh'] = () => {
    order.push('renew')
    return [200]
  }
  const unlinked = provider.unlink()
  await asked.promise
  // The access token is refused meanwhile, so the session has to be renewed.
  const renewed = session.authorized(async (access) => (access === 'next-access' ? access : null))
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(order, ['unlink anna-refresh'])
  unlinking.resolve([204])
  assert.deepEqual(await unlinked, { step: 'done' })
  assert.equal(await renewed, 'next-access')
  answers['/removal'] = () => [409, detail('last_sign_in_method')]
  assert.deepEqual(await provider.unlink(), { step: 'failed', reason: 'last_sign_in_method' })
  assert.deepEqual(order, ['unlink anna-refresh', 'renew'])
  assert.equal(requests.at(-1)!.body['refresh_token'], 'next-refresh')
})

test('a session sso has closed waits for a new sign-in after the first request that says so', async () => {
  const { provider, answers, session, vault } = device(annaTokens)
  answers['/sign-in-methods/google/start'] = () => [401, detail('session_ended')]
  delete answers['/start']
  assert.deepEqual(await provider.start('link'), { step: 'failed', reason: 'session_ended' })
  assert.deepEqual(vault(), { tokens: null, pendingRevocations: [] })
  assert.equal(await session.getAccount(), null)
})

test('the ways to sign in are read, and a password is set for this session to stay', async () => {
  const { provider, answers, requests } = device(annaTokens)
  answers['/account/sign-in-methods'] = () => [
    200,
    {
      email: anna.email,
      methods: [
        { kind: 'google', email: 'a@gmail.com' },
        { kind: 'apple', email: null },
      ],
    },
  ]
  assert.deepEqual(await provider.readMethods(), {
    ...{ step: 'read', email: anna.email, google: { email: 'a@gmail.com' }, password: false },
  })
  const entry = { email: anna.email, code: '123456', password: 'long enough' }
  answers['/confirmation'] = () => [204]
  assert.deepEqual(await provider.setPassword(entry), { step: 'done' })
  assert.deepEqual(requests.at(-1), {
    path: '/password-resets/confirmation',
    body: { ...entry, refresh_token: annaTokens.refresh_token },
  })
  answers['/confirmation'] = () => [400, detail('Wrong or expired code')]
  assert.deepEqual(await provider.setPassword(entry), { step: 'failed', reason: 'wrong_code' })
})
