import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { openPackagedApp } from './packaged-app.mjs'
import { startSessionFixture } from './session-fixture.mjs'

const scratch = await mkdtemp(join(tmpdir(), 'steady-account-smoke-'))
let fixture
let app
let testPassword = ''

async function openToday(env) {
  app = await openPackagedApp(scratch, env)
  app.window.setDefaultTimeout(15000)
  await app.window.getByRole('link', { name: 'Сегодня' }).click()
  return app.window
}

async function verifyAccount(page, expected) {
  await page.getByRole('button', { name: 'Аккаунт', exact: true }).click()
  expect(await page.evaluate(() => window.steady.getAccount())).toEqual(expected)
  await expect(page.getByRole('dialog').getByText(expected.email, { exact: true })).toBeVisible()
}

async function signIn(page, address, { tryWrongPassword = false } = {}) {
  await page.getByRole('button', { name: 'Войти' }).click()
  const form = page.getByRole('dialog')
  await form.getByLabel('Email').fill(address)
  if (tryWrongPassword) {
    await form.getByLabel('Пароль').fill(testPassword + '-incorrect')
    await form.getByRole('button', { name: 'Войти' }).click()
    await expect(form.getByRole('alert')).toHaveText('Проверьте email и пароль.', {
      timeout: 15000,
    })
  }
  await form.getByLabel('Пароль').fill(testPassword)
  await form.getByRole('button', { name: 'Войти' }).click()
  await expect(form, 'Successful sign-in for ' + address).toBeHidden({ timeout: 15000 })
}

async function verifyConcurrentRefresh(page, account) {
  const initial = fixture.refreshFor(account)
  expect(initial).toBeTruthy()
  expect(fixture.refreshes).toEqual([])
  fixture.expireAccess()
  const accounts = await page.evaluate(() =>
    Promise.all([window.steady.getAccount(), window.steady.getAccount()]),
  )
  expect(accounts).toEqual([account, account])
  expect(fixture.refreshes).toEqual([initial])
}

async function verifyDeferredLogout(env, reopened, latestA, scopeA) {
  const [accountA, accountB] = fixture.accounts
  await expect.poll(() => fixture.logoutAttempts).toContain(latestA)
  await signIn(reopened, accountB.email)
  await expect(
    reopened.evaluate((scope) => window.steady.readDemoTask(scope), scopeA),
  ).rejects.toThrow()
  await expect(
    reopened.evaluate((scope) => window.steady.updateDemoTask(scope, { time: '18:30' }), scopeA),
  ).rejects.toThrow()
  await expect(reopened.getByText('09:00')).toBeVisible()
  await expect(reopened.getByRole('checkbox', { name: 'Отметить выполнение' })).not.toBeChecked()
  await verifyAccount(reopened, accountB)
  await app.close()
  app = undefined

  const attempts = fixture.logoutAttempts.length
  const next = await openToday(env)
  await verifyAccount(next, accountB)
  await expect.poll(() => fixture.logoutAttempts.length).toBeGreaterThan(attempts)
  fixture.acceptRevocations(true)
  await next.evaluate(() => window.dispatchEvent(new Event('online')))
  await expect.poll(() => fixture.revoked).toEqual([latestA])
  fixture.expireAccess()
  expect(await next.evaluate(() => window.steady.getAccount())).toEqual(accountB)

  const latestB = fixture.refreshFor(accountB)
  expect(latestB).toBeTruthy()
  fixture.acceptRevocations(false)
  await next.getByRole('button', { name: 'Выйти' }).click()
  await expect.poll(() => fixture.logoutAttempts).toContain(latestB)
  await app.close()
  app = undefined
  fixture.acceptRevocations(true)
  const guest = await openToday(env)
  await expect.poll(() => fixture.revoked).toEqual([latestA, latestB])
  await signIn(guest, accountA.email)
  await expect(guest.getByText('13:15')).toBeVisible()
  // An older renderer may have left these unverified values in this profile.
  await guest.evaluate((owner) => {
    localStorage.setItem('steady.last-account', JSON.stringify(owner))
    localStorage.setItem(
      'steady.demo-task.' + owner.id,
      JSON.stringify({ time: '18:30', completed: true }),
    )
  }, accountB)
  await app.close()
  app = undefined
  await writeFile(join(scratch, 'profile', 'account-session.enc'), 'Unreadable test vault')
  const locked = await openToday(env)
  await locked.getByRole('button', { name: 'Аккаунт', exact: true }).click()
  await expect(locked.getByRole('alert')).toBeVisible()
  await expect(locked.getByText(accountB.email, { exact: true })).toHaveCount(0)
  await expect(locked.locator('[aria-label="Задачи на сегодня"]')).toHaveCount(0)
}

try {
  if (process.argv.includes('--fixture')) fixture = await startSessionFixture(scratch)
  const {
    STEADY_TEST_EMAIL: email,
    STEADY_TEST_PASSWORD: password,
    STEADY_TEST_ACCOUNT_ID: id,
    ...env
  } = {
    ...process.env,
    ...fixture?.env,
  }
  if (!email || !password || !id)
    throw new Error(
      'Provide STEADY_TEST_EMAIL, STEADY_TEST_PASSWORD and STEADY_TEST_ACCOUNT_ID for a confirmed test account.',
    )
  testPassword = password
  const accountA = { email, id }
  const page = await openToday(env)
  const completed = page.getByRole('checkbox', { name: 'Отметить выполнение' })
  await completed.press('Space')
  await expect(completed).toBeChecked()
  if (fixture) {
    fixture.acceptSignIn(false)
    await page.getByRole('button', { name: 'Войти' }).click()
    const form = page.getByRole('dialog')
    await form.getByLabel('Email').fill(email)
    await form.getByLabel('Пароль').fill(password)
    await form.getByRole('button', { name: 'Войти' }).click()
    await expect(form.getByRole('alert')).toHaveText('Не удалось войти. Повторите попытку.')
    await expect(form.getByLabel('Email')).toHaveValue(email)
    await page.keyboard.press('Escape')
    await expect(completed).toBeChecked()
    fixture.acceptSignIn(true)
  }
  await signIn(page, email, { tryWrongPassword: true })
  await expect(completed).not.toBeChecked()
  await verifyAccount(page, accountA)
  if (fixture) {
    await verifyConcurrentRefresh(page, accountA)
    await page.getByRole('button', { name: 'Готово' }).click()
    await page.getByRole('button', { name: 'Подготовить план на день' }).click()
    await page.getByLabel('Плановое время').fill('13:15')
    await page.getByRole('button', { name: 'Готово' }).click()
  }
  await app.close()
  app = undefined
  fixture?.expireAccess()
  fixture?.acceptRefresh(false)

  const reopened = await openToday(env)
  if (fixture) {
    await reopened.getByRole('button', { name: 'Аккаунт', exact: true }).click()
    await expect(reopened.getByRole('alert')).toHaveText('Не удалось проверить аккаунт в Focus.')
    await expect(reopened.getByText('13:15')).toBeVisible()
    fixture.acceptRefresh(true)
    await reopened.getByRole('button', { name: 'Повторить' }).click()
    await expect(reopened.getByRole('alert')).toBeHidden()
    await reopened.getByRole('button', { name: 'Готово' }).click()
  }
  await verifyAccount(reopened, accountA)
  const latestA = fixture?.refreshFor(accountA)
  const scopeA = fixture
    ? (await reopened.evaluate(() => window.steady.getAccountContext())).scope
    : null
  if (fixture) {
    expect(fixture.refreshes).toHaveLength(2)
    expect(latestA).toBeTruthy()
    await expect(reopened.getByText('13:15')).toBeVisible()
  }
  await reopened.getByRole('button', { name: 'Выйти' }).click()
  await expect(reopened.getByRole('button', { name: 'Войти' })).toBeVisible()
  expect(await reopened.evaluate(() => window.steady.getAccount())).toBeNull()
  await expect(reopened.getByRole('checkbox', { name: 'Отметить выполнение' })).toBeChecked()
  if (fixture) {
    await verifyDeferredLogout(env, reopened, latestA, scopeA)
    console.log(
      'Packaged fixture verified single refresh, rotation after restart, guest/A/B task isolation and deferred logout on reconnect and startup.',
    )
  } else {
    await reopened.evaluate(() => window.steady.flushRevocations())
    console.log(
      'Packaged Steady.app confirmed the same account with Focus after restart, signed out and restored the guest task.',
    )
  }
} catch (error) {
  if (app)
    console.error(
      await app.window
        .locator('body')
        .innerText()
        .catch(() => 'Window closed'),
    )
  // Playwright may include the current form values in a failed assertion's page snapshot.
  const message = error instanceof Error ? error.message : String(error)
  throw new Error(testPassword ? message.replaceAll(testPassword, '[redacted]') : message)
} finally {
  await app?.close()
  fixture?.close()
  await rm(scratch, { recursive: true, force: true })
}
