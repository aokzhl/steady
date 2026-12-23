// «Настройки» in the packaged app (#238): the name of the guest, the theme over a restart and the general
// settings of the pomodoro. The scenario `settings` of `run-smoke.mjs`.
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { unavailableServices } from './guest-fixtures.mjs'
import { openPackagedApp } from './packaged-app.mjs'

import { expect } from '@playwright/test'

const settingsOf = (window) => window.getByRole('dialog', { name: 'Настройки' })
const nameOf = (window) => settingsOf(window).getByLabel('Имя профиля')
const theme = (window, name) => settingsOf(window).getByRole('radio', { name })
const signIn = (window) => window.getByRole('button', { name: 'Войти' })
/** The window follows the theme of the app: Playwright would keep it light. */
const followApp = (window) => window.emulateMedia({ colorScheme: null })

async function openSettings(window) {
  await signIn(window).click()
  await window.getByRole('dialog').getByRole('button', { name: 'Настройки…' }).click()
  await expect(settingsOf(window)).toBeVisible()
}

const scratch = await mkdtemp(join(tmpdir(), 'steady-settings-smoke-'))
let services
let app

try {
  services = await unavailableServices()
  const env = {
    ...process.env,
    STEADY_SSO_ORIGIN: services.origin,
    STEADY_FOCUS_ORIGIN: services.origin,
    STEADY_SYNC_ORIGIN: services.origin,
  }
  app = await openPackagedApp(scratch, env)
  let { window } = app
  window.setDefaultTimeout(15_000)
  await followApp(window)

  // The name: empty at first, at most 48 characters, and only with «Сохранить».
  await openSettings(window)
  await expect(nameOf(window)).toHaveValue('')
  await expect(nameOf(window)).toHaveAttribute('placeholder', 'Гость')
  await expect(settingsOf(window)).toContainText('Гость: данные только на этом Mac')
  await nameOf(window).fill('Анна')
  await window.keyboard.press('Escape')
  await expect(settingsOf(window)).toBeHidden()
  await expect(signIn(window)).toBeFocused()
  await openSettings(window)
  await expect(nameOf(window)).toHaveValue('')
  // What does not fit is not taken, and what was there stays.
  await nameOf(window).fill('🦊'.repeat(48))
  await nameOf(window).press('ArrowLeft')
  await nameOf(window).pressSequentially('я')
  await expect(nameOf(window)).toHaveValue('🦊'.repeat(48))
  await nameOf(window).fill(' Анна ')
  await nameOf(window).press('Enter')
  await expect(settingsOf(window)).toBeHidden()

  // The theme shows at once, whatever becomes of the dialog, and the next start opens in it.
  await openSettings(window)
  await expect(nameOf(window)).toHaveValue('Анна')
  await expect(theme(window, 'Как в системе')).toBeChecked()
  const page = window.locator('html')
  for (const [name, shown] of [
    ['Светлая', 'light'],
    ['Тёмная', 'dark'],
  ]) {
    await theme(window, name).check()
    await expect(page).toHaveAttribute('data-color-theme', shown)
  }
  // The general settings are the ones of «Фокус», and the dialog stays under them.
  await settingsOf(window).getByRole('button', { name: 'Параметры помодоро…' }).click()
  const plan = window.getByRole('dialog', { name: 'Параметры помодоро' })
  await plan.getByLabel('Работа, мин').fill('40')
  await plan.getByRole('button', { name: 'Сохранить' }).click()
  await expect(settingsOf(window)).toContainText('4 × 40 мин')
  await settingsOf(window).getByRole('button', { name: 'Отмена' }).click()
  await window.getByRole('button', { name: 'Фокус', exact: true }).click()
  await expect(window.getByText('4 × 40 мин', { exact: false }).first()).toBeVisible()
  await app.close()
  expect(JSON.parse(await readFile(join(scratch, 'profile', 'settings.json'), 'utf8'))).toEqual({
    theme: 'dark',
  })

  app = await openPackagedApp(scratch, env)
  window = app.window
  window.setDefaultTimeout(15_000)
  await followApp(window)
  await expect(window.locator('html')).toHaveAttribute('data-color-theme', 'dark')
  await openSettings(window)
  await expect(nameOf(window)).toHaveValue('Анна')
  await expect(theme(window, 'Тёмная')).toBeChecked()
  // The sign-in comes in their place, with what was typed kept.
  await nameOf(window).fill('Аня')
  await settingsOf(window).getByRole('button', { name: 'Войти' }).click()
  await expect(window.getByRole('dialog', { name: 'Вход в Steady' })).toBeVisible()
  await window.getByRole('dialog').getByRole('button', { name: 'Настройки…' }).click()
  await expect(nameOf(window)).toHaveValue('Аня')
  console.log(
    'The packaged app kept the name of the guest and the theme over a restart, opened in the theme, and showed the general pomodoro settings in «Настройки» and «Фокус».',
  )
} finally {
  await app?.close()
  await services?.close?.()
  await rm(scratch, { recursive: true, force: true })
}
