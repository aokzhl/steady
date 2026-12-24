// The acceptance of the account (#195, MVP 6 and 9–11) in the packaged app on the stand: a guest registers with
// a code from a letter, moves into the new account and meets it on a second Mac, two accounts keep their
// data and sessions apart, and a password is reset. Run by `task-sync-smoke.mjs`.
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { guestImport, leaveGuestData } from './guest-fixtures.mjs'
import { openPackagedApp } from './packaged-app.mjs'
import { completion, createTask, env, focusSql, startDeviceLink, today } from './sync-stand.mjs'

const main = (page) => page.getByRole('main')
/** The row of a task, whose name goes on with its labels. */
const row = (page, title) => main(page).getByRole('button', { name: new RegExp('^' + title) })
const step = (page, title) => page.getByRole('dialog', { name: title, exact: true })
const shelf = (page) => page.getByRole('region', { name: 'Активная сессия фокуса' })
const inShelf = (page, name) => shelf(page).getByRole('button', { name, exact: true })
const rail = (page, name) =>
  page.getByRole('navigation', { name: 'Разделы Steady' }).getByRole('button', { name })
const eventually = (read) => expect.poll(read, { timeout: 60_000 })
const history = (page) =>
  page
    .getByRole('complementary', { name: 'Детали задачи' })
    .getByRole('region', { name: 'История фокуса' })
    .getByRole('listitem')

/** The code of the last letter with `subject` to `email`, which Mailpit has caught. */
async function codeFor(email, subject) {
  const read = async (path) => (await fetch(env('STEADY_MAIL_ORIGIN') + '/api/v1/' + path)).json()
  let letter
  await expect
    .poll(
      async () => {
        const { messages } = await read('search?query=' + encodeURIComponent(`to:"${email}"`))
        letter = messages.find((message) => message.Subject === subject)
        return letter !== undefined
      },
      { timeout: 15_000 },
    )
    .toBe(true)
  const { Text: text } = await read('message/' + letter.ID)
  return /^\d{6}$/m.exec(text.replaceAll('\r', ''))[0]
}

/** The seconds a session shows. */
async function shownSeconds(page) {
  const [minutes, seconds] = (await shelf(page).getByRole('timer').textContent()).split(':')
  return Number(minutes) * 60 + Number(seconds)
}

async function start(page, title, tool) {
  await main(page)
    .getByRole('button', { name: 'Инструменты времени: ' + title })
    .click()
  await page.getByRole('menuitem', { name: tool, exact: true }).click()
  await expect(shelf(page)).toContainText(title)
}

async function openSignIn(page) {
  await page.getByRole('button', { name: 'Войти', exact: true }).click()
  return step(page, 'Вход в Steady')
}
async function signIn(page, { email, password }) {
  const form = await openSignIn(page)
  await form.getByLabel('Email').fill(email)
  await form.getByLabel('Пароль').fill(password)
  await form.getByRole('button', { name: 'Войти', exact: true }).click()
  await expect(form).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Аккаунт', exact: true })).toBeEnabled()
}
/** Signs out; with changes that wait it is warned of them. */
async function signOut(page, { warned = false } = {}) {
  await page.getByRole('button', { name: 'Аккаунт', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Выйти' }).click()
  if (warned) {
    const warning = step(page, 'Выйти из аккаунта?')
    await expect(warning).toContainText('Изменения ещё не отправлены.')
    await warning.getByRole('button', { name: 'Выйти' }).click()
  }
  await expect(page.getByRole('button', { name: 'Войти', exact: true })).toBeEnabled()
}
/** The minutes the next pomodoro of the open space takes, as «Фокус» shows them. */
async function expectPlan(page, minutes) {
  // The place of the account is read first.
  await expect(rail(page, 'Задачи')).toHaveAttribute('aria-current', 'page')
  await rail(page, 'Фокус').click()
  await main(page).getByRole('radio', { name: 'Помодоро', exact: true }).check({ force: true })
  await expect(main(page)).toContainText(`4 × ${minutes} мин`)
  await rail(page, 'Задачи').click()
}

/** Runs with `accountA` of `task-sync-smoke.mjs`, in profiles of its own. */
export async function checkAccount({ accountA }) {
  const accountC = { email: `${randomUUID()}@example.test`, password: randomUUID() }
  const secrets = [accountC.password, accountC.password + '-new']
  const [mine, other] = await Promise.all(
    ['mine', 'other'].map((name) => mkdtemp(join(tmpdir(), `steady-account-${name}-`))),
  )
  const link = await startDeviceLink()
  let app
  let second
  try {
    app = await openPackagedApp(mine, { ...process.env, ...link.env })
    const page = app.window
    page.setDefaultTimeout(30_000)

    // 1. The guest has a task with a project and a label, a pomodoro of it, settings and a stopwatch on.
    const [report, unsent] = ['Приёмка: отчёт', 'Приёмка: без сети']
    await expect(main(page).getByRole('textbox', { name: 'Новая задача' })).toBeVisible()
    await page.evaluate(
      async ([title, day]) => {
        const { steady } = window
        const { scope } = await steady.getAccountContext()
        const project = await steady.createProject(scope, 'Приёмка')
        const label = await steady.createLabel(scope, 'приёмка')
        const input = { title, day, project: project.id, labels: [label.id] }
        await steady.createTask(scope, input)
        await steady.savePomodoroPlan(scope, {
          ...{ work: 50, shortBreak: 5, longBreak: 15, intervals: 4, longBreakAfter: 4 },
          ...{ autoBreak: false, autoNext: false },
        })
      },
      [report, today],
    )
    await start(page, report, 'Помодоро')
    await expect(shelf(page).getByRole('timer')).not.toHaveText('50:00')
    await inShelf(page, 'Стоп').click()
    await expect(shelf(page)).toHaveCount(0)
    await start(page, report, 'Секундомер')
    await eventually(() => shownSeconds(page)).toBeGreaterThanOrEqual(1)

    // 2. They register C, confirm the code of the letter and agree to move.
    await (await openSignIn(page)).getByRole('button', { name: 'Создать аккаунт' }).click()
    const registration = step(page, 'Регистрация')
    await registration.getByLabel('Email').fill(accountC.email)
    await registration.getByLabel('Пароль').fill(accountC.password)
    await registration.getByRole('button', { name: 'Создать аккаунт' }).click()
    const confirmation = step(page, 'Подтвердите email')
    // sso hashes the password and sends the letter: seconds on the machines of CI.
    await expect(confirmation).toContainText(accountC.email, { timeout: 30_000 })
    await confirmation
      .getByLabel('Код')
      .fill(await codeFor(accountC.email, 'Подтвердите email в Steady'))
    await confirmation.getByRole('button', { name: 'Подтвердить' }).click()
    await expect(guestImport(page)).toContainText(accountC.email)
    await expect(guestImport(page).getByRole('listitem')).toHaveText([
      'Задачи 1 задача',
      'Результаты 1 результат',
      'Настройки помодоро Перенести',
    ])
    await guestImport(page).getByRole('button', { name: 'Перенести', exact: true }).click()
    await expect(guestImport(page)).toHaveCount(0, { timeout: 30_000 })

    // 3. C has all of it here and on another Mac, and the stopwatch is not among it.
    await expect(shelf(page)).toHaveCount(0)
    await row(page, report).click()
    await expect(history(page)).toHaveText([/^Помодоро/])
    await expectPlan(page, 50)
    const ownerOf = (title) =>
      focusSql(`SELECT count(*) || ' ' || COALESCE(min(owner_id::text), '') FROM tasks
        WHERE title = '${title}'`)
    await eventually(() => ownerOf(report).split(' ')[0]).toBe('1')
    const idC = ownerOf(report).split(' ')[1]
    expect(idC).not.toBe(accountA.id)
    second = await openPackagedApp(other, { ...process.env })
    second.window.setDefaultTimeout(30_000)
    await signIn(second.window, accountC)
    await expect(row(second.window, report)).toBeVisible({ timeout: 60_000 })
    await row(second.window, report).click()
    await expect(history(second.window)).toHaveText([/^Помодоро/], { timeout: 30_000 })
    // The general settings are of a device.
    await expectPlan(second.window, 25)
    await second.close()
    second = undefined

    // 4. C leaves with a pomodoro on and a task that is not sent, and A signs in.
    await eventually(() => page.evaluate(() => window.steady.readUnsentTaskChanges())).toBe(0)
    await start(page, report, 'Помодоро')
    await eventually(() => shownSeconds(page)).toBeLessThanOrEqual(50 * 60 - 2)
    await link.offline()
    await createTask(page, unsent)
    await expect(completion(page, unsent)).toBeVisible()
    const left = await shownSeconds(page)
    await signOut(page, { warned: true })
    await link.online()
    await signIn(page, accountA)
    await expect(page.getByRole('dialog')).toHaveCount(0)
    await expect(shelf(page)).toHaveCount(0)
    for (const title of [report, unsent]) await expect(page.getByText(title)).toHaveCount(0)
    await expectPlan(page, 25)
    // oxlint-disable-next-line playwright/no-wait-for-timeout -- nothing tells that nothing was sent
    await page.waitForTimeout(3000)
    expect(ownerOf(unsent)).toBe('0')

    // 5. Back in C the pomodoro stands where it was, and the task leaves as C.
    await signOut(page)
    await signIn(page, accountC)
    await expect(inShelf(page, 'Продолжить')).toBeVisible()
    expect(Math.abs((await shownSeconds(page)) - left)).toBeLessThanOrEqual(1)
    await eventually(() => ownerOf(unsent)).toBe('1 ' + idC)
    await inShelf(page, 'Продолжить').click()
    await eventually(() => shownSeconds(page)).toBeLessThan(left - 1)

    // 6. The guest goes on with their stopwatch and keeps its time.
    await eventually(() => page.evaluate(() => window.steady.readUnsentTaskChanges())).toBe(0)
    await signOut(page)
    await expect(row(page, report)).toHaveCount(0)
    await expect(shelf(page)).toContainText(report)
    const counted = await shownSeconds(page)
    await inShelf(page, 'Продолжить').click()
    await eventually(() => shownSeconds(page)).toBeGreaterThan(counted)
    await inShelf(page, 'Стоп').click()
    await expect(shelf(page)).toHaveCount(0)

    // 7. A new password by a code signs in, and the old one does not any more.
    await (await openSignIn(page)).getByRole('button', { name: 'Забыли пароль?' }).click()
    const reset = step(page, 'Восстановление пароля')
    await reset.getByLabel('Email').fill(accountC.email)
    await reset.getByRole('button', { name: 'Получить код' }).click()
    await expect(reset.getByLabel('Код')).toBeFocused()
    await reset
      .getByLabel('Код')
      .fill(await codeFor(accountC.email, 'Восстановление пароля Steady'))
    await reset.getByLabel('Новый пароль').fill(secrets[1])
    await reset.getByRole('button', { name: 'Сменить пароль' }).click()
    await expect(guestImport(page).getByRole('listitem')).toHaveText(['Результаты 1 результат'])
    await leaveGuestData(page)
    await expect(row(page, report)).toBeVisible()
    await signOut(page)
    const form = await openSignIn(page)
    await form.getByLabel('Email').fill(accountC.email)
    await form.getByLabel('Пароль').fill(secrets[0])
    await form.getByRole('button', { name: 'Войти', exact: true }).click()
    await expect(form.getByRole('alert')).toHaveText('Проверьте email и пароль.')
    // Each result is in Focus once, whatever was repeated.
    expect(
      focusSql(`SELECT count(*) || ' ' || count(DISTINCT session_id) FROM time_tool_results
        WHERE owner_id = '${idC}'`),
    ).toBe('1 1')
  } catch (error) {
    // A failed assertion may quote the form.
    const message = error instanceof Error ? (error.stack ?? error.message) : String(error)
    throw new Error(
      secrets.reduce((text, secret) => text.replaceAll(secret, '[redacted]'), message),
    )
  } finally {
    await second?.close()
    await app?.close()
    link.stop()
    await Promise.all(
      [mine, other].map((directory) => rm(directory, { recursive: true, force: true })),
    )
  }
}
