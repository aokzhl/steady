import { autorun } from 'mobx'
import { expect, test, vi } from 'vitest'

import { getAccountContext, signIn, type AccountContext } from '@/shared/api'
import { currentAccount } from './current-account'

vi.mock('@/shared/api', () => ({ getAccountContext: vi.fn(), signIn: vi.fn() }))

test('observers keep the signed-in account when an earlier guest check finishes', async () => {
  const account = { id: 'account-a', email: 'a@example.test' }
  let finishGuestCheck!: (context: AccountContext) => void
  const signedIn = { kind: 'signedIn', account, scope: 'account-a-session' } as const
  vi.mocked(getAccountContext)
    .mockReturnValueOnce(
      new Promise<AccountContext>((resolve) => {
        finishGuestCheck = resolve
      }),
    )
    .mockResolvedValue(signedIn)
  vi.mocked(signIn).mockResolvedValue(account)
  const emails: string[] = []
  const stop = autorun(() => {
    const state = currentAccount.state
    if (state.kind === 'signedIn') emails.push(state.account.email)
  })
  try {
    const checking = currentAccount.refresh()
    await currentAccount.signIn({ email: account.email, password: 'test' })
    finishGuestCheck({ kind: 'guest', scope: 'guest-session' })
    await checking
    expect(emails).toEqual([account.email])
    expect(currentAccount.state).toEqual(signedIn)
  } finally {
    stop()
  }
})

test('a failed context IPC hides the last account and its workspace', async () => {
  const signedIn = {
    kind: 'signedIn',
    scope: 'scope-a',
    account: { id: 'a', email: 'a@example.test' },
  } as const
  vi.mocked(getAccountContext)
    .mockResolvedValueOnce(signedIn)
    .mockRejectedValueOnce(new Error('IPC closed'))
  await currentAccount.refresh()
  expect(currentAccount.state).toEqual(signedIn)
  await currentAccount.refresh()
  expect(currentAccount.state).toEqual({ kind: 'unavailable', account: null, scope: null })
})

test('a failed sign-in preserves the verified guest workspace', async () => {
  const guest = { kind: 'guest', scope: 'guest-session' } as const
  vi.mocked(getAccountContext).mockResolvedValue(guest)
  vi.mocked(signIn).mockRejectedValueOnce(new Error('sso unavailable'))
  await currentAccount.refresh()
  await expect(
    currentAccount.signIn({ email: 'a@example.test', password: 'test' }),
  ).rejects.toThrow()
  expect(currentAccount.state).toEqual(guest)
})
