import { autorun } from 'mobx'
import { expect, test, vi } from 'vitest'

import {
  getAccountContext,
  importGuest,
  readGuestImportOffer,
  readUnsentTaskChanges,
  signIn,
  type AccountContext,
} from '@/shared/api'
import { currentAccount } from './current-account'

vi.mock('@/shared/api', () => ({
  getAccountContext: vi.fn(),
  importGuest: vi.fn(),
  readGuestImportOffer: vi.fn(async () => null),
  readUnsentTaskChanges: vi.fn(),
  signIn: vi.fn(),
}))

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

test('a sign-in asked for elsewhere in the window looks whether sso has closed the session', async () => {
  const account = { id: 'account-a', email: 'a@example.test' }
  vi.mocked(getAccountContext).mockResolvedValue({ kind: 'signedIn', account, scope: 'scope-a' })
  await currentAccount.refresh()
  const lapsed = { kind: 'signInRequired', account, scope: 'scope-a' } as const
  vi.mocked(getAccountContext).mockResolvedValue(lapsed)
  currentAccount.askSignIn(true)
  expect(currentAccount.signInAsked).toBe(true)
  await expect.poll(() => currentAccount.state).toEqual(lapsed)
  currentAccount.askSignIn(false)
  expect(currentAccount.signInAsked).toBe(false)
})

test('signing in to another account from a closed session first warns that its changes stay', async () => {
  const accountA = { id: 'account-a', email: 'a@example.test' }
  const accountB = { id: 'account-b', email: 'b@example.test' }
  const lapsed = { kind: 'signInRequired', account: accountA, scope: 'scope-a' } as const
  const warning =
    'Изменения задач ещё не отправлены. Они сохранены на этом устройстве и будут отправлены, ' +
    'когда вы снова войдёте в аккаунт a@example.test.'
  vi.mocked(getAccountContext).mockResolvedValue(lapsed)
  vi.mocked(readUnsentTaskChanges).mockReset().mockResolvedValue(1)
  vi.mocked(signIn).mockReset()
  await currentAccount.refresh()

  // Signing in to A again keeps its changes going: nothing to tell, nothing to count.
  expect(await currentAccount.signInWarning(' A@Example.test ')).toBeNull()
  expect(readUnsentTaskChanges).not.toHaveBeenCalled()
  // Another account leaves them behind; a cancel stays in A, whose session waits.
  expect(await currentAccount.signInWarning(accountB.email)).toBe(warning)
  expect(signIn).not.toHaveBeenCalled()
  expect(currentAccount.state).toEqual(lapsed)
  vi.mocked(readUnsentTaskChanges).mockRejectedValueOnce(new Error('IPC closed'))
  expect(await currentAccount.signInWarning(accountB.email)).toBe(warning)
  vi.mocked(readUnsentTaskChanges).mockResolvedValueOnce(0)
  expect(await currentAccount.signInWarning(accountB.email)).toBeNull()

  // A confirmed warning signs in to B.
  const signedIn = { kind: 'signedIn', account: accountB, scope: 'scope-b' } as const
  vi.mocked(signIn).mockResolvedValue(accountB)
  vi.mocked(getAccountContext).mockResolvedValue(signedIn)
  expect(await currentAccount.signIn({ email: accountB.email, password: 'test' })).toBe('signedIn')
  expect(currentAccount.state).toEqual(signedIn)
  // A signed-in account has no closed session to leave.
  expect(await currentAccount.signInWarning(accountA.email)).toBeNull()
})

test('a guest who signs in is offered to move, every time and nobody else', async () => {
  const account = { id: 'account-a', email: 'a@example.test' }
  const guest = { kind: 'guest', scope: 'guest' } as const
  const signedIn = { kind: 'signedIn', account, scope: 'scope-a' } as const
  const offer = { tasks: 2, results: 0, settings: false }
  const password = { email: account.email, password: 'test' }
  vi.mocked(signIn).mockReset().mockResolvedValue(account)
  vi.mocked(readGuestImportOffer).mockReset().mockResolvedValue(offer)
  const enter = async (from: AccountContext) => {
    vi.mocked(getAccountContext).mockReset().mockResolvedValueOnce(from).mockResolvedValue(signedIn)
    await currentAccount.refresh()
    return currentAccount.signIn(password)
  }
  expect(await enter(guest)).toBe('signedIn')
  expect(readGuestImportOffer).toHaveBeenCalledExactlyOnceWith('scope-a')
  expect(currentAccount.guestImport).toEqual(offer)
  currentAccount.leaveGuestData()
  expect(currentAccount.guestImport).toBeNull()
  // The next sign-in of the guest offers it again.
  await enter(guest)
  expect(currentAccount.guestImport).toEqual(offer)

  // It stays for a repeat until everything has moved.
  vi.mocked(importGuest).mockRejectedValueOnce(new Error('disk I/O error'))
  await expect(currentAccount.importGuestData()).rejects.toThrow()
  expect(currentAccount.guestImport).toEqual(offer)
  vi.mocked(importGuest).mockResolvedValueOnce()
  await currentAccount.importGuestData()
  expect(importGuest).toHaveBeenLastCalledWith('scope-a')
  expect(currentAccount.guestImport).toBeNull()

  // The same account signing in again was not a guest.
  vi.mocked(readGuestImportOffer).mockClear()
  await enter({ kind: 'signInRequired', account, scope: 'scope-a' })
  expect(readGuestImportOffer).not.toHaveBeenCalled()

  // An offer that cannot be read leaves everything with the guest and does not fail the sign-in.
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.mocked(readGuestImportOffer).mockRejectedValueOnce(new Error('database is locked'))
  expect(await enter(guest)).toBe('signedIn')
  expect(currentAccount.guestImport).toBeNull()
  logged.mockRestore()
})
