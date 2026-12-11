import { mkdtemp, rm } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { openPackagedApp } from './packaged-app.mjs'

import { expect } from '@playwright/test'

// The guest works without sso and Focus; a running local backend stays out of the check.
async function unavailableServices() {
  const server = createServer((_request, response) => response.writeHead(503).end())
  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen)
    server.listen(0, '127.0.0.1', resolveListen)
  })

  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    close: () => server.close(),
  }
}

const scratch = await mkdtemp(join(tmpdir(), 'steady-desktop-smoke-'))
let services
let app

try {
  services = await unavailableServices()
  app = await openPackagedApp(scratch, {
    ...process.env,
    STEADY_SSO_ORIGIN: services.origin,
    STEADY_FOCUS_ORIGIN: services.origin,
  })
  const { window } = app
  expect(await window.evaluate(() => typeof window.require)).toBe('undefined')
  const title = window.getByRole('button', { name: 'Подготовить план на день' })
  const completed = window.getByRole('checkbox', { name: 'Отметить выполнение' })
  await completed.press('Space')
  await expect(completed).toBeChecked()
  await title.press('Enter')
  const time = window.getByLabel('Плановое время')
  await expect(time).toBeFocused()
  await time.press('ArrowUp')
  const changedTime = await time.inputValue()
  expect(changedTime).not.toBe('09:00')
  const blocker = new DatabaseSync(join(scratch, 'profile', 'demo-task.sqlite'))
  try {
    blocker.exec('BEGIN IMMEDIATE')
    await window.getByRole('button', { name: 'Готово' }).press('Enter')
    await expect(window.getByRole('alert')).toHaveText(
      'Не удалось сохранить задачу. Повторите попытку.',
    )
    await expect(time).toHaveValue(changedTime)
  } finally {
    blocker.close()
  }

  await window.getByRole('button', { name: 'Готово' }).press('Enter')
  await expect(title).toBeFocused()
  await expect(completed).toBeChecked()
  await title.press('Enter')
  await expect(
    window.getByRole('complementary', { name: 'Детали задачи' }).getByText('Выполнено'),
  ).toBeVisible()
  await expect(time).toHaveValue(changedTime)
  await time.press('ArrowUp')
  await time.press('Escape')
  await expect(title).toBeFocused()
  await title.press('Enter')
  await expect(time).toHaveValue(changedTime)
  await time.press('Escape')
  await window.getByRole('button', { name: 'Инструменты времени' }).press('Enter')
  await expect(window.getByRole('dialog')).toBeVisible()
  await window.keyboard.press('Escape')
  await expect(completed).toBeChecked()
  await window.reload()
  await expect(completed).toBeChecked()
  await title.press('Enter')
  await expect(time).toHaveValue(changedTime)
  console.log('Packaged Steady.app verified with local HTTP fixtures.')
} finally {
  await app?.close()
  services?.close()
  await rm(scratch, { recursive: true, force: true })
}

const authSmoke = fileURLToPath(new URL('./auth-smoke.mjs', import.meta.url))
execFileSync(process.execPath, [authSmoke], { stdio: 'inherit' })
