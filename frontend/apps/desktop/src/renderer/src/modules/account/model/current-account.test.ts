import { autorun } from 'mobx'
import { expect, test, vi } from 'vitest'

import {
  getAccountContext,
  googleApi,
  importGuest,
  leaveGuest,
  readGuestImport,
  readUnsentTaskChanges,
  signIn,
  type AccountContext,
} from '@/shared/api'
import { currentAccount } from './current-account'

vi.mock('@/shared/api', () => ({
  getAccountContext: vi.fn(),
  googleApi: { enter: vi.fn() },
  importGuest: vi.fn(),
  leaveGuest: vi.fn(),
  readGuestImport: vi.fn(async () => null),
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
    'Изменения ещё не отправлены. Они сохранены на этом устройстве и будут отправлены, ' +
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

const account = { id: 'account-a', email: 'a@example.test' }
const guest = { kind: 'guest', scope: 'guest' } as const
const offer = { tasks: 2, deleted: 0, projects: 0, labels: 0, results: 0, settings: false }
const contextOf = (kind: 'signedIn' | 'signInRequired' | 'unavailable') =>
  ({ kind, account, scope: 'scope-a' }) as AccountContext
const see = async (context: AccountContext) => {
  vi.mocked(getAccountContext).mockReset().mockResolvedValue(context)
  await currentAccount.refresh()
}
/** Signs in from the guest; the account is `context` then. */
async function enter(context = contextOf('signedIn')) {
  await see(guest)
  vi.mocked(signIn).mockReset().mockResolvedValue(account)
  vi.mocked(getAccountContext).mockResolvedValue(context)
  const answer = await currentAccount.signIn({ email: account.email, password: 'test' })
  // The sign-in does not wait for what the guest has.
  if (context.kind === 'signedIn') await vi.waitFor(() => expect(step()).not.toBeNull())
  return answer
}
const step = () => currentAccount.guestImport?.step ?? null

test('a guest who signs in is offered to move, every time and nobody else', async () => {
  vi.mocked(readGuestImport).mockReset().mockResolvedValue({ begun: null, offer })
  expect(await enter()).toBe('signedIn')
  expect(readGuestImport).toHaveBeenCalledExactlyOnceWith('scope-a')
  expect(currentAccount.guestImport).toEqual({ step: 'asks', begun: null, offer })
  await currentAccount.leaveGuestData()
  expect(step()).toBeNull()
  // Nothing was agreed to, so there is nothing to take back.
  expect(leaveGuest).not.toHaveBeenCalled()
  // The next sign-in of the guest offers it again.
  await enter()
  expect(step()).toBe('asks')
  vi.mocked(importGuest).mockReset().mockResolvedValueOnce()
  await currentAccount.importGuestData()
  expect(importGuest).toHaveBeenCalledExactlyOnceWith('scope-a')
  expect(step()).toBeNull()

  // The same account opened anew was not a guest.
  await see(guest)
  await see(contextOf('signInRequired'))
  await vi.waitFor(() => expect(readGuestImport).toHaveBeenCalledTimes(3))
  expect(step()).toBeNull()
})

test('the account read again meanwhile does not ask twice', async () => {
  const answers: ((status: { begun: null; offer: typeof offer }) => void)[] = []
  vi.mocked(readGuestImport)
    .mockReset()
    .mockImplementation(() => new Promise((resolve) => answers.push(resolve)))
  const entering = enter()
  await vi.waitFor(() => expect(answers).toHaveLength(1))
  await currentAccount.refresh()
  for (const answer of answers) answer({ begun: null, offer })
  await entering
  expect(answers).toHaveLength(1)
  expect(step()).toBe('asks')
  await currentAccount.leaveGuestData()
  await currentAccount.refresh()
  expect(step()).toBeNull()
})

test('the offer waits until Focus has confirmed the account', async () => {
  vi.mocked(readGuestImport).mockReset().mockResolvedValue({ begun: null, offer })
  await enter(contextOf('unavailable'))
  expect(step()).toBeNull()
  await see(contextOf('signedIn'))
  await vi.waitFor(() => expect(step()).toBe('asks'))
  await currentAccount.leaveGuestData()
})

test('a move that was agreed to goes on by itself as the account opens', async () => {
  let end!: () => void
  vi.mocked(importGuest)
    .mockReset()
    .mockReturnValueOnce(new Promise((resolve) => (end = resolve)))
  vi.mocked(readGuestImport).mockReset().mockResolvedValue({ begun: 'agreed', offer })
  await see(guest)
  await see(contextOf('unavailable'))
  await vi.waitFor(() => expect(step()).toBe('moving'))
  end()
  await vi.waitFor(() => expect(step()).toBeNull())
})

test('a failure says what is left to choose, and leaving takes the consent back', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.mocked(readGuestImport).mockReset().mockResolvedValueOnce({ begun: null, offer })
  await enter()
  vi.mocked(importGuest).mockReset().mockRejectedValue(new Error('disk I/O error'))
  // Before the account has it, it may still stay with the guest.
  vi.mocked(readGuestImport).mockResolvedValueOnce({ begun: 'agreed', offer })
  await currentAccount.importGuestData()
  expect(currentAccount.guestImport).toMatchObject({ step: 'failed', begun: 'agreed' })
  vi.mocked(leaveGuest).mockReset().mockRejectedValueOnce(new Error('database is locked'))
  await currentAccount.leaveGuestData()
  expect(currentAccount.guestImport).toMatchObject({ step: 'failed', notLeft: true })
  // Once it has, only the end of it is left.
  vi.mocked(readGuestImport).mockResolvedValueOnce({ begun: 'taken', offer })
  await currentAccount.importGuestData()
  expect(currentAccount.guestImport).toMatchObject({ step: 'failed', begun: 'taken' })
  vi.mocked(leaveGuest).mockReset()
  await currentAccount.leaveGuestData()
  expect(leaveGuest).not.toHaveBeenCalled()
  expect(step()).toBeNull()

  // What cannot be read is told as well, and the repeat reads it anew.
  vi.mocked(readGuestImport).mockRejectedValueOnce(new Error('database is locked'))
  expect(await enter()).toBe('signedIn')
  expect(step()).toBe('unread')
  vi.mocked(readGuestImport).mockResolvedValueOnce({ begun: null, offer })
  await currentAccount.importGuestData()
  expect(step()).toBe('asks')
  await currentAccount.leaveGuestData()
  logged.mockRestore()
})

test('the dialog can always be closed, and closing it takes no consent back', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.mocked(readGuestImport).mockReset().mockResolvedValueOnce({ begun: null, offer })
  await enter()
  vi.mocked(importGuest).mockReset().mockRejectedValueOnce(new Error('disk I/O error'))
  vi.mocked(readGuestImport).mockResolvedValueOnce({ begun: 'agreed', offer })
  await currentAccount.importGuestData()
  vi.mocked(leaveGuest).mockReset().mockRejectedValue(new Error('disk I/O error'))
  await currentAccount.leaveGuestData()
  currentAccount.closeGuestImport()
  expect(step()).toBeNull()
  // A failure that comes after says nothing to nobody.
  await currentAccount.leaveGuestData()
  expect(step()).toBeNull()
  logged.mockRestore()
})

test('a file of a guest that cannot be read is told only to whom it concerns', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  const kept = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => kept.set(key, value),
    removeItem: (key: string) => kept.delete(key),
  })
  const launch = async () => {
    await see(guest)
    vi.mocked(readGuestImport).mockReset().mockRejectedValue(new Error('file is not a database'))
    await see(contextOf('signedIn'))
    await vi.waitFor(() => expect(readGuestImport).toHaveBeenCalled())
    await currentAccount.refresh()
  }
  // Nobody asked for anything.
  await launch()
  expect(step()).toBeNull()
  // A move was begun and has not ended.
  vi.mocked(readGuestImport).mockReset().mockResolvedValueOnce({ begun: null, offer })
  await enter()
  vi.mocked(importGuest).mockReset().mockRejectedValueOnce(new Error('disk I/O error'))
  vi.mocked(readGuestImport).mockResolvedValueOnce({ begun: 'agreed', offer })
  await currentAccount.importGuestData()
  await launch()
  await vi.waitFor(() => expect(step()).toBe('unread'))
  currentAccount.closeGuestImport()
  // Once it has ended there is nothing to tell again.
  vi.mocked(readGuestImport).mockReset().mockResolvedValue({ begun: 'agreed', offer })
  vi.mocked(importGuest).mockResolvedValue()
  await see(guest)
  await see(contextOf('signedIn'))
  await vi.waitFor(() => expect(kept.size).toBe(0))
  await launch()
  expect(step()).toBeNull()
  vi.unstubAllGlobals()
  logged.mockRestore()
})

test('an offer nobody answered is there again after a restart, for that account alone', async () => {
  const kept = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => kept.get(key) ?? null,
    setItem: (key: string, value: string) => kept.set(key, value),
    removeItem: (key: string) => kept.delete(key),
  })
  vi.mocked(readGuestImport).mockReset().mockResolvedValue({ begun: null, offer })
  /** The window of the next start. */
  const restarted = async (context: AccountContext) => {
    vi.resetModules()
    const { currentAccount: next } = await import('./current-account')
    vi.mocked(getAccountContext).mockReset().mockResolvedValue(context)
    vi.mocked(readGuestImport).mockClear()
    await next.refresh()
    await vi.waitFor(() => expect(readGuestImport).toHaveBeenCalled())
    // Read again with the offer open, it does not ask twice.
    await next.refresh()
    return next
  }
  try {
    await enter()
    const other = { ...contextOf('signedIn'), account: { id: 'b', email: 'b@example.test' } }
    expect((await restarted(other as AccountContext)).guestImport).toBeNull()
    // Focus may not have confirmed the account at once.
    const next = await restarted(contextOf('unavailable'))
    expect(next.guestImport).toBeNull()
    vi.mocked(getAccountContext).mockResolvedValue(contextOf('signedIn'))
    await next.refresh()
    await vi.waitFor(() => expect(next.guestImport?.step).toBe('asks'))
    await next.leaveGuestData()
    expect(kept.size).toBe(0)
    // Answered, it is not asked again.
    expect((await restarted(contextOf('signedIn'))).guestImport).toBeNull()
  } finally {
    vi.unstubAllGlobals()
  }
})

test('a move that ends after the guest is back shows them nothing, and none begins without an account', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.mocked(readGuestImport).mockReset().mockResolvedValue({ begun: null, offer })
  await enter()
  let fail!: (error: Error) => void
  vi.mocked(importGuest)
    .mockReset()
    .mockReturnValueOnce(new Promise((_resolve, reject) => (fail = reject)))
  const moving = currentAccount.importGuestData()
  await see(guest)
  fail(new Error('closed'))
  await moving
  expect(step()).toBeNull()

  await enter()
  expect(currentAccount.canMove).toBe(true)
  await see({ kind: 'unavailable', account: null, scope: null })
  expect(currentAccount.canMove).toBe(false)
  expect(step()).toBe('asks')
  currentAccount.closeGuestImport()
  logged.mockRestore()
})

test('a guest who enters through Google is asked about their data, and then told of the Google', async () => {
  vi.mocked(readGuestImport).mockReset().mockResolvedValue({ begun: null, offer })
  await see(guest)
  vi.mocked(importGuest).mockReset()
  vi.mocked(googleApi.enter).mockReset().mockResolvedValue(account)
  vi.mocked(getAccountContext).mockResolvedValue(contextOf('signedIn'))
  expect(await currentAccount.enterGoogle()).toBe(true)
  await currentAccount.tellOfGoogle(Promise.resolve('Google привязан'))
  await vi.waitFor(() => expect(step()).toBe('asks'))
  expect(currentAccount.dueNotice).toBeNull()
  // Refused, the data stay with the guest.
  await currentAccount.leaveGuestData()
  expect(importGuest).not.toHaveBeenCalled()
  expect(currentAccount.dueNotice).toBe('Google привязан')
  currentAccount.noticeTold()
  expect(currentAccount.dueNotice).toBeNull()
})

test('an account of Google that was given up, or failed, leaves the guest where they are', async () => {
  await see(guest)
  vi.mocked(googleApi.enter).mockReset().mockResolvedValueOnce(null)
  expect(await currentAccount.enterGoogle()).toBe(false)
  vi.mocked(googleApi.enter).mockRejectedValueOnce(new Error('disk'))
  await expect(currentAccount.enterGoogle()).rejects.toThrow()
  expect([currentAccount.state, step()]).toEqual([guest, null])
  // What is told of an account is not told to the next one.
  let tell!: (notice: string) => void
  const telling = currentAccount.tellOfGoogle(new Promise((resolve) => (tell = resolve)))
  await see(contextOf('signedIn'))
  tell('Google привязан')
  await telling
  expect(currentAccount.dueNotice).toBeNull()
})
