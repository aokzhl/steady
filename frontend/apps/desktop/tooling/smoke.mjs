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

async function expectUnavailableTools(window) {
  const menu = window.getByRole('menu')
  await expect(menu).toBeVisible()
  for (const tool of ['Помодоро', 'Настроить помодоро…', 'Секундомер']) {
    const item = menu.getByRole('menuitem', { name: tool, exact: true })
    await expect(item).toBeDisabled()
    await expect(item).toHaveAccessibleDescription('Появится позже')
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
  const task = 'Подготовить план на день'
  const title = window.getByRole('button', { name: task, exact: true })
  const completed = window.getByRole('checkbox', { name: 'Выполнено: ' + task })
  const details = window.getByRole('complementary', { name: 'Детали задачи' })
  const chip = window.getByRole('button', { name: /^Расписание: / })
  const time = window.getByLabel('Время', { exact: true })
  const done = window.getByRole('button', { name: 'Готово' })
  await expect(title).toHaveAccessibleDescription('Сегодня, 09:00')
  // A wide window always shows the details of the selected guest task beside the list. The
  // window opens at 1280×820, but a smaller screen (as on CI runners) can make it narrower.
  await window.setViewportSize({ width: 1280, height: 820 })
  await expect(details).toBeVisible()
  await completed.press('Space')
  await expect(completed).toBeChecked()

  // The details open with the focus on the schedule chip; «Расписание» on the time field.
  await title.press('Enter')
  await expect(chip).toBeFocused()
  await expect(chip).toHaveAccessibleName('Расписание: Сегодня · 09:00')
  await chip.press('Enter')
  await expect(time).toBeFocused()
  await time.press('ArrowUp')
  const changedTime = await time.inputValue()
  expect(changedTime).not.toBe('09:00')
  const blocker = new DatabaseSync(join(scratch, 'profile', 'demo-task.sqlite'))
  try {
    blocker.exec('BEGIN IMMEDIATE')
    await done.press('Enter')
    await expect(window.getByRole('alert')).toHaveText(
      'Не удалось сохранить задачу. Повторите попытку.',
    )
    await expect(time).toHaveValue(changedTime)
  } finally {
    blocker.close()
  }
  await done.press('Enter')
  await expect(time).toBeHidden()
  await expect(chip).toBeFocused()
  await expect(chip).toHaveAccessibleName('Расписание: Сегодня · ' + changedTime)
  await chip.press('Escape')
  await expect(title).toBeFocused()
  await expect(details).toBeVisible()
  await expect(title).toHaveAccessibleDescription('Сегодня, ' + changedTime)

  // «Выполнить» in the details marks and unmarks the task together with its checkbox.
  await expect(completed).toBeChecked()
  await title.press('Enter')
  const unmark = details.getByRole('button', { name: 'Выполнено', exact: true })
  await unmark.press('Enter')
  await expect(completed).not.toBeChecked()
  const mark = details.getByRole('button', { name: 'Выполнить', exact: true })
  await mark.press('Enter')
  await expect(completed).toBeChecked()
  await expect(unmark).toBeVisible()

  // Escape and × leave «Расписание» without a change.
  for (const close of [
    () => time.press('Escape'),
    () => window.getByRole('button', { name: 'Закрыть', exact: true }).press('Enter'),
  ]) {
    await chip.press('Enter')
    await expect(time).toBeFocused()
    await time.press('ArrowUp')
    await close()
    await expect(time).toBeHidden()
    await expect(chip).toBeFocused()
    await expect(chip).toHaveAccessibleName('Расписание: Сегодня · ' + changedTime)
  }

  // Focus sessions come later: both menus show their tools as unavailable.
  const focus = details.getByRole('button', { name: 'Фокус', exact: true })
  await focus.press('Enter')
  await expectUnavailableTools(window)
  await window.keyboard.press('Escape')
  await expect(details).toBeVisible()
  // The menu hands focus back to its button once closed; the next Escape returns to the row.
  await expect(focus).toBeFocused()
  await window.keyboard.press('Escape')
  await expect(title).toBeFocused()
  await window.getByRole('button', { name: 'Инструменты времени: ' + task }).press('Enter')
  await expectUnavailableTools(window)
  await window.keyboard.press('Escape')
  await expect(window.getByRole('menu')).toBeHidden()

  // Below 1080 px the details take the place of the list while the user works in them.
  const list = window.getByRole('region', { name: 'Задачи на сегодня' })
  await window.setViewportSize({ width: 900, height: 800 })
  await expect(details).toBeHidden()
  await title.press('Enter')
  await expect(chip).toBeFocused()
  await expect(list).toBeHidden()
  await chip.press('Escape')
  await expect(details).toBeHidden()
  await expect(title).toBeFocused()
  await title.press('Enter')
  await details.getByRole('button', { name: 'Назад' }).click()
  await expect(title).toBeFocused()
  await window.setViewportSize({ width: 1280, height: 820 })

  await expect(completed).toBeChecked()
  await window.reload()
  await expect(completed).toBeChecked()
  await title.press('Enter')
  await expect(chip).toHaveAccessibleName('Расписание: Сегодня · ' + changedTime)
  console.log('Packaged Steady.app verified with local HTTP fixtures.')
} finally {
  await app?.close()
  services?.close()
  await rm(scratch, { recursive: true, force: true })
}

const authSmoke = fileURLToPath(new URL('./auth-smoke.mjs', import.meta.url))
execFileSync(process.execPath, [authSmoke], { stdio: 'inherit' })
