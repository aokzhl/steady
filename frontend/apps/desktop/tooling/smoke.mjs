import { mkdtemp, rm } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { createServer } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { openPackagedApp } from './packaged-app.mjs'

import { expect } from '@playwright/test'

async function localReadinessFixture(ready) {
  const server = createServer((request, response) => {
    if (request.method !== 'GET' || request.url !== '/health/ready') {
      response.writeHead(404).end()
      return
    }

    response.writeHead(ready ? 200 : 503, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify({ status: ready ? 'ready' : 'unavailable' }))
  })

  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen)
    server.listen(0, '127.0.0.1', resolveListen)
  })

  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    close: () => server.close(),
  }
}

const useFixtures = process.argv.includes('--fixture')
const scratch = await mkdtemp(join(tmpdir(), 'steady-desktop-smoke-'))
const fixtures = []
let app

try {
  const env = { ...process.env }
  if (useFixtures) {
    const sso = await localReadinessFixture(true)
    fixtures.push(sso)
    const focus = await localReadinessFixture(false)
    fixtures.push(focus)
    env.STEADY_SSO_ORIGIN = sso.origin
    env.STEADY_FOCUS_ORIGIN = focus.origin
  }

  app = await openPackagedApp(scratch, env)
  const { window } = app
  await expect(window.getByRole('status', { name: 'Состояние sso' })).toHaveText('Доступен')
  await expect(window.getByRole('status', { name: 'Состояние Focus' })).toHaveText(
    useFixtures ? 'Недоступен' : 'Доступен',
  )
  expect(await window.evaluate(() => typeof window.require)).toBe('undefined')
  await window.getByRole('link', { name: 'Сегодня' }).press('Enter')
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
  await window.getByRole('link', { name: 'К сервисам Steady' }).press('Enter')
  await window.getByRole('link', { name: 'Сегодня' }).press('Enter')
  await expect(completed).toBeChecked()
  await title.press('Enter')
  await expect(time).toHaveValue(changedTime)
  console.log(
    `Packaged Steady.app verified with ${useFixtures ? 'local HTTP fixtures' : 'the Compose APIs'}.`,
  )
} finally {
  await app?.close()
  for (const fixture of fixtures) fixture.close()
  await rm(scratch, { recursive: true, force: true })
}

if (useFixtures) {
  const authSmoke = fileURLToPath(new URL('./auth-smoke.mjs', import.meta.url))
  execFileSync(process.execPath, [authSmoke, '--fixture'], { stdio: 'inherit' })
}
