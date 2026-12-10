import { expect, test } from 'vitest'

import { syncCredentials } from './service/sync-credentials.ts'

const accountA = 'ead06aae-43ad-4178-96e7-9e83d159c4a0'
const accountB = '01e5e0dc-b55f-4281-a7cd-7974a4b8fa78'
const endpoint = 'https://steady.test/sync'

function tokenFor(sub: string) {
  const part = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url')
  return [part({ alg: 'RS256' }), part({ sub, aud: 'steady-sync' }), 'signature'].join('.')
}

test('an account space accepts only a sync token issued for its own account', async () => {
  const issued = { token: tokenFor(accountA), expires_in: 600 }
  let current: typeof issued | null = issued
  const credentials = syncCredentials({
    owner: accountA,
    endpoint,
    issueSyncToken: async () => current,
  })
  const before = Date.now()
  const accepted = await credentials()
  expect(accepted).toMatchObject({ endpoint, token: issued.token })
  expect(accepted!.expiresAt!.getTime()).toBeGreaterThanOrEqual(before + 600_000)

  current = { token: tokenFor(accountB), expires_in: 600 }
  expect(await credentials()).toBeNull()
  current = null
  expect(await credentials()).toBeNull()
})

test('a sync token is never sent to a sync service without HTTPS', async () => {
  const credentials = syncCredentials({
    owner: accountA,
    endpoint: 'http://127.0.0.1:8003',
    issueSyncToken: async () => ({ token: tokenFor(accountA), expires_in: 600 }),
  })
  await expect(credentials()).rejects.toThrow('HTTPS')
})
