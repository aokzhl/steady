import type { ProviderProblem, SignInMethods } from '@steady/native-session/provider'
import { expect, test, vi } from 'vitest'
import { SignInMethodsStore, type SignInMethodsApi } from './model/account/sign-in-methods.ts'

const failed = (reason: ProviderProblem) => ({ step: 'failed', reason }) as const

async function opened(account: Partial<SignInMethods> = {}) {
  const sso: SignInMethods = {
    ...{ email: 'anna@example.com', google: null, password: true },
    ...account,
  }
  const api = {
    readMethods: vi.fn<SignInMethodsApi['readMethods']>(async () => ({ step: 'read', ...sso })),
    start: vi.fn<SignInMethodsApi['start']>(async () => null),
    cancel: vi.fn(async () => {}),
    unlink: vi.fn<SignInMethodsApi['unlink']>(async () => {
      sso.google = null
      return { step: 'done' }
    }),
    requestPasswordCode: vi.fn<SignInMethodsApi['requestPasswordCode']>(async () => ({
      step: 'sent',
    })),
    setPassword: vi.fn<SignInMethodsApi['setPassword']>(async () => {
      sso.password = true
      return { step: 'done' }
    }),
    onSessionEnded: vi.fn(),
  }
  const store = new SignInMethodsStore(api)
  const close = store.open()
  await vi.waitFor(() => expect(store.isBusy).toBe(false))
  return { api, store, sso, close }
}

test('linking waits for the browser and shows what sso has after', async () => {
  const { store, sso } = await opened()
  await store.link()
  expect(store.isWaiting).toBe(true)
  sso.google = { email: 'anna@gmail.com' }
  await store.take({ step: 'linked' })
  expect([store.isWaiting, store.methods?.google]).toEqual([false, { email: 'anna@gmail.com' }])
})

test('a Google of another account changes nothing and says so; a cancel says nothing', async () => {
  const { api, store } = await opened()
  await store.link()
  await store.take(failed('linked_to_other_account'))
  expect(store.problem).toContain('Этот Google уже привязан к другому аккаунту')
  expect(store.methods?.google).toBeNull()
  await store.link()
  expect(store.problem).toBeNull()
  await store.cancelLink()
  expect([store.isWaiting, api.cancel.mock.calls.length]).toEqual([false, 1])
  await store.link()
  await store.take(failed('cancelled'))
  expect(store.problem).toBeNull()
})

test('what came of a link is still told once the settings open for it', async () => {
  const { store, close } = await opened()
  close()
  // The return has started the app: the account is not known yet, and the settings open after it.
  await store.take(failed('linked_to_other_account'))
  store.open()
  await vi.waitFor(() => expect(store.isBusy).toBe(false))
  expect(store.problem).toContain('Этот Google уже привязан к другому аккаунту')
})

test('the last way in stays, and a Google with the email of the account comes back', async () => {
  const last = await opened({ google: { email: 'Anna@Example.com' }, password: false })
  expect([last.store.isLastGoogle, last.store.comesBack]).toEqual([true, true])
  const other = await opened({ google: { email: 'anna@gmail.com' } })
  expect([other.store.isLastGoogle, other.store.comesBack]).toEqual([false, false])
})

test('an unlink whose answer was lost is told by what sso has', async () => {
  const { api, store, sso } = await opened({ google: { email: 'anna@gmail.com' } })
  api.unlink.mockResolvedValueOnce(failed('offline'))
  await store.unlink()
  expect([store.methods?.google, store.problem]).toEqual([
    { email: 'anna@gmail.com' },
    'Нет сети. Проверьте соединение и повторите попытку.',
  ])
  api.unlink.mockImplementationOnce(async () => {
    sso.google = null
    return failed('offline')
  })
  await store.unlink()
  expect([store.methods?.google, store.problem]).toEqual([null, null])
})

test('a password is set by the code, which can be corrected', async () => {
  const { api, store } = await opened({ google: { email: 'a@gmail.com' }, password: false })
  api.requestPasswordCode.mockResolvedValueOnce(failed('mail_unavailable'))
  await store.startPassword()
  expect([store.isSettingPassword, store.problem]).toEqual([
    false,
    'Не удалось отправить письмо с кодом. Повторите попытку.',
  ])
  await store.startPassword()
  expect([store.isSettingPassword, store.code.sent, store.problem]).toEqual([true, true, null])
  api.setPassword.mockResolvedValueOnce(failed('wrong_code'))
  expect(await store.setPassword('000000', 'long enough')).toBe(false)
  expect(store.code.problem?.field).toBe('code')
  expect(await store.setPassword('123456', 'long enough')).toBe(true)
  expect(api.setPassword).toHaveBeenLastCalledWith({
    ...{ email: 'anna@example.com', code: '123456', password: 'long enough' },
  })
  expect([store.isSettingPassword, store.methods?.password]).toEqual([false, true])
})

test('a closed session is told and looked at', async () => {
  const { api, store } = await opened({ google: { email: 'a@gmail.com' } })
  api.unlink.mockResolvedValueOnce(failed('session_ended'))
  await store.unlink()
  expect(store.problem).toBe('Сессия завершилась. Войдите снова.')
  expect(api.onSessionEnded).toHaveBeenCalledOnce()
})

test('closed settings give up the browser and hear nothing more', async () => {
  const { api, store, close } = await opened()
  await store.link()
  let answer!: (methods: { step: 'read' } & SignInMethods) => void
  api.readMethods.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
  const read = store.read()
  close()
  answer({ step: 'read', email: 'x', google: null, password: true })
  await read
  expect(api.cancel).toHaveBeenCalledOnce()
  expect([store.methods, store.isWaiting]).toEqual([null, false])
})

test('settings closed before the browser opens give it up too', async () => {
  const { api, store, close } = await opened()
  let answer = (_failure: null) => {}
  api.start.mockImplementationOnce(() => new Promise((resolve) => (answer = resolve)))
  const linking = store.link()
  close()
  expect(api.cancel).toHaveBeenCalledTimes(1)
  answer(null)
  await linking
  expect(store.isWaiting).toBe(false)
})
