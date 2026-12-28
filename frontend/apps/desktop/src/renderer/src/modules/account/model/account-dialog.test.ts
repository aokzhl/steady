import { createFormControl } from 'react-hook-form'
import { beforeEach, expect, test, vi } from 'vitest'

vi.mock('@/shared/api', () => ({
  confirmEmail: vi.fn(),
  register: vi.fn(),
  requestPasswordReset: vi.fn(),
  resendConfirmationCode: vi.fn(),
  resetPassword: vi.fn(),
}))

import { confirmEmail, resendConfirmationCode, type AccountContext } from '@/shared/api'
import { AccountDialog, type LeftAccount } from './account-dialog'

beforeEach(() => void vi.resetAllMocks())

const person = { id: 'account', email: 'old@steady.test' }
type SignedIn = Awaited<ReturnType<LeftAccount['signIn']>>

function openDialog(state: AccountContext = { kind: 'guest', scope: 'guest' }) {
  const account = {
    state,
    refresh: vi.fn(async () => {}),
    signIn: vi.fn(async (): Promise<SignedIn> => 'signedIn'),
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
  const dialog = new AccountDialog({ form, mayLeave, account })
  dialog.changeOpen(true)
  return {
    ...{ account, form, mayLeave, dialog },
    /** Enters the form of the sign-in and waits for all that follows. */
    async signIn(email: string, password: string) {
      form.setValue('email', email)
      form.setValue('password', password)
      void dialog.checkSwitch.run(password)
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
