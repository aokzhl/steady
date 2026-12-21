import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { existsSync } from 'node:fs'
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

/** Holds the write lock of the SQLite file at `path` while `action` runs, as another process would. */
async function whileLocked(path, action) {
  const blocker = new DatabaseSync(path)
  try {
    blocker.exec('BEGIN IMMEDIATE')
    await action()
  } finally {
    blocker.close()
  }
}

/** The guest's tasks for today as the window lists them, with the moments of their marks. */
function listedTasks(window) {
  return window.evaluate(async () => {
    const { scope } = await window.steady.getAccountContext()
    const now = new Date()
    const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
      .map((part) => String(part).padStart(2, '0'))
      .join('-')
    return new Promise((resolve) => {
      const stop = window.steady.watchDayTasks(scope, day, (tasks) => {
        stop()
        resolve(tasks)
      })
    })
  })
}

const scratch = await mkdtemp(join(tmpdir(), 'steady-desktop-smoke-'))
const profile = join(scratch, 'profile')
let services
let app

try {
  // A profile of the version with the demo task: its file goes away with its value.
  await mkdir(profile)
  const demo = new DatabaseSync(join(profile, 'demo-task.sqlite'))
  demo.exec(`CREATE TABLE demo_task (owner TEXT PRIMARY KEY, time TEXT NOT NULL,
    completed INTEGER NOT NULL); INSERT INTO demo_task VALUES ('guest', '18:30', 1)`)
  demo.close()

  services = await unavailableServices()
  const env = {
    ...process.env,
    STEADY_SSO_ORIGIN: services.origin,
    STEADY_FOCUS_ORIGIN: services.origin,
    STEADY_SYNC_ORIGIN: services.origin,
  }
  app = await openPackagedApp(scratch, env)
  let { window } = app
  expect(await window.evaluate(() => typeof window.require)).toBe('undefined')

  // The guest starts with an empty Today: no demo task, and its file is gone.
  const empty = window.getByRole('heading', { name: 'На сегодня задач нет' })
  await expect(empty).toBeVisible()
  await expect(window.getByText('Добавьте задачу в строке выше')).toBeVisible()
  await expect(window.getByRole('checkbox')).toHaveCount(0)
  expect(existsSync(join(profile, 'demo-task.sqlite'))).toBe(false)
  const guestFile = join(profile, 'guest', 'tasks.sqlite')
  expect(existsSync(guestFile)).toBe(true)

  // A failed write keeps the typed title, and Enter again adds the task.
  const task = 'Подготовить план на день'
  const other = 'Позвонить врачу'
  const quickAdd = window.getByLabel('Новая задача')
  await quickAdd.fill(task)
  await whileLocked(guestFile, async () => {
    await quickAdd.press('Enter')
    await expect(window.getByRole('alert')).toHaveText(
      'Не удалось создать задачу. Повторите попытку.',
    )
    await expect(quickAdd).toHaveValue(task)
  })
  await quickAdd.press('Enter')
  await expect(quickAdd).toHaveValue('')
  await expect(window.getByRole('alert')).toHaveCount(0)
  await quickAdd.fill(other)
  await quickAdd.press('Enter')
  await expect(quickAdd).toHaveValue('')
  await expect(empty).toBeHidden()
  // The guest has nothing to send.
  expect(await window.evaluate(() => window.steady.readUnsentTaskChanges())).toBe(0)

  const title = window.getByRole('button', { name: task, exact: true })
  const completed = window.getByRole('checkbox', { name: 'Выполнено: ' + task })
  const details = window.getByRole('complementary', { name: 'Детали задачи' })
  const chip = window.getByRole('button', { name: /^Расписание: / })
  const time = window.getByLabel('Время', { exact: true })
  const done = window.getByRole('button', { name: 'Готово' })
  // A guest task has no delivery note.
  await expect(title).toHaveAccessibleDescription('Сегодня')
  await expect(window.locator('[data-delivery]')).toHaveCount(0)
  // A wide window always shows the details of the selected task beside the list. The window
  // opens at 1280×820, but a smaller screen (as on CI runners) can make it narrower.
  await window.setViewportSize({ width: 1280, height: 820 })
  await expect(details).toBeVisible()
  await expect(details.getByRole('heading', { name: task })).toBeVisible()
  await completed.press('Space')
  await expect(completed).toBeChecked()

  // The details open with the focus on the schedule chip; «Расписание» on the time field.
  await title.press('Enter')
  await expect(chip).toBeFocused()
  await expect(chip).toHaveAccessibleName('Расписание: Сегодня')
  await chip.press('Enter')
  await expect(time).toBeFocused()
  await time.fill('09:00')
  // A failed save keeps the typed time in «Расписание».
  await whileLocked(guestFile, async () => {
    await done.press('Enter')
    await expect(window.getByRole('alert')).toHaveText(
      'Не удалось сохранить задачу. Повторите попытку.',
    )
    await expect(time).toHaveValue('09:00')
  })
  await done.press('Enter')
  await expect(time).toBeHidden()
  await expect(chip).toBeFocused()
  await expect(chip).toHaveAccessibleName('Расписание: Сегодня · 09:00')
  await chip.press('Enter')
  await time.press('ArrowUp')
  const changedTime = await time.inputValue()
  expect(changedTime).not.toBe('09:00')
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

  // The second task gets a time and loses it again with «Убрать время».
  const otherTitle = window.getByRole('button', { name: other, exact: true })
  await otherTitle.click()
  await expect(details.getByRole('heading', { name: other })).toBeVisible()
  await chip.click()
  await time.fill('18:30')
  await done.click()
  await expect(time).toBeHidden()
  await expect(otherTitle).toHaveAccessibleDescription('Сегодня, 18:30')
  await chip.click()
  await window.getByRole('button', { name: 'Убрать время' }).click()
  await expect(time).toHaveValue('')
  await done.click()
  await expect(time).toBeHidden()
  await expect(chip).toHaveAccessibleName('Расписание: Сегодня')
  await expect(otherTitle).toHaveAccessibleDescription('Сегодня')

  // A restart keeps the tasks, their marks with the moments and their times.
  const before = await listedTasks(window)
  const markedAt = before.find((listed) => listed.title === task).completedAt
  expect(markedAt).toEqual(expect.any(String))
  await app.close()
  app = await openPackagedApp(scratch, env)
  window = app.window
  const restarted = window.getByRole('button', { name: task, exact: true })
  await expect(window.getByRole('checkbox', { name: 'Выполнено: ' + task })).toBeChecked()
  await expect(window.getByRole('checkbox', { name: 'Выполнено: ' + other })).not.toBeChecked()
  await expect(restarted).toHaveAccessibleDescription('Сегодня, ' + changedTime)
  await expect(
    window.getByRole('button', { name: other, exact: true }),
  ).toHaveAccessibleDescription('Сегодня')
  expect(await listedTasks(window)).toEqual(before)
  await restarted.press('Enter')
  await expect(window.getByRole('button', { name: /^Расписание: / })).toHaveAccessibleName(
    'Расписание: Сегодня · ' + changedTime,
  )
  console.log('Packaged Steady.app verified the guest tasks with local HTTP fixtures.')
} finally {
  await app?.close()
  services?.close()
  await rm(scratch, { recursive: true, force: true })
}

const authSmoke = fileURLToPath(new URL('./auth-smoke.mjs', import.meta.url))
execFileSync(process.execPath, [authSmoke], { stdio: 'inherit' })
