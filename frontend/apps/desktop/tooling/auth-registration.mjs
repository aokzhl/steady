import { randomUUID } from 'node:crypto'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { leaveGuestData, typeUnsavedDraft, unsaved, whileLocked } from './guest-fixtures.mjs'

const step = (page, title) => page.getByRole('dialog', { name: title, exact: true })
const wrong = (code) => String((Number(code) + 1) % 1_000_000).padStart(6, '0')

async function addTask(page, title) {
  await page.getByLabel('Новая задача').fill(title)
  await page.getByLabel('Новая задача').press('Enter')
  await expect(page.getByRole('checkbox', { name: 'Выполнено: ' + title })).toBeVisible()
}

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
  fixture.limitCodes(25 * 60)
  await signIn.getByLabel('Пароль').fill(password)
  await signIn.getByRole('button', { name: 'Войти', exact: true }).click()
  await expect(confirm).toContainText('Слишком много запросов. Повторите через 25 мин.')
  await expect(confirm).toContainText('Введите последний код, отправленный на ' + email)
  // At the registration the limit leaves a way to the last code.
  await confirm.getByRole('button', { name: 'Изменить email' }).click()
  await form.getByRole('button', { name: 'Создать аккаунт' }).click()
  await expect(form.getByRole('alert')).toHaveText(
    'Слишком много запросов. Повторите через 25 мин.',
  )
  await form.getByRole('button', { name: 'У меня есть код' }).click()
  await expect(confirm.getByLabel('Код')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  fixture.limitCodes(0)
  await trySignIn(page, email, password)
  await expect(confirm.getByRole('status')).toHaveText(`Код из 6 цифр отправлен на ${email}.`)
  await expect(confirm.getByRole('button', { name: /^Отправить код ещё раз через/ })).toBeDisabled()
  await expect(confirm.getByLabel('Код')).toHaveValue('')
  const next = fixture.lastCode('confirm', email)
  // As copied from a letter, with spaces around and inside.
  await confirm.getByLabel('Код').fill(` ${next.slice(0, 3)} ${next.slice(3)} `)
  await expect(confirm.getByLabel('Код')).toHaveValue(next)
  // sso accepts the code, but its answer is lost: the repeated code signs in all the same.
  fixture.loseNextAnswer()
  await confirm.getByRole('button', { name: 'Подтвердить' }).click()
  await expect(confirm.getByRole('alert')).toHaveText(
    'Не удалось проверить код. Повторите попытку.',
  )
  await confirm.getByRole('button', { name: 'Подтвердить' }).click()
  await expectSignedIn(page, email)
}

const unsentTask = 'Задача до сброса'

/** Goes from the sign-in to the end of a reset; what follows the code is up to the caller. */
async function enterResetCode(page, fixture, email, password) {
  await step(page, 'Вход в Steady').getByRole('button', { name: 'Забыли пароль?' }).click()
  const form = step(page, 'Восстановление пароля')
  await form.getByLabel('Email').fill(email)
  await form.getByRole('button', { name: 'Получить код' }).click()
  await expect(form.getByLabel('Код')).toBeFocused()
  await expect(form).toContainText('Код из 6 цифр отправлен на ' + email)
  await form.getByLabel('Код').fill(fixture.lastCode('reset', email))
  await form.getByLabel('Новый пароль').fill('7 chars')
  await form.getByRole('button', { name: 'Сменить пароль' }).click()
  await expect(form.getByRole('alert')).toHaveText('Пароль короче 8 символов.')
  await form.getByLabel('Новый пароль').fill(password)
  await form.getByRole('button', { name: 'Сменить пароль' }).click()
}

async function resetWithCode(page, fixture, email, oldPassword, password) {
  // The task waits in the file of the account, as the fixture has no PowerSync. sso closes the
  // session, and the account keeps the task until the new password signs in.
  await addTask(page, unsentTask)
  fixture.closeSessions()
  await page.getByRole('button', { name: 'Аккаунт', exact: true }).click()
  const lapsed = step(page, 'Вход в Steady')
  await expect(lapsed).toContainText(`Сессия ${email} завершилась.`)
  // A reset of another account warns of the tasks it leaves here, and may be left.
  const other = fixture.accounts[1].email
  await enterResetCode(page, fixture, other, password)
  const leaving = step(page, 'Войти в другой аккаунт?')
  await expect(leaving).toContainText('Изменения задач ещё не отправлены.')
  await leaving.getByRole('button', { name: 'Отмена' }).click()
  await expect(lapsed).toContainText('Пароль изменён. Войдите с новым паролем.')
  await expect(lapsed.getByLabel('Email')).toHaveValue(other)
  // The answer is lost and another password typed: the account has the first one, which signs in.
  fixture.loseNextAnswer()
  await enterResetCode(page, fixture, email, password)
  const form = step(page, 'Восстановление пароля')
  await expect(form.getByRole('alert')).toHaveText('Не удалось проверить код. Повторите попытку.')
  await form.getByLabel('Новый пароль').fill(password + '-other')
  await form.getByRole('button', { name: 'Сменить пароль' }).click()
  const account = step(page, 'Аккаунт Steady')
  await expect(account.getByRole('status')).toHaveText('Действует пароль, введённый в первый раз.')
  await account.getByRole('button', { name: 'Готово' }).click()
  await expectSignedIn(page, email)
  await expect(page.getByRole('checkbox', { name: 'Выполнено: ' + unsentTask })).toBeVisible()

  await signOut(page)
  const signIn = await trySignIn(page, email, oldPassword)
  await expect(signIn.getByRole('alert')).toHaveText('Проверьте email и пароль.')
  await signIn.getByLabel('Пароль').fill(password)
  await signIn.getByRole('button', { name: 'Войти', exact: true }).click()
  await expectSignedIn(page, email)
}

/** A guest who stays with an unsaved draft after the code signs in later with the new password. */
async function stayAfterCode(page, fixture, profile, email, password) {
  await signOut(page)
  fixture.passMinute()
  // The guest's file is open and written before it is locked.
  await addTask(page, 'Задача гостя')
  await whileLocked(join(profile, 'profile/guest/tasks.sqlite'), async () => {
    await typeUnsavedDraft(page, 'Черновик гостя')
    const signIn = await openSignIn(page)
    await enterResetCode(page, fixture, email, password)
    await unsaved(page).getByRole('button', { name: 'Остаться' }).click()
    await expect(signIn).toContainText('Пароль изменён. Войдите с новым паролем.')
    await signIn.getByRole('button', { name: 'Войти', exact: true }).click()
    await expect(unsaved(page)).toBeVisible()
  })
  await unsaved(page).getByRole('button', { name: 'Повторить' }).click()
  await leaveGuestData(page)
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
  const [password, nextPassword, lastPassword] = [randomUUID(), randomUUID(), randomUUID()]
  try {
    await registerWithCode(page, fixture, email, password)
    await resetWithCode(page, fixture, email, password, nextPassword)
    await stayAfterCode(page, fixture, profile, email, lastPassword)
    await expectNotOnDisk(profile, [password, nextPassword, lastPassword])
  } catch (error) {
    // A failed assertion may quote the form.
    const message = error instanceof Error ? error.message : String(error)
    const secrets = [password, nextPassword, lastPassword]
    throw new Error(
      secrets.reduce((text, secret) => text.replaceAll(secret, '[redacted]'), message),
    )
  }
}
