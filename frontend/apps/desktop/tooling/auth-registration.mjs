import { randomUUID } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect } from '@playwright/test'

const step = (page, title) => page.getByRole('dialog', { name: title, exact: true })
const wrong = (code) => String((Number(code) + 1) % 1_000_000).padStart(6, '0')

async function openSignIn(page) {
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  await expect(step(page, 'Вход в Steady')).toBeVisible()
  return step(page, 'Вход в Steady')
}

async function trySignIn(page, email, password) {
  const form = await openSignIn(page)
  await form.getByLabel('Email').fill(email)
  await form.getByLabel('Пароль').fill(password)
  await form.getByRole('button', { name: 'Войти', exact: true }).click()
  return form
}

async function signOut(page) {
  await page.getByRole('button', { name: 'Аккаунт', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Выйти' }).click()
  const warning = step(page, 'Выйти из аккаунта?')
  await expect(warning).toContainText('Изменения задач ещё не отправлены.')
  await warning.getByRole('button', { name: 'Выйти' }).click()
  await expect(page.getByRole('button', { name: 'Войти', exact: true })).toBeEnabled()
  await expect(page.getByRole('dialog')).toHaveCount(0)
}

async function expectSignedIn(page, email) {
  await expect(page.getByRole('button', { name: 'Аккаунт', exact: true })).toBeEnabled()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Сегодня')
  const { kind, account } = await page.evaluate(() => window.steady.getAccountContext())
  expect([kind, account.email]).toEqual(['signedIn', email])
}

async function registerWithCode(page, fixture, email, password) {
  await (await openSignIn(page)).getByRole('button', { name: 'Создать аккаунт' }).click()
  const form = step(page, 'Регистрация')
  await form.getByLabel('Email').fill(email)
  await form.getByLabel('Пароль').fill('7 chars')
  await form.getByRole('button', { name: 'Создать аккаунт' }).click()
  await expect(form.getByRole('alert')).toHaveText('Пароль короче 8 символов.')
  await form.getByLabel('Пароль').fill(password)
  fixture.acceptMail(false)
  await form.getByRole('button', { name: 'Создать аккаунт' }).click()
  await expect(form.getByRole('alert')).toHaveText(
    'Не удалось отправить письмо с кодом. Повторите попытку.',
  )
  fixture.acceptMail(true)
  await form.getByRole('button', { name: 'Повторить' }).click()

  const confirm = step(page, 'Подтвердите email')
  await expect(confirm).toContainText(email)
  await expect(confirm.getByLabel('Код')).toBeFocused()
  await expect(confirm.getByRole('button', { name: /^Отправить код ещё раз через/ })).toBeDisabled()
  const code = fixture.lastCode('confirm', email)
  for (let attempt = 1; attempt <= 6; attempt += 1) {
    await confirm.getByLabel('Код').fill(wrong(code))
    await confirm.getByRole('button', { name: 'Подтвердить' }).click()
    await expect(confirm.getByRole('alert')).toHaveText(
      attempt <= 5 ? 'Неверный или истёкший код' : 'Слишком много попыток — запросите новый код',
    )
    // The refusal goes with the code it is about.
    await confirm.getByLabel('Код').fill('')
    await expect(confirm.getByRole('alert')).toHaveCount(0)
  }
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)

  // A sign-in before the confirmation leads to a new code.
  const signIn = await trySignIn(page, email, password + '-wrong')
  await expect(signIn.getByRole('alert')).toHaveText('Проверьте email и пароль.')
  fixture.passMinute()
  await signIn.getByLabel('Пароль').fill(password)
  await signIn.getByRole('button', { name: 'Войти', exact: true }).click()
  await expect(confirm).toBeVisible()
  await expect(confirm.getByRole('button', { name: /^Отправить код ещё раз через/ })).toBeDisabled()
  await expect(confirm.getByLabel('Код')).toHaveValue('')
  const next = fixture.lastCode('confirm', email)
  // As copied from a letter, with spaces around and inside.
  await confirm.getByLabel('Код').fill(` ${next.slice(0, 3)} ${next.slice(3)} `)
  await expect(confirm.getByLabel('Код')).toHaveValue(next)
  await confirm.getByRole('button', { name: 'Подтвердить' }).click()
  await expectSignedIn(page, email)
}

const unsentTask = 'Задача до сброса'

async function resetWithCode(page, fixture, email, oldPassword, password) {
  // The task waits in the file of the account, as the fixture has no PowerSync. sso closes the
  // session, and the account keeps the task until the new password signs in.
  await page.getByLabel('Новая задача').fill(unsentTask)
  await page.getByLabel('Новая задача').press('Enter')
  await expect(page.getByRole('checkbox', { name: 'Выполнено: ' + unsentTask })).toBeVisible()
  fixture.closeSessions()
  await page.getByRole('button', { name: 'Аккаунт', exact: true }).click()
  const lapsed = step(page, 'Вход в Steady')
  await expect(lapsed).toContainText(`Сессия ${email} завершилась.`)
  await lapsed.getByRole('button', { name: 'Забыли пароль?' }).click()
  const form = step(page, 'Восстановление пароля')
  await form.getByLabel('Email').fill(email)
  await form.getByRole('button', { name: 'Получить код' }).click()
  await expect(form.getByLabel('Код')).toBeFocused()
  await expect(form).toContainText(email)
  await form.getByLabel('Код').fill(fixture.lastCode('reset', email))
  await form.getByLabel('Новый пароль').fill('7 chars')
  await form.getByRole('button', { name: 'Сменить пароль' }).click()
  await expect(form.getByRole('alert')).toHaveText('Пароль короче 8 символов.')
  await form.getByLabel('Новый пароль').fill(password)
  await form.getByRole('button', { name: 'Сменить пароль' }).click()
  await expectSignedIn(page, email)
  await expect(page.getByRole('checkbox', { name: 'Выполнено: ' + unsentTask })).toBeVisible()

  await signOut(page)
  const signIn = await trySignIn(page, email, oldPassword)
  await expect(signIn.getByRole('alert')).toHaveText('Проверьте email и пароль.')
  await signIn.getByLabel('Пароль').fill(password)
  await signIn.getByRole('button', { name: 'Войти', exact: true }).click()
  await expectSignedIn(page, email)
}

async function expectNotOnDisk(directory, secrets) {
  for (const entry of await readdir(directory, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue
    const file = join(entry.parentPath, entry.name)
    const content = await readFile(file).catch(() => Buffer.alloc(0))
    if (secrets.some((secret) => content.includes(secret)))
      throw new Error('A password reached the disk: ' + file)
  }
}

/** A guest registers, confirms the email and later resets the password, on the stubs of sso. */
export async function verifyRegistration(page, fixture, profile) {
  const email = 'new@example.test'
  const [password, nextPassword] = [randomUUID(), randomUUID()]
  try {
    await registerWithCode(page, fixture, email, password)
    await resetWithCode(page, fixture, email, password, nextPassword)
    await expectNotOnDisk(profile, [password, nextPassword])
  } catch (error) {
    // A failed assertion may quote the form.
    const message = error instanceof Error ? error.message : String(error)
    throw new Error(
      message.replaceAll(password, '[redacted]').replaceAll(nextPassword, '[redacted]'),
    )
  }
}
