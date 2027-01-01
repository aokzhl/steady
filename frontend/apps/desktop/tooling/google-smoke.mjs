// The sign-in through Google and «Способы входа» in the packaged app (#401), with an sso that answers as the contract
// says. No browser opens: the app writes the address to its log, and the check opens Steady with the address the
// page of sso would. The scenario `google` of `run-smoke.mjs`. STEADY_SHOTS names a directory for the looks of the
// screens in both themes.
import { existsSync } from 'node:fs'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { guestImport, leaveGuestData } from './guest-fixtures.mjs'
import { forgetBundle, openPackagedApp } from './packaged-app.mjs'
import { startSessionFixture } from './session-fixture.mjs'

const shots = process.env.STEADY_SHOTS
const scratch = await mkdtemp(join(tmpdir(), 'steady-google-smoke-'))
let fixture
let app
let page

const step = (title) => page.getByRole('dialog', { name: title, exact: true })
const signInStep = () => step('Вход в Steady')
const waiting = () => step('Вход через Google')
const question = () => step('Аккаунта с этим Google ещё нет')
const settings = () => step('Настройки')
const press = (dialog, name) => dialog.getByRole('button', { name, exact: true }).click()
const method = (name) =>
  settings()
    .getByRole('region', { name: 'Способы входа' })
    .getByRole('listitem')
    .filter({
      hasText: new RegExp('^' + name),
    })
const notice = () => page.getByRole('group', { name: 'Уведомление' })
/** How many times the app has sent the person to the browser. */
const browsed = () =>
  app.log.filter((line) => line === 'Steady opens https://accounts.google.test/auth').length

async function shot(name) {
  if (!shots) return
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({ colorScheme })
    await page.screenshot({
      path: join(shots, `${colorScheme}-${name}.png`),
      animations: 'disabled',
    })
  }
  await page.emulateMedia({ colorScheme: 'light' })
}

async function open(address = null) {
  app = await openPackagedApp(scratch, { ...process.env, ...fixture.env }, { address })
  page = app.window
  page.setDefaultTimeout(15_000)
  await page.emulateMedia({ colorScheme: 'light' })
}
async function toBrowser(from) {
  const before = browsed()
  await press(from, 'Продолжить с Google')
  await expect(waiting()).toBeVisible()
  await expect.poll(browsed).toBe(before + 1)
}
const comeBack = (email, options) => app.openWith(fixture.google.googleReturns(email, options))
async function openSettings() {
  await press(page, 'Аккаунт')
  await press(step('Аккаунт Steady'), 'Настройки…')
  await expect(method('Пароль')).toContainText(/задан/i)
}
async function signOut() {
  await press(page, 'Аккаунт')
  await press(step('Аккаунт Steady'), 'Выйти')
  await expect(page.getByRole('button', { name: 'Войти', exact: true })).toBeEnabled()
}

try {
  fixture = await startSessionFixture(scratch)
  const { google } = fixture
  const { STEADY_TEST_EMAIL: email, STEADY_TEST_PASSWORD: password } = fixture.env
  await open()
  await page.getByLabel('Новая задача').fill('Задача гостя')
  await page.getByLabel('Новая задача').press('Enter')
  await press(page, 'Войти')
  await expect(signInStep().getByLabel('Email')).toBeFocused()
  await shot('account-sign-in')

  // What the person cannot go on with is told under the button, and no browser opens.
  const problem = () => signInStep().getByRole('alert')
  google.setUp(false)
  await press(signInStep(), 'Продолжить с Google')
  await expect(problem()).toHaveText('Не удалось войти через Google. Повторите попытку.')
  await shot('account-google-error')
  google.setUp(true)
  google.goOffline(true)
  await press(signInStep(), 'Продолжить с Google')
  await expect(problem()).toHaveText('Нет сети. Проверьте соединение и повторите попытку.')
  await shot('account-google-offline')
  google.goOffline(false)
  expect(browsed()).toBe(0)

  // A cancel here or at Google leaves no error, and an address of nobody's sign-in changes nothing.
  await toBrowser(signInStep())
  await shot('account-google-waiting')
  const given = google.googleReturns('late@gmail.com')
  await press(waiting(), 'Отмена')
  await expect(signInStep()).toBeVisible()
  await expect(problem()).toHaveCount(0)
  app.openWith(given)
  const refused = 'Steady was opened with a sign-in it has not begun'
  await expect.poll(() => app.log.includes(refused)).toBe(true)
  await expect(problem()).toHaveCount(0)
  await toBrowser(signInStep())
  app.openWith('app.steady.desktop:/sign-in?code=somebody-elses')
  await expect.poll(() => app.log.filter((line) => line === refused).length).toBe(2)
  await expect(waiting()).toBeVisible()
  comeBack('', { refusal: 'cancelled' })
  await expect(signInStep()).toBeVisible()
  await expect(problem()).toHaveCount(0)
  await press(signInStep(), 'Создать аккаунт')
  await shot('account-sign-up')
  await toBrowser(step('Регистрация'))
  comeBack('', { refusal: 'account_has_other_link' })
  await expect(step('Регистрация').getByRole('alert')).toHaveText(
    'К аккаунту привязан другой Google. Войдите через него или по паролю.',
  )
  await press(step('Регистрация'), 'У меня есть аккаунт')

  // A Google that does not vouch for its email asks for the code of the letter, and then whether to create.
  await toBrowser(signInStep())
  comeBack('gleb@mail.test', { vouches: false })
  const code = step('Подтвердите email')
  await expect(code).toContainText('Код из 6 цифр отправлен на gleb@mail.test.')
  await code.getByLabel('Код').fill('000000')
  await press(code, 'Подтвердить')
  await expect(code.getByRole('alert')).toHaveText('Неверный или истёкший код')
  await code.getByLabel('Код').fill(fixture.lastCode('google', 'gleb@mail.test'))
  await shot('account-google-code')
  await press(code, 'Подтвердить')
  await expect(question()).toContainText('gleb@mail.test')
  await shot('account-google-no-account')
  const known = fixture.accounts.length
  // «Войти в существующий» links it: here to an account the person gets into by a new password.
  await press(question(), 'Войти в существующий')
  await expect(signInStep()).toContainText('Войдите, и Google gleb@mail.test привяжется')
  await expect(signInStep().getByRole('button', { name: 'Продолжить с Google' })).toHaveCount(0)
  await shot('account-google-existing')
  await press(signInStep(), 'Назад')
  await press(question(), 'Войти в существующий')
  await press(signInStep(), 'Забыли пароль?')
  const reset = step('Восстановление пароля')
  await reset.getByLabel('Email').fill(email)
  await press(reset, 'Получить код')
  await reset.getByLabel('Код').fill(await lastCode('reset', email))
  await reset.getByLabel('Новый пароль').fill(password + '-new')
  await press(reset, 'Сменить пароль')
  // The data of the guest come first, and refused they stay with the guest.
  await expect(guestImport(page)).toContainText(email)
  await expect(notice()).toHaveCount(0)
  await leaveGuestData(page)
  await expect(notice()).toHaveText(`Вы вошли как ${email}. Google привязан к аккаунту`)
  await shot('account-google-linked')
  expect(fixture.accounts).toHaveLength(known)

  // «Способы входа»: unlinked, taken by another account, linked.
  await openSettings()
  await expect(method('Google')).toContainText('gleb@mail.test')
  await shot('settings-methods')
  await press(method('Google'), 'Отвязать…')
  const unlink = step('Отвязать Google?')
  await expect(unlink).toContainText('Войти через Google gleb@mail.test больше не получится.')
  await shot('settings-methods-unlink')
  await press(unlink, 'Отвязать')
  await expect(method('Google')).toContainText('Не привязан')
  await shot('settings')
  await press(method('Google'), 'Привязать')
  await expect(method('Google')).toContainText('Продолжите в браузере')
  await press(method('Google'), 'Отмена')
  await expect(method('Google')).toContainText('Не привязан')
  await press(settings(), 'Отмена')
  await signOut()

  // A new account has Google alone, which stays until there is a password.
  await press(page, 'Войти')
  await toBrowser(signInStep())
  comeBack('anna@gmail.com')
  await expect(question()).toContainText('anna@gmail.com')
  expect(fixture.accounts).toHaveLength(known)
  await press(question(), 'Создать аккаунт')
  await expect(guestImport(page)).toContainText('anna@gmail.com')
  expect(fixture.accounts).toHaveLength(known + 1)
  await leaveGuestData(page)
  await openSettings()
  await expect(
    method('Google').getByRole('button', { name: 'Отвязать…', exact: true }),
  ).toBeDisabled()
  await expect(settings()).toContainText('Google – единственный способ входа.')
  await shot('settings-methods-google')
  await page.setViewportSize({ width: 480, height: 560 })
  await method('Пароль').scrollIntoViewIfNeeded()
  await shot('settings-low')
  await page.setViewportSize({ width: 1280, height: 820 })
  await press(method('Пароль'), 'Задать…')
  const setting = step('Задать пароль')
  await expect(setting).toContainText('Код из 6 цифр отправлен на anna@gmail.com.')
  await setting.getByLabel('Код').fill(await lastCode('reset', 'anna@gmail.com'))
  await setting.getByLabel('Новый пароль').fill('пароль Анны')
  await shot('settings-methods-set-password')
  await press(setting, 'Задать пароль')
  await expect(method('Пароль')).toContainText('Задан')
  await press(method('Google'), 'Отвязать…')
  await expect(unlink).toContainText('Если снова войти через этот Google, он привяжется опять.')
  await shot('settings-methods-unlink-same')
  await press(unlink, 'Отвязать')
  await expect(method('Google')).toContainText('Не привязан')
  // The Google of another account is refused, and nothing changes.
  await linkIn('gleb@mail.test')
  await expect(method('Google')).toContainText('gleb@mail.test')
  await press(settings(), 'Отмена')
  await signOut()
  await signInBy(email, password + '-new')
  await leaveGuestData(page)
  await openSettings()
  await linkIn('gleb@mail.test')
  await expect(settings().getByRole('alert')).toContainText(
    'Этот Google уже привязан к другому аккаунту.',
  )
  await expect(method('Google')).toContainText('Не привязан')
  await shot('settings-methods-taken')
  await press(settings(), 'Отмена')

  // From a session sso has closed the account of another Google waits for the consent to leave what is not sent.
  const accountTask = 'Не отправлена'
  await page.getByLabel('Новая задача').fill(accountTask)
  await page.getByLabel('Новая задача').press('Enter')
  await expect(page.getByRole('checkbox', { name: 'Выполнено: ' + accountTask })).toBeVisible()
  fixture.closeSessions()
  await openSettingsOfClosed()
  await press(settings(), 'Войти')
  await toBrowser(signInStep())
  comeBack('gleb@mail.test')
  const warning = () => step('Войти в другой аккаунт?')
  await expect(warning()).toContainText('Изменения ещё не отправлены.')
  await press(warning(), 'Отмена')
  await expect(signInStep()).toContainText(`Сессия ${email} завершилась.`)
  await expect(problem()).toHaveCount(0)
  expect(await page.evaluate(readKind)).toBe('signInRequired')

  // Steady was closed while the person was in the browser: the return starts it, asks the same and finishes the
  // sign-in, or finds it started again.
  await toBrowser(signInStep())
  const stranger = google.googleReturns('gleb@mail.test')
  await app.close()
  await open(stranger)
  await expect(warning()).toContainText('Изменения ещё не отправлены.')
  expect(await page.evaluate(readKind)).toBe('signInRequired')
  await press(warning(), 'Отмена')
  await expect(signInStep()).toContainText(`Сессия ${email} завершилась.`)
  await toBrowser(signInStep())
  const address = google.googleReturns(email)
  await app.close()
  expect(existsSync(join(scratch, 'profile', 'provider-sign-in.enc'))).toBe(true)
  await open()
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  app.openWith(address)
  await expect(notice()).toHaveText(`Вы вошли как ${email}. Google привязан к аккаунту`)
  expect(await page.evaluate(readKind)).toBe('signedIn')
  await expect(page.getByRole('checkbox', { name: 'Выполнено: ' + accountTask })).toBeVisible()
  expect(existsSync(join(scratch, 'profile', 'provider-sign-in.enc'))).toBe(false)
  console.log(
    'The packaged app signed in through Google: a cancel, no network and a foreign address, the code from the letter, a new account and one there was, the ways to sign in, a closed session and a return to an app that was closed.',
  )
} catch (error) {
  const secret = fixture?.env.STEADY_TEST_PASSWORD
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error)
  throw new Error(secret ? message.replaceAll(secret, '[redacted]') : message)
} finally {
  await app?.close()
  fixture?.close()
  forgetBundle()
  await rm(scratch, { recursive: true, force: true })
}

function readKind() {
  return window.steady.getAccountContext().then(({ kind }) => kind)
}
async function lastCode(purpose, email) {
  await expect.poll(() => fixture.lastCode(purpose, email)).toBeTruthy()
  return fixture.lastCode(purpose, email)
}
async function linkIn(email) {
  const before = browsed()
  await press(method('Google'), 'Привязать')
  await expect.poll(browsed).toBe(before + 1)
  await expect(method('Google')).toContainText('Продолжите в браузере')
  comeBack(email)
  await expect(method('Google')).not.toContainText('Продолжите в браузере')
}
async function signInBy(email, password) {
  await press(page, 'Войти')
  await signInStep().getByLabel('Email').fill(email)
  await signInStep().getByLabel('Пароль').fill(password)
  await press(signInStep(), 'Войти')
  await expect(signInStep()).toHaveCount(0)
}
/** The window sees that the session is closed once it looks. */
async function openSettingsOfClosed() {
  await press(page, 'Аккаунт')
  const dialog = page.getByRole('dialog')
  await expect(dialog).toContainText('завершилась')
  await press(dialog, 'Настройки…')
  await expect(settings()).toContainText('Войдите снова, чтобы изменить способы входа.')
}
