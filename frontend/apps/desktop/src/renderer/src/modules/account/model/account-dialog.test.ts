import { createFormControl } from 'react-hook-form'
import { beforeEach, expect, test, vi } from 'vitest'

vi.mock('@/shared/api', () => ({
  confirmEmail: vi.fn(),
  register: vi.fn(),
  requestPasswordReset: vi.fn(),
  resendConfirmationCode: vi.fn(),
  resetPassword: vi.fn(),
}))

import {
  confirmEmail,
  resendConfirmationCode,
  resetPassword,
  type AccountContext,
} from '@/shared/api'
import { GoogleSignIn, type GoogleSignInApi } from '@steady/stores'
import { AccountDialog, type LeftAccount } from './account-dialog'

beforeEach(() => void vi.resetAllMocks())

const person = { id: 'account', email: 'old@steady.test' }
type SignedIn = Awaited<ReturnType<LeftAccount['signIn']>>

function openDialog(state: AccountContext = { kind: 'guest', scope: 'guest' }) {
  const account = {
    state,
    refresh: vi.fn(async () => {}),
    signIn: vi.fn(async (): Promise<SignedIn> => 'signedIn'),
    enterGoogle: vi.fn(async () => true),
    tellOfGoogle: vi.fn(async (_notice: Promise<string | null>) => {}),
    signOut: vi.fn(async () => {}),
    signInWarning: vi.fn(async (): Promise<string | null> => null),
    unsentTaskChanges: vi.fn(async (): Promise<number | null> => 0),
    tellEarlierPassword: vi.fn(),
    askSignIn: vi.fn(),
  }
  const form = createFormControl({ defaultValues: { email: '', password: '', code: '' } })
  // As the form of React Hook Form is once it was on screen.
  form.reset()
  for (const field of ['email', 'password', 'code'] as const) form.register(field)
  const mayLeave = vi.fn(async () => true)
  const api = {
    start: vi.fn<GoogleSignInApi['start']>(async () => null),
    cancel: vi.fn(async () => {}),
    sendEmailCode: vi.fn<GoogleSignInApi['sendEmailCode']>(async () => ({ step: 'sent' })),
    confirmEmail: vi.fn<GoogleSignInApi['confirmEmail']>(),
    createAccount: vi.fn<GoogleSignInApi['createAccount']>(async () => ({
      ...{ step: 'opened', email: 'new@gmail.com', linked: false },
    })),
    linkPending: vi.fn<GoogleSignInApi['linkPending']>(async () => ({ step: 'linked' })),
  }
  const google = new GoogleSignIn(api)
  const dialog = new AccountDialog({ form, mayLeave, account, google })
  dialog.changeOpen(true)
  return {
    ...{ account, form, mayLeave, dialog, google, api },
    settled: () => vi.waitFor(() => expect(dialog.isBusy).toBe(false)),
    /** Enters the form of the sign-in and waits for all that follows. */
    async signIn(email: string, password: string) {
      form.setValue('email', email)
      form.setValue('password', password)
      dialog.signIn(password)
      await vi.waitFor(() => expect(dialog.isBusy).toBe(false))
    },
  }
}

test('a sign-in closes the dialog and leaves nothing typed in it', async () => {
  const { dialog, form, account, signIn } = openDialog()
  await signIn('user@steady.test', 'верный')
  expect(account.signIn).toHaveBeenCalledWith({ email: 'user@steady.test', password: 'верный' })
  expect([dialog.isOpen, form.getValues('email')]).toEqual([false, ''])
  expect(account.tellEarlierPassword).toHaveBeenLastCalledWith(false)
})

test('a sign-in that did not work keeps the email and says why', async () => {
  const { dialog, form, account, signIn } = openDialog()
  account.signIn.mockResolvedValueOnce('wrongPassword')
  await signIn('user@steady.test', 'не тот')
  expect([dialog.login.result, dialog.login.isFailed]).toEqual(['wrongPassword', false])
  expect([form.getValues('email'), form.getValues('password')]).toEqual(['user@steady.test', ''])
  account.signIn.mockRejectedValueOnce(new Error('offline'))
  await signIn('user@steady.test', 'верный')
  expect([dialog.login.result, dialog.login.isFailed, dialog.isOpen]).toEqual([null, true, true])
})

test('nothing of the space is left while the user keeps what is not saved', async () => {
  const { dialog, mayLeave, account, signIn } = openDialog()
  mayLeave.mockResolvedValue(false)
  await signIn('user@steady.test', 'верный')
  await dialog.checkUnsent.run()
  expect([account.signIn.mock.calls.length, account.signOut.mock.calls.length]).toEqual([0, 0])
  expect(dialog.isOpen).toBe(true)
})

test('another account waits for the consent to leave what is not sent', async () => {
  const lapsed = { kind: 'signInRequired', account: person, scope: 'account' } as const
  const { dialog, form, account, signIn } = openDialog(lapsed)
  account.signInWarning.mockResolvedValue('Изменения ещё не отправлены.')
  await signIn('user@steady.test', 'верный')
  expect(dialog.warning).toMatchObject({ leaveBy: 'signIn', note: 'Изменения ещё не отправлены.' })
  dialog.stay()
  // The password is still good when the user only stayed.
  expect([dialog.warning, form.getValues('password')]).toEqual([null, 'верный'])
  await signIn('user@steady.test', 'верный')
  expect(account.signIn).not.toHaveBeenCalled()
  await dialog.leave()
  expect(account.signIn).toHaveBeenCalledOnce()
  expect([dialog.warning, dialog.isOpen]).toEqual([null, false])
})

test('a sign-out asks about what is not sent, and one that failed says so until it is done', async () => {
  const { dialog, account } = openDialog({ kind: 'signedIn', account: person, scope: 'account' })
  account.unsentTaskChanges.mockResolvedValue(2)
  await dialog.checkUnsent.run()
  expect(dialog.warning?.note).toContain('old@steady.test')
  dialog.stay()
  expect([dialog.warning, account.signOut.mock.calls.length]).toEqual([null, 0])
  await dialog.checkUnsent.run()
  account.signOut.mockRejectedValueOnce(new Error('disk'))
  await dialog.leave()
  expect([dialog.logout.isFailed, dialog.isOpen]).toEqual([true, true])
  await dialog.leave()
  expect([dialog.logout.isFailed, dialog.isOpen, dialog.warning]).toEqual([false, false, null])
})

test('an email without its code gets one, and the code is followed by the sign-in', async () => {
  const { dialog, form, account, signIn } = openDialog()
  account.signIn.mockResolvedValueOnce('emailNotConfirmed')
  vi.mocked(resendConfirmationCode).mockResolvedValue({ status: 'sent' })
  await signIn('new@steady.test', 'пароль')
  expect([dialog.steps.step, dialog.steps.sent]).toEqual(['confirm', true])
  expect(form.getValues('password')).toBe('пароль')
  vi.mocked(confirmEmail).mockResolvedValueOnce('accepted')
  account.signIn.mockRejectedValueOnce(new Error('offline'))
  form.setValue('code', '222222')
  await dialog.enterCode({ email: 'new@steady.test', password: 'пароль', code: '222222' })
  await vi.waitFor(() => expect(dialog.isBusy).toBe(false))
  // The code works once: the sign-in starts over.
  expect([dialog.steps.step, dialog.steps.done]).toEqual([
    'signIn',
    'Email подтверждён. Войдите в аккаунт.',
  ])
  expect([dialog.login.isFailed, form.getValues('password')]).toEqual([true, ''])
})

test('a code whose answer was lost is told by the sign-in with the password that went with it', async () => {
  const { dialog, form, account } = openDialog()
  dialog.steps.show('confirm')
  form.setValue('email', 'new@steady.test')
  vi.mocked(confirmEmail).mockRejectedValueOnce(new Error('offline'))
  await dialog.enterCode({ email: 'new@steady.test', password: 'первый', code: '222222' })
  form.setValue('password', 'второй')
  vi.mocked(confirmEmail).mockResolvedValue('wrongCode')
  account.signIn.mockResolvedValueOnce('wrongPassword')
  await dialog.enterCode({ email: 'new@steady.test', password: 'второй', code: '222222' })
  await vi.waitFor(() => expect(dialog.isBusy).toBe(false))
  // sso did not take it: the step goes on and tells of the code, not of the password.
  expect(account.signIn).toHaveBeenLastCalledWith({ email: 'new@steady.test', password: 'первый' })
  expect(dialog.steps).toMatchObject({ step: 'confirm', problem: { field: 'code' } })
  expect(dialog.login.result).toBeNull()

  vi.mocked(confirmEmail).mockRejectedValueOnce(new Error('offline'))
  await dialog.enterCode({ email: 'new@steady.test', password: 'первый', code: '333333' })
  await dialog.enterCode({ email: 'new@steady.test', password: 'второй', code: '333333' })
  await vi.waitFor(() => expect(dialog.isOpen).toBe(false))
  // The account has another password than the one typed last.
  expect(account.tellEarlierPassword).toHaveBeenLastCalledWith(true)
})

const existing = { step: 'opened', email: 'anna@gmail.com', linked: true } as const
const missing = { step: 'accountMissing', email: 'new@gmail.com' } as const
/** What the account was asked to tell of its Google, in order. */
const told = (account: ReturnType<typeof openDialog>['account']) =>
  Promise.all(account.tellOfGoogle.mock.calls.map(([notice]) => notice))

test('Google goes the way of a password: the space is left first, then the account is entered', async () => {
  const { dialog, google, api, account, mayLeave, settled } = openDialog()
  mayLeave.mockResolvedValueOnce(false)
  await dialog.checkGoogle.run()
  expect(api.start).not.toHaveBeenCalled()
  await dialog.checkGoogle.run()
  expect([google.step, dialog.isBusy]).toEqual(['waiting', false])
  google.take(existing)
  dialog.enterGoogle()
  await settled()
  expect(account.signInWarning).toHaveBeenCalledWith('anna@gmail.com')
  expect(account.enterGoogle).toHaveBeenCalledOnce()
  expect([dialog.isOpen, google.isOn]).toEqual([false, false])
  expect(await told(account)).toEqual(['Вы вошли как anna@gmail.com. Google привязан к аккаунту'])
  // The account is entered: nothing of it is given up.
  expect(api.cancel).not.toHaveBeenCalled()
})

test('a closed session warns before another account of Google is entered, and a stay closes that one', async () => {
  const lapsed = { kind: 'signInRequired', account: person, scope: 'account' } as const
  const { dialog, google, api, account, settled } = openDialog(lapsed)
  account.signInWarning.mockResolvedValue('Изменения ещё не отправлены.')
  google.take(existing)
  dialog.enterGoogle()
  await settled()
  expect(dialog.warning).toMatchObject({ leaveBy: 'signIn' })
  expect(account.enterGoogle).not.toHaveBeenCalled()
  dialog.stay()
  expect([dialog.warning, google.isOn, google.problem]).toEqual([null, false, null])
  expect(api.cancel).toHaveBeenCalledOnce()
  // A new account is not even made before the consent, and the question stays.
  google.take(missing)
  dialog.createAccount()
  await settled()
  expect(dialog.warning).toMatchObject({ leaveBy: 'signIn' })
  dialog.stay()
  expect([google.step, api.createAccount.mock.calls.length]).toEqual(['accountMissing', 0])
  dialog.createAccount()
  await settled()
  await dialog.leave()
  expect([api.createAccount.mock.calls.length, account.enterGoogle.mock.calls.length]).toEqual([
    ...[1, 1],
  ])
  expect(dialog.isOpen).toBe(false)
})

test('a sign-in to an account there is links the Google, also after a new password', async () => {
  const { dialog, google, api, account, form, signIn } = openDialog()
  google.take(missing)
  dialog.chooseExisting()
  account.signIn.mockResolvedValueOnce('wrongPassword')
  await signIn('old@steady.test', 'не тот')
  expect([google.step, dialog.login.result]).toEqual(['existing', 'wrongPassword'])
  dialog.showStep('reset')
  dialog.steps.show('resetCode')
  vi.mocked(resetPassword).mockResolvedValueOnce('accepted')
  const entry = { email: 'old@steady.test', password: 'новый пароль', code: '123456' }
  form.setValue('password', entry.password)
  await dialog.enterCode(entry)
  await vi.waitFor(() => expect(dialog.isOpen).toBe(false))
  expect(api.linkPending).toHaveBeenCalledOnce()
  expect(await told(account)).toEqual(['Вы вошли как old@steady.test. Google привязан к аккаунту'])
  expect(api.cancel).not.toHaveBeenCalled()
})

test('a dialog drawn anew while the device enters an account does not take the steps over', async () => {
  const { dialog, google, account, signIn } = openDialog()
  google.take(missing)
  dialog.chooseExisting()
  const seen: unknown[] = []
  account.signIn.mockImplementation(async () => {
    seen.push(google.isHeld, google.step)
    return 'wrongPassword'
  })
  await signIn('old@steady.test', 'не тот')
  expect([...seen, google.isHeld]).toEqual([true, 'existing', false])
  account.signIn.mockRejectedValueOnce(new Error('offline'))
  await signIn('old@steady.test', 'верный')
  expect(google.isHeld).toBe(false)
})

test('an account of Google that could not be entered says so under the button', async () => {
  const { dialog, google, account, settled } = openDialog()
  account.enterGoogle.mockRejectedValueOnce(new Error('disk'))
  google.take(existing)
  dialog.enterGoogle()
  await settled()
  expect([google.step, google.entering, google.problem]).toEqual([
    ...[null, null, 'Не удалось войти через Google. Повторите попытку.'],
  ])
  expect([dialog.login.isFailed, dialog.isOpen]).toEqual([false, true])
  // A closed dialog forgets it.
  dialog.changeOpen(false)
  expect(google.isOn).toBe(false)
})
