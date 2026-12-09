import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { openPackagedApp } from './packaged-app.mjs'

const {
  STEADY_TEST_EMAIL: email,
  STEADY_TEST_PASSWORD: password,
  STEADY_TEST_ACCOUNT_ID: id,
  ...env
} = process.env
if (!email || !password || !id)
  throw new Error(
    'Provide STEADY_TEST_EMAIL, STEADY_TEST_PASSWORD and STEADY_TEST_ACCOUNT_ID for a confirmed test account.',
  )
const scratch = await mkdtemp(join(tmpdir(), 'steady-account-smoke-'))
let app
async function openToday() {
  app = await openPackagedApp(scratch, env)
  await app.window.getByRole('link', { name: 'Сегодня' }).click()
  return app.window
}

async function verifyAccount(page) {
  await page.getByRole('button', { name: 'Аккаунт', exact: true }).click()
  const account = await page.evaluate(() => window.steady.getAccount())
  expect(account?.id).toBe(id)
  expect(account?.email).toBeTruthy()
  await expect(page.getByRole('dialog').getByText(account.email, { exact: true })).toBeVisible()
}

try {
  const page = await openToday()
  await page.getByRole('button', { name: 'Войти' }).click()
  const form = page.getByRole('dialog')
  await form.getByLabel('Email').fill(email)
  await form.getByLabel('Пароль').fill(password + '-incorrect')
  await form.getByRole('button', { name: 'Войти' }).click()
  await expect(form.getByRole('alert')).toHaveText('Проверьте email и пароль.', { timeout: 15000 })
  await form.getByLabel('Пароль').fill(password)
  await form.getByRole('button', { name: 'Войти' }).click()
  await expect(form).toBeHidden({ timeout: 15000 })
  await verifyAccount(page)
  await app.close()
  app = undefined
  await verifyAccount(await openToday())
  console.log('Packaged Steady.app confirmed the same account with Focus after restart.')
} catch (error) {
  // Playwright may include the current form values in a failed assertion's page snapshot.
  const message = error instanceof Error ? error.message : String(error)
  throw new Error(message.replaceAll(password, '[redacted]'))
} finally {
  await app?.close()
  await rm(scratch, { recursive: true, force: true })
}
