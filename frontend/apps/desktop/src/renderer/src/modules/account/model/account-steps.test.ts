import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import {
  confirmEmail,
  register,
  requestPasswordReset,
  resendConfirmationCode,
  resetPassword,
} from '@/shared/api'
import { AccountSteps } from './account-steps'

vi.mock('@/shared/api', () => ({
  confirmEmail: vi.fn(),
  register: vi.fn(),
  requestPasswordReset: vi.fn(),
  resendConfirmationCode: vi.fn(),
  resetPassword: vi.fn(),
}))

const email = 'a@example.test'
const password = 'long enough'
const entry = { email, password, code: '123456' }
const now = Date.parse('2026-12-23T10:00:00Z')
const notSent = {
  field: 'form',
  text: 'Не удалось отправить письмо с кодом. Повторите попытку.',
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.useFakeTimers({ now })
})
afterEach(() => vi.useRealTimers())

test('a registration waits for its code, and the next one waits a minute', async () => {
  vi.mocked(register).mockResolvedValue({ status: 'sent' })
  const steps = new AccountSteps()
  steps.show('signUp')
  await steps.register({ email, password })
  expect(steps).toMatchObject({ step: 'confirm', resendAt: now + 60_000, problem: null })
})

test('a letter that was not sent keeps the step and can be repeated', async () => {
  vi.mocked(requestPasswordReset)
    .mockRejectedValueOnce(new Error('Mail unavailable'))
    .mockResolvedValueOnce({ status: 'sent' })
  const steps = new AccountSteps()
  steps.show('reset')
  await steps.requestReset(email)
  expect(steps).toMatchObject({ step: 'reset', problem: notSent })
  await steps.requestReset(email)
  expect(steps).toMatchObject({ step: 'resetCode', problem: null })
})

test('a request within a minute uses the code already sent; the hourly limit is told', async () => {
  vi.mocked(register)
    .mockResolvedValueOnce({ status: 'wait', seconds: 1500 })
    .mockResolvedValueOnce({ status: 'wait', seconds: 20 })
  const steps = new AccountSteps()
  steps.show('signUp')
  await steps.register({ email, password })
  expect(steps).toMatchObject({
    step: 'signUp',
    problem: { field: 'form', text: 'Слишком много запросов. Повторите через 25 мин.' },
  })
  await steps.register({ email, password })
  expect(steps).toMatchObject({ step: 'confirm', resendAt: now + 20_000, problem: null })
})

test('signing in before the confirmation asks for a new code at once', async () => {
  vi.mocked(resendConfirmationCode)
    .mockResolvedValueOnce({ status: 'wait', seconds: 45 })
    .mockRejectedValueOnce(new Error('Mail unavailable'))
  const steps = new AccountSteps()
  await steps.confirmBeforeSignIn(email)
  expect(resendConfirmationCode).toHaveBeenCalledWith(email)
  expect(steps).toMatchObject({ step: 'confirm', resendAt: now + 45_000, problem: null })
  await steps.resend(email)
  expect(steps).toMatchObject({ step: 'confirm', problem: notSent })
})

test('each code goes to its own operation and a refusal shows at the code', async () => {
  vi.mocked(confirmEmail).mockResolvedValue('wrongCode')
  vi.mocked(resetPassword)
    .mockResolvedValueOnce('tooManyAttempts')
    .mockResolvedValueOnce('accepted')
  const steps = new AccountSteps()
  steps.show('confirm')
  expect(await steps.redeem(entry)).toBe(false)
  expect(steps.problem).toEqual({ field: 'code', text: 'Неверный или истёкший код' })
  steps.show('resetCode')
  expect(await steps.redeem(entry)).toBe(false)
  expect(steps.problem).toEqual({
    field: 'code',
    text: 'Слишком много попыток — запросите новый код',
  })
  expect(await steps.redeem(entry)).toBe(true)
  expect(steps.problem).toBeNull()
  expect(confirmEmail).toHaveBeenCalledTimes(1)
  // The step waiting for a reset code sends another one of the same kind.
  vi.mocked(requestPasswordReset).mockResolvedValue({ status: 'sent' })
  await steps.resend(email)
  expect(resendConfirmationCode).not.toHaveBeenCalled()
})
