import { autorun } from 'mobx'
import { expect, test, vi } from 'vitest'

import { getAccount, signIn } from '@/shared/api'
import { currentAccount } from './current-account'

vi.mock('@/shared/api', () => ({ getAccount: vi.fn(), signIn: vi.fn() }))

test('observers keep the signed-in account when an earlier guest check finishes', async () => {
  const account = { id: 'account-a', email: 'a@example.test' }
  let finishGuestCheck!: (account: null) => void
  vi.mocked(getAccount).mockReturnValue(
    new Promise<null>((resolve) => {
      finishGuestCheck = resolve
    }),
  )
  vi.mocked(signIn).mockResolvedValue(account)
  const emails: string[] = []
  const stop = autorun(() => {
    const state = currentAccount.state
    if (state.kind === 'signedIn') emails.push(state.account.email)
  })
  try {
    const checking = currentAccount.refresh()
    await currentAccount.signIn({ email: account.email, password: 'test' })
    finishGuestCheck(null)
    await checking
    expect(emails).toEqual([account.email])
    expect(currentAccount.state).toEqual({ kind: 'signedIn', account })
  } finally {
    stop()
  }
})
