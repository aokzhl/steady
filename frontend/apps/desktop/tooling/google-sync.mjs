// The sign-in through Google (#401) in the packaged app on the stand, with the real sso and its stand-in for Google.
// The page of the stand-in is fetched and not shown, and Steady is opened with the address the page of sso has. Run by
// `task-sync-smoke.mjs`.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { guestImport, leaveGuestData } from './guest-fixtures.mjs'
import { forgetBundle, openPackagedApp } from './packaged-app.mjs'
import { codeFor, completion, createTask, env, focusSql } from './sync-stand.mjs'

const step = (page, title) => page.getByRole('dialog', { name: title, exact: true })
const press = (scope, name) => scope.getByRole('button', { name, exact: true }).click()
const notice = (page) => page.getByRole('group', { name: 'Уведомление' })
const eventually = (read) => expect.poll(read, { timeout: 60_000 })
const settings = (page) => step(page, 'Настройки')
const method = (page, name) =>
  settings(page)
    .getByRole('region', { name: 'Способы входа' })
    .getByRole('listitem')
    .filter({
      hasText: new RegExp('^' + name),
    })
const ownerOf = (title) =>
  focusSql(`SELECT COALESCE(min(owner_id::text), '') FROM tasks WHERE title = '${title}'`)
const kindOf = (page) =>
  page.evaluate(() => window.steady.getAccountContext().then(({ kind }) => kind))

/** What the browser does once the person has chosen: the address of Steady that the page of sso opens. */
async function throughGoogle(address, person) {
  const choice = new URLSearchParams(person)
  const google = await fetch(`${address}&${choice}`, { redirect: 'manual' })
  const callback = google.headers.get('location')
  const page = await (await fetch(callback, { headers: { connection: 'close' } })).text()
  const [, back] = /content="0;url=([^"]+)"/.exec(page)
  return back.replaceAll('&amp;', '&')
}

/** Presses what opens the browser, and comes back as `person`. */
async function chooseGoogle(app, begin, person) {
  const before = app.log.length
  await begin()
  const opened = () => app.log.slice(before).find((line) => line.startsWith('Steady opens '))
  await eventually(() => opened() !== undefined).toBe(true)
  app.openWith(await throughGoogle(opened().slice('Steady opens '.length), person))
}
async function continueWithGoogle(app, person) {
  const page = app.window
  if (!(await step(page, 'Вход в Steady').isVisible())) await press(page, 'Войти')
  await chooseGoogle(app, () => press(step(page, 'Вход в Steady'), 'Продолжить с Google'), person)
}
async function openSettings(page) {
  await press(page, 'Аккаунт')
  await press(page.getByRole('dialog'), 'Настройки…')
  await expect(method(page, 'Пароль')).toContainText(/задан/i, { timeout: 30_000 })
}
async function signOut(page) {
  await press(page, 'Аккаунт')
  await press(page.getByRole('dialog'), 'Выйти')
  await expect(page.getByRole('button', { name: 'Войти', exact: true })).toBeEnabled()
}

/** Runs with `accountA` of `task-sync-smoke.mjs`, in profiles of its own, and leaves A as it was. */
export async function checkGoogle({ accountA }) {
  const number = Date.now()
  const gmail = { person: 'gmail', sub: number, email: `p${number}@gmail.com` }
  const other = { person: 'other', sub: number + 1, email: `o${number}@mail.test` }
  const password = crypto.randomUUID()
  const [moved, mine, left] = ['Google: перенос', 'Google: после пароля', 'Google: без сессии']
  const [first, second] = await Promise.all(
    ['first', 'second'].map((name) => mkdtemp(join(tmpdir(), `steady-google-${name}-`))),
  )
  let app
  let elsewhere
  try {
    // 1. A guest creates an account through Google, moves into it and meets it on another Mac.
    app = await openPackagedApp(first, { ...process.env })
    const page = app.window
    page.setDefaultTimeout(30_000)
    await createTask(page, moved)
    await continueWithGoogle(app, gmail)
    const question = step(page, 'Аккаунта с этим Google ещё нет')
    await expect(question).toContainText(gmail.email, { timeout: 30_000 })
    await press(question, 'Создать аккаунт')
    await expect(guestImport(page)).toContainText(gmail.email)
    await press(guestImport(page), 'Перенести')
    await expect(guestImport(page)).toHaveCount(0, { timeout: 30_000 })
    await eventually(() => ownerOf(moved)).not.toBe('')
    const owner = ownerOf(moved)
    elsewhere = await openPackagedApp(second, { ...process.env })
    const far = elsewhere.window
    far.setDefaultTimeout(30_000)
    await continueWithGoogle(elsewhere, gmail)
    await expect(completion(far, moved)).toBeVisible({ timeout: 60_000 })
    await expect(notice(far)).toHaveCount(0)

    // 2. A password of the settings keeps this Mac in the account and closes the other one.
    await openSettings(page)
    await press(method(page, 'Пароль'), 'Задать…')
    const setting = step(page, 'Задать пароль')
    await setting.getByLabel('Код').fill(await codeFor(gmail.email, 'Восстановление пароля Steady'))
    await setting.getByLabel('Новый пароль').fill(password)
    await press(setting, 'Задать пароль')
    await expect(method(page, 'Пароль')).toContainText('Задан', { timeout: 30_000 })
    await press(settings(page), 'Отмена')
    await createTask(page, mine)
    await eventually(() => ownerOf(mine)).toBe(owner)
    await openSettings(far)
    await press(method(far, 'Google'), 'Отвязать…')
    await press(step(far, 'Отвязать Google?'), 'Отвязать')
    await expect(settings(far)).toContainText('Сессия завершилась. Войдите снова')
    await press(settings(far), 'Отмена')
    expect(await kindOf(far)).toBe('signInRequired')

    // 3. Another Google warns of what is not sent, a stay leaves all as it is, and the own one sends it.
    await createTask(far, left)
    await expect(completion(far, left)).toBeVisible()
    await press(far, 'Войти')
    const stranger = { ...gmail, sub: number + 2, email: `s${number}@gmail.com` }
    await continueWithGoogle(elsewhere, stranger)
    await press(step(far, 'Аккаунта с этим Google ещё нет'), 'Создать аккаунт')
    const warning = step(far, 'Войти в другой аккаунт?')
    await expect(warning).toContainText('Изменения ещё не отправлены.')
    await press(warning, 'Отмена')
    await press(step(far, 'Аккаунта с этим Google ещё нет'), 'Закрыть')
    expect(ownerOf(left)).toBe('')
    await continueWithGoogle(elsewhere, gmail)
    await expect(step(far, 'Вход через Google')).toHaveCount(0, { timeout: 30_000 })
    await eventually(() => ownerOf(left)).toBe(owner)
    await elsewhere.close()
    elsewhere = undefined

    // 4. A Google with another email is proved by a code and linked to an account there was, whose sign-in leaves
    // the data of the guest with the guest.
    await signOut(page)
    const guests = 'Google: остаётся у гостя'
    await createTask(page, guests)
    await continueWithGoogle(app, other)
    const proof = step(page, 'Подтвердите email')
    await expect(proof).toContainText(other.email)
    await proof
      .getByLabel('Код')
      .fill(await codeFor(other.email, 'Код для входа в Steady через Google'))
    await press(proof, 'Подтвердить')
    await press(question, 'Войти в существующий')
    const form = step(page, 'Вход в Steady')
    await form.getByLabel('Email').fill(accountA.email)
    await form.getByLabel('Пароль').fill(accountA.password)
    await press(form, 'Войти')
    await leaveGuestData(page)
    await expect(notice(page)).toHaveText(
      `Вы вошли как ${accountA.email}. Google привязан к аккаунту`,
    )
    await expect(completion(page, guests)).toHaveCount(0)
    expect(ownerOf(guests)).toBe('')

    // 5. The Google of the other account is refused, and the own one unlinked; it knows no account then.
    await openSettings(page)
    await press(method(page, 'Google'), 'Отвязать…')
    await press(step(page, 'Отвязать Google?'), 'Отвязать')
    await expect(method(page, 'Google')).toContainText('Не привязан')
    await chooseGoogle(app, () => press(method(page, 'Google'), 'Привязать'), gmail)
    await expect(settings(page).getByRole('alert')).toContainText(
      'Этот Google уже привязан к другому аккаунту.',
    )
    await press(settings(page), 'Отмена')
    await signOut(page)
    await expect(completion(page, guests)).toBeVisible()
  } catch (error) {
    // A failed assertion may quote the form.
    const message = error instanceof Error ? (error.stack ?? error.message) : String(error)
    const secrets = [password, env('STEADY_TEST_PASSWORD')]
    throw new Error(
      secrets.reduce((text, secret) => text.replaceAll(secret, '[redacted]'), message),
    )
  } finally {
    await elsewhere?.close()
    await app?.close()
    forgetBundle()
    await Promise.all(
      [first, second].map((directory) => rm(directory, { recursive: true, force: true })),
    )
  }
}
