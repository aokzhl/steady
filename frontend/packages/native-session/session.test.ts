import assert from 'node:assert/strict'
import test from 'node:test'
import { createNativeSession, EmailNotConfirmed, type SessionState } from '@steady/native-session'

const alice = { id: 'alice', email: 'alice@example.test' }
const password = 'only used at sign-in'
const original = { access_token: 'access-1', refresh_token: 'refresh-1' }
const bob = { id: 'bob', email: 'bob@example.test' }
const bobTokens = { access_token: 'bob-access', refresh_token: 'bob-refresh' }

function memoryVault(tokens: SessionState['tokens'] = null) {
  let state: SessionState = { tokens, pendingRevocations: [] }
  return {
    async read() {
      return structuredClone(state)
    },
    async write(next: SessionState) {
      state = structuredClone(next)
    },
  }
}

const api = {
  async signIn(credentials: { password: string }) {
    return credentials.password === password ? original : null
  },
  async account(access: string) {
    return access === original.access_token ? alice : null
  },
  async refresh(_refresh: string) {
    throw new Error('unexpected refresh')
  },
  async revoke(_refresh: string) {},
}

test('a guest can retry sign-in and reopen the same account with the saved token pair', async () => {
  const vault = memoryVault()
  const session = createNativeSession({ api, vault })
  assert.equal(await session.getAccount(), null)
  assert.equal(await session.signIn({ email: alice.email, password: 'wrong' }), null)
  assert.deepEqual(await session.signIn({ email: alice.email, password }), alice)
  assert.deepEqual(await vault.read(), { tokens: original, pendingRevocations: [] })
  assert.deepEqual(await createNativeSession({ api, vault }).getAccount(), alice)
})

test('an email without its code is told from a wrong password and keeps the current session', async () => {
  const vault = memoryVault(bobTokens)
  const session = createNativeSession({
    vault,
    api: {
      ...api,
      async signIn() {
        throw new EmailNotConfirmed()
      },
    },
  })
  await assert.rejects(session.signIn({ email: alice.email, password }), EmailNotConfirmed)
  assert.deepEqual(await vault.read(), { tokens: bobTokens, pendingRevocations: [] })
})

test('a Focus 401 after sign-in reports a retryable error and retires only the unconfirmed session', async () => {
  const vault = memoryVault(bobTokens)
  const acknowledged = Promise.withResolvers<void>()
  const revoked: string[] = []
  const session = createNativeSession({
    vault,
    api: {
      ...api,
      async account(token) {
        return token === bobTokens.access_token ? bob : null
      },
      async revoke(token) {
        revoked.push(token)
        await acknowledged.promise
      },
    },
  })
  await assert.rejects(session.signIn({ email: alice.email, password }), {
    name: 'Error',
    message: 'Focus пока не подтвердил аккаунт. Повторите попытку.',
  })
  assert.deepEqual(await vault.read(), { tokens: bobTokens, pendingRevocations: ['refresh-1'] })
  assert.deepEqual(await session.getAccount(), bob)
  acknowledged.resolve()
  await session.flushRevocations()
  assert.deepEqual(revoked, ['refresh-1'])
  assert.deepEqual(await vault.read(), { tokens: bobTokens, pendingRevocations: [] })
})

test('a Focus 401 arriving after sign-in is cancelled returns null and retires the issued pair', async () => {
  const vault = memoryVault()
  const checking = Promise.withResolvers<void>()
  const denial = Promise.withResolvers<null>()
  const revoked: string[] = []
  const session = createNativeSession({
    vault,
    api: {
      ...api,
      async account() {
        checking.resolve()
        return denial.promise
      },
      async revoke(token) {
        revoked.push(token)
      },
    },
  })
  const login = session.signIn({ email: alice.email, password })
  await checking.promise
  await session.signOut()
  denial.resolve(null)
  assert.equal(await login, null)
  await session.flushRevocations()
  assert.deepEqual(revoked, ['refresh-1'])
  assert.deepEqual(await vault.read(), { tokens: null, pendingRevocations: [] })
})

test('parallel reads share one exchange, including a late 401 after the replacement is stored', async () => {
  const vault = memoryVault(original)
  const second = { access_token: 'access-2', refresh_token: 'refresh-2' }
  const third = { access_token: 'access-3', refresh_token: 'refresh-3' }
  const expiredReads = [0, 1, 2].map(() => Promise.withResolvers<null>())
  const allReading = Promise.withResolvers<void>()
  const exchangeStarted = Promise.withResolvers<void>()
  const exchange = Promise.withResolvers<typeof second>()
  const used: string[] = []
  let nextRead = 0
  let restarted = false
  const services = {
    ...api,
    async account(token: string) {
      if (token === original.access_token) {
        const read = expiredReads[nextRead++]!
        if (nextRead === 3) allReading.resolve()
        return read.promise
      }
      assert.equal((await vault.read()).tokens?.access_token, token)
      return restarted && token === second.access_token ? null : alice
    },
    async refresh(token: string) {
      used.push(token)
      exchangeStarted.resolve()
      return token === original.refresh_token ? exchange.promise : third
    },
  }
  const session = createNativeSession({ vault, api: services })
  const reads = [session.getAccount(), session.getAccount(), session.getAccount()]
  await allReading.promise
  expiredReads[0]!.resolve(null)
  expiredReads[1]!.resolve(null)
  await exchangeStarted.promise
  exchange.resolve(second)
  assert.deepEqual(await Promise.all(reads.slice(0, 2)), [alice, alice])
  expiredReads[2]!.resolve(null)
  assert.deepEqual(await reads[2], alice)

  restarted = true
  assert.deepEqual(await createNativeSession({ vault, api: services }).getAccount(), alice)
  assert.deepEqual(used, ['refresh-1', 'refresh-2'])
})

test('offline sign-out survives a switch to B, lost acknowledgement and restart', async () => {
  const vault = memoryVault(original)
  const attempted = Promise.withResolvers<void>()
  const lostResponse = Promise.withResolvers<void>()
  const revoked: string[] = []
  let online = false
  const services = {
    ...api,
    async signIn() {
      return bobTokens
    },
    async account(token: string) {
      return token === bobTokens.access_token ? bob : alice
    },
    async revoke(token: string) {
      revoked.push(token)
      attempted.resolve()
      if (!online) await lostResponse.promise
    },
  }
  const session = createNativeSession({ api: services, vault })
  await session.signOut()
  await attempted.promise
  assert.deepEqual(await vault.read(), { tokens: null, pendingRevocations: ['refresh-1'] })
  assert.equal(await session.getAccount(), null)
  assert.deepEqual(await session.signIn({ email: bob.email, password }), bob)
  const attempt = session.flushRevocations()
  lostResponse.reject(new Error('response lost'))
  await assert.rejects(attempt, /response lost/)
  assert.deepEqual(await vault.read(), { tokens: bobTokens, pendingRevocations: ['refresh-1'] })

  online = true
  const restarted = createNativeSession({ api: services, vault })
  assert.deepEqual(await restarted.getAccount(), bob)
  await restarted.flushRevocations()
  assert.deepEqual(revoked, ['refresh-1', 'refresh-1'])
  assert.deepEqual(await vault.read(), { tokens: bobTokens, pendingRevocations: [] })
})

test('focus responses from A cannot reveal A or retry with B after a switch', async () => {
  const vault = memoryVault(original)
  const success = Promise.withResolvers<typeof alice>()
  const denial = Promise.withResolvers<null>()
  const started = Promise.withResolvers<void>()
  let aReads = 0
  let bReads = 0
  const session = createNativeSession({
    vault,
    api: {
      ...api,
      async signIn() {
        return bobTokens
      },
      async account(token) {
        if (token === bobTokens.access_token) {
          bReads++
          return bob
        }
        if (++aReads === 1) return success.promise
        started.resolve()
        return denial.promise
      },
    },
  })
  const reads = [session.getAccount(), session.getAccount()]
  await started.promise
  await session.signOut()
  assert.deepEqual(await session.signIn({ email: bob.email, password }), bob)
  success.resolve(alice)
  denial.resolve(null)
  assert.deepEqual(await Promise.all(reads), [null, null])
  assert.equal(bReads, 1)
})

for (const action of ['sign out', 'sign in to B']) {
  test(`a delayed sign-in cannot restore A after a later ${action}`, async () => {
    const vault = memoryVault()
    const pending = Promise.withResolvers<typeof original>()
    const revoked: string[] = []
    const session = createNativeSession({
      vault,
      api: {
        ...api,
        async signIn({ email }) {
          return email === alice.email ? pending.promise : bobTokens
        },
        async account(token) {
          return token === bobTokens.access_token ? bob : alice
        },
        async revoke(token) {
          revoked.push(token)
        },
      },
    })
    const first = session.signIn({ email: alice.email, password })
    if (action === 'sign out') await session.signOut()
    else assert.deepEqual(await session.signIn({ email: bob.email, password }), bob)
    pending.resolve(original)
    assert.equal(await first, null)
    assert.deepEqual(await session.getAccount(), action === 'sign out' ? null : bob)
    await session.flushRevocations()
    assert.deepEqual(revoked, ['refresh-1'])
  })
}

test('a second Focus 401 can be retried with the saved pair without signing in again', async () => {
  const vault = memoryVault(original)
  const refreshes: string[] = []
  const checked: string[] = []
  const renewed = { access_token: 'access-2', refresh_token: 'refresh-2' }
  let focusRecovered = false
  const session = createNativeSession({
    vault,
    api: {
      ...api,
      async account(token) {
        checked.push(token)
        return focusRecovered && token === renewed.access_token ? alice : null
      },
      async refresh(token) {
        refreshes.push(token)
        return renewed
      },
    },
  })
  await assert.rejects(session.getAccount(), Error)
  assert.deepEqual(await vault.read(), { tokens: renewed, pendingRevocations: [] })

  focusRecovered = true
  assert.deepEqual(await session.getAccount(), alice)
  assert.deepEqual(refreshes, ['refresh-1'])
  assert.deepEqual(checked, ['access-1', 'access-2', 'access-2'])
})

test('a delayed second Focus 401 after sign-out belongs to the previous session', async () => {
  const retryStarted = Promise.withResolvers<void>()
  const denial = Promise.withResolvers<null>()
  const session = createNativeSession({
    vault: memoryVault(original),
    api: {
      ...api,
      async refresh() {
        return { access_token: 'access-2', refresh_token: 'refresh-2' }
      },
      async account(token) {
        if (token === original.access_token) return null
        retryStarted.resolve()
        return denial.promise
      },
    },
  })
  const account = session.getAccount()
  await retryStarted.promise
  await session.signOut()
  denial.resolve(null)
  assert.equal(await account, null)
})

test('sign-out retires A while a refresh is in flight and never replaces B with its response', async () => {
  const vault = memoryVault(original)
  const exchanging = Promise.withResolvers<void>()
  const rotated = Promise.withResolvers<typeof original>()
  const revoked: string[] = []
  const session = createNativeSession({
    vault,
    api: {
      ...api,
      async signIn() {
        return bobTokens
      },
      async account(token) {
        return token === bobTokens.access_token ? bob : null
      },
      async refresh() {
        exchanging.resolve()
        return rotated.promise
      },
      async revoke(token) {
        revoked.push(token)
      },
    },
  })
  const a = session.getAccount()
  await exchanging.promise
  await session.signOut()
  assert.deepEqual(await session.signIn({ email: bob.email, password }), bob)
  rotated.resolve({ access_token: 'late-A', refresh_token: 'rotated-A' })
  assert.equal(await a, null)
  await session.flushRevocations()
  assert.deepEqual(revoked, ['refresh-1'])
  assert.deepEqual(await vault.read(), { tokens: bobTokens, pendingRevocations: [] })
})

test('an undelivered refresh can retry, but a lost rotation response requires sign-in on that device', async () => {
  const phoneVault = memoryVault(original)
  const macVault = memoryVault({ access_token: 'expired', refresh_token: 'mac-1' })
  const renewed = { access_token: 'renewed', refresh_token: 'phone-2' }
  const used: string[] = []
  const services = {
    ...api,
    async account(token: string) {
      return token === 'expired' || token === original.access_token ? null : alice
    },
    async signIn() {
      return { access_token: 'new-login', refresh_token: 'fresh-session' }
    },
    async refresh(token: string) {
      used.push(token)
      if (used.length === 1) throw new Error('request not delivered')
      if (token === original.refresh_token) return renewed
      if (token === 'mac-1') return { access_token: 'mac-access', refresh_token: 'mac-2' }
      if (used.filter((value) => value === 'phone-2').length === 1)
        throw new Error('rotation response lost')
      return null // sso refuses reuse of a consumed token.
    },
  }
  const phone = createNativeSession({ vault: phoneVault, api: services })
  await assert.rejects(phone.getAccount(), /not delivered/)
  assert.deepEqual(await phone.getAccount(), alice)
  const expired = {
    ...services,
    async account(token: string) {
      return token === renewed.access_token ? null : services.account(token)
    },
  }
  const restarted = createNativeSession({ vault: phoneVault, api: expired })
  await assert.rejects(restarted.getAccount(), /response lost/)
  assert.equal(await restarted.getAccount(), null)
  assert.equal((await phoneVault.read()).tokens, null)
  assert.deepEqual(
    await createNativeSession({ vault: macVault, api: services }).getAccount(),
    alice,
  )
  assert.deepEqual(await restarted.signIn({ email: alice.email, password }), alice)
  assert.deepEqual(used, ['refresh-1', 'refresh-1', 'phone-2', 'phone-2', 'mac-1'])
})

test('a failed vault write never sends the unsaved replacement to Focus', async () => {
  const storage = memoryVault(original)
  let first = true
  const checked: string[] = []
  const session = createNativeSession({
    vault: {
      read: storage.read,
      async write(state) {
        if (state.tokens) throw new Error('Keychain unavailable')
        await storage.write(state)
      },
    },
    api: {
      ...api,
      async account(token) {
        checked.push(token)
        return null
      },
      async refresh() {
        if (!first) return null
        first = false
        return { access_token: 'unsaved', refresh_token: 'rotated' }
      },
    },
  })
  await assert.rejects(session.getAccount(), /Keychain unavailable/)
  assert.deepEqual((await storage.read()).tokens, original)
  assert.equal(await session.getAccount(), null)
  assert.deepEqual(checked, ['access-1', 'access-1'])
  assert.equal((await storage.read()).tokens, null)
})

test('an authorized call renews an expired pair once and is dropped after sign-out', async () => {
  const vault = memoryVault(original)
  const renewed = { access_token: 'access-2', refresh_token: 'refresh-2' }
  const refreshes: string[] = []
  const session = createNativeSession({
    vault,
    api: {
      ...api,
      async refresh(token) {
        refreshes.push(token)
        return renewed
      },
    },
  })
  const issued: string[] = []
  const syncToken = (access: string) => {
    issued.push(access)
    return Promise.resolve(access === renewed.access_token ? 'sync-for-' + access : null)
  }
  assert.deepEqual(
    await Promise.all([session.authorized(syncToken), session.authorized(syncToken)]),
    ['sync-for-access-2', 'sync-for-access-2'],
  )
  assert.deepEqual(refreshes, ['refresh-1'])
  assert.deepEqual(await vault.read(), { tokens: renewed, pendingRevocations: [] })

  const late = Promise.withResolvers<string>()
  const pending = session.authorized(() => late.promise)
  await session.signOut()
  late.resolve('sync-for-signed-out')
  assert.equal(await pending, null)
  assert.equal(await session.authorized(syncToken), null)
  assert.deepEqual(issued, ['access-1', 'access-1', 'access-2', 'access-2'])
})
