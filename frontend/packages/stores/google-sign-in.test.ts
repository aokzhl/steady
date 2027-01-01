import type { ProviderAnswer, ProviderProblem } from '@steady/native-session/provider'
import { expect, test, vi } from 'vitest'
import { GoogleSignIn } from './model/account/google-sign-in.ts'
import { linkProblems, signInProblems, unlinkProblems } from './model/account/sign-in-texts.ts'

const failed = (reason: ProviderProblem) => ({ step: 'failed', reason }) as const
const missing = { step: 'accountMissing', email: 'new@gmail.com' } as const

function begun() {
  const api = {
    start: vi.fn(async (): Promise<ReturnType<typeof failed> | null> => null),
    cancel: vi.fn(async () => {}),
    sendEmailCode: vi.fn(async () => ({ step: 'sent' }) as const),
    confirmEmail: vi.fn(async (): Promise<ProviderAnswer> => missing),
    createAccount: vi.fn(async (): Promise<ProviderAnswer> => ({
      ...{ step: 'opened', email: 'new@gmail.com', linked: false },
    })),
    linkPending: vi.fn(async (): Promise<ProviderAnswer> => ({ step: 'linked' })),
  }
  return { api, google: new GoogleSignIn(api) }
}

test('the button waits for the browser, and a cancel leaves no error', async () => {
  const { api, google } = begun()
  await google.start()
  expect([google.step, google.problem]).toEqual(['waiting', null])
  google.cancel()
  expect([google.step, google.problem]).toEqual([null, null])
  expect(api.cancel).toHaveBeenCalledOnce()
  // So does a refusal at Google.
  await google.start()
  google.take(failed('cancelled'))
  expect([google.step, google.problem]).toEqual([null, null])
})

test('a browser that did not open says why under the button', async () => {
  const { api, google } = begun()
  api.start.mockResolvedValueOnce(failed('offline'))
  await google.start()
  expect([google.step, google.problem]).toEqual([
    null,
    'Нет сети. Проверьте соединение и повторите попытку.',
  ])
  api.start.mockResolvedValueOnce(failed('provider_unavailable'))
  await google.start()
  expect(google.problem).toBe('Не удалось войти через Google. Повторите попытку.')
  await google.start()
  expect(google.problem).toBeNull()
})

test('a start that answers after a cancel does not bring the waiting back', async () => {
  const { api, google } = begun()
  let open!: (answer: null) => void
  api.start.mockReturnValueOnce(new Promise((resolve) => (open = resolve)))
  const started = google.start()
  google.cancel()
  open(null)
  await started
  expect(google.step).toBeNull()
})

test('the code from the letter goes by itself and is asked for until it is right', async () => {
  const { api, google } = begun()
  google.take({ step: 'emailCode', email: 'g@mail.test' })
  await vi.waitFor(() => expect(google.code.sent).toBe(true))
  expect([google.step, google.email]).toEqual(['emailCode', 'g@mail.test'])
  api.confirmEmail.mockResolvedValueOnce(failed('wrong_code'))
  await google.enterCode('000000')
  expect(google.code.problem).toEqual({ field: 'code', text: 'Неверный или истёкший код' })
  api.confirmEmail.mockResolvedValueOnce(failed('offline'))
  await google.enterCode('123456')
  expect([google.step, google.code.problem?.field]).toEqual(['emailCode', 'form'])
  await google.enterCode('123456')
  expect([google.step, google.email]).toEqual(['accountMissing', 'new@gmail.com'])
  // A sign-in that is over starts again at the button.
  google.take({ step: 'emailCode', email: 'g@mail.test' })
  await vi.waitFor(() => expect(google.isBusy).toBe(false))
  api.confirmEmail.mockResolvedValueOnce(failed('account_has_other_link'))
  await google.enterCode('123456')
  expect([google.step, google.problem]).toEqual([
    null,
    'К аккаунту привязан другой Google. Войдите через него или по паролю.',
  ])
})

test('an account is created only when it is chosen, and a failure keeps the question', async () => {
  const { api, google } = begun()
  google.take(missing)
  expect(api.createAccount).not.toHaveBeenCalled()
  api.createAccount.mockResolvedValueOnce(failed('offline'))
  expect(await google.createAccount()).toBeNull()
  expect([google.step, google.problem]).toEqual(['accountMissing', signInProblems.offline])
  expect(await google.createAccount()).toEqual({ email: 'new@gmail.com', linked: false })
  expect(await google.noticeAfter('new@gmail.com')).toBeNull()
})

test('the person hears of a link once it is made, and is in the account if it is not', async () => {
  const { api, google } = begun()
  google.take({ step: 'opened', email: 'anna@gmail.com', linked: true })
  expect(google.takeOpened()).toEqual({ email: 'anna@gmail.com', linked: true })
  // The window may show its dialog anew meanwhile.
  expect([google.takeOpened(), google.isOn]).toEqual([null, true])
  expect(await google.noticeAfter('anna@gmail.com')).toBe(
    'Вы вошли как anna@gmail.com. Google привязан к аккаунту',
  )
  google.end()
  expect(await google.noticeAfter('anna@example.com')).toBeNull()
  google.take(missing)
  google.chooseExisting()
  expect(await google.noticeAfter('anna@example.com')).toBe(
    'Вы вошли как anna@example.com. Google привязан к аккаунту',
  )
  api.linkPending.mockResolvedValueOnce(failed('account_has_other_link'))
  expect(await google.noticeAfter('anna@example.com')).toBe('К аккаунту уже привязан другой Google')
  api.linkPending.mockRejectedValueOnce(new Error('IPC'))
  expect(await google.noticeAfter('anna@example.com')).toContain('Google не привязан')
})

test('only a cancel has nothing to tell', () => {
  for (const texts of [signInProblems, linkProblems, unlinkProblems])
    expect(Object.entries(texts).filter(([, text]) => !text)).toEqual([['cancelled', null]])
})
