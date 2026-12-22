// The title and the priority in the details (#151) of the guest in the packaged app. Run by `smoke.mjs`.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { fitsWidth, unavailableServices, whileLocked } from './guest-fixtures.mjs'
import { openPackagedApp } from './packaged-app.mjs'

const scratch = await mkdtemp(join(tmpdir(), 'steady-task-editing-'))
const guestFile = join(scratch, 'profile', 'guest', 'tasks.sqlite')
const services = await unavailableServices()
const env = {
  ...process.env,
  STEADY_SSO_ORIGIN: services.origin,
  STEADY_FOCUS_ORIGIN: services.origin,
  STEADY_SYNC_ORIGIN: services.origin,
}
let app
let page

async function open() {
  app = await openPackagedApp(scratch, env)
  page = app.window
  page.setDefaultTimeout(15_000)
  await page.setViewportSize({ width: 1280, height: 820 })
}

const row = (title) => page.getByRole('button', { name: title, exact: true })
const link = (list) =>
  page.getByRole('navigation', { name: 'Списки' }).getByRole('button', { name: list, exact: true })
const heading = () => page.getByRole('heading', { level: 1 })
const alert = () => page.getByRole('alert')
const details = () => page.getByRole('complementary', { name: 'Детали задачи' })
const titleField = () => details().getByRole('textbox', { name: 'Название задачи' })
const flag = () => page.getByRole('button', { name: /^Приоритет: / })
const chip = () => page.getByRole('button', { name: /^Расписание: / })

/** The items of a list as the package gives them, by what editing must not change too. */
const listed = (list) =>
  page.evaluate(async (list) => {
    const { scope } = await window.steady.getAccountContext()
    const now = new Date()
    const day = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
      .map((part) => String(part).padStart(2, '0'))
      .join('-')
    return new Promise((resolve) => {
      const stop = window.steady.watchTaskList(scope, list, day, (tasks) => {
        stop()
        resolve(tasks)
      })
    })
  }, list)
async function quickAdd(title) {
  const line = page.getByRole('textbox', { name: 'Новая задача' })
  await line.fill(title)
  await line.press('Enter')
  await expect(line).toHaveValue('')
}

try {
  await open()
  const first = 'Позвонить врачу'
  const second = 'Купить хлеб'
  await quickAdd(first)
  await quickAdd(second)
  const [before] = await listed('today')
  expect(before).toMatchObject({ title: first, priority: null })

  // The keyboard goes from the row to the chip, the flag and the title of the details.
  await row(first).press('Enter')
  await expect(chip()).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(flag()).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Shift+Tab')
  await expect(titleField()).toBeFocused()
  await expect(titleField()).toHaveValue(first)

  // Escape gives an edit up, Enter and leaving the field save it.
  await titleField().fill('Не то название')
  await titleField().press('Escape')
  await expect(titleField()).toHaveValue(first)
  await expect(titleField()).toBeFocused()
  await titleField().fill('  Позвонить врачу утром ')
  await titleField().press('Enter')
  await expect(row('Позвонить врачу утром')).toBeVisible()
  await expect(titleField()).toHaveValue('Позвонить врачу утром')
  await titleField().fill('Позвонить врачу вечером')
  await page.keyboard.press('Tab')
  await expect(row('Позвонить врачу вечером')).toBeVisible()

  // A title that is not valid stays in the field with the reason, and the user with it.
  await titleField().fill('   ')
  await titleField().press('Enter')
  await expect(alert()).toHaveText('Введите название задачи.')
  await expect(titleField()).toHaveValue('   ')
  await row(second).click()
  await expect(titleField()).toBeFocused()
  await expect(titleField()).toHaveValue('   ')
  await link('Завтра').click()
  await expect(titleField()).toBeFocused()
  await expect(heading()).toHaveText('Сегодня')
  await titleField().fill('я'.repeat(501))
  await titleField().press('Enter')
  await expect(alert()).toHaveText('Сократите название до 500 символов. Сейчас 501.')
  await page.getByRole('button', { name: 'Отменить правку' }).click()
  await expect(titleField()).toHaveValue('Позвонить врачу вечером')
  await expect(alert()).toHaveCount(0)

  // A failed write keeps the text for a retry.
  const evening = 'Позвонить врачу в 18:00'
  await whileLocked(guestFile, async () => {
    await titleField().fill(evening)
    await titleField().press('Enter')
    await expect(alert()).toHaveText('Не удалось сохранить название. Повторите попытку.')
    await expect(row('Позвонить врачу вечером')).toBeVisible()
  })
  await page.getByRole('button', { name: 'Повторить' }).click()
  await expect(row(evening)).toBeVisible()
  await expect(alert()).toHaveCount(0)
  // Choosing another task saves the edit first.
  await titleField().fill('Позвонить врачу')
  await row(second).click()
  await expect(titleField()).toHaveValue(second)
  await expect(row(first)).toBeVisible()

  // The menu of the six priorities: arrows and Escape, and the focus back on the flag.
  await row(first).click()
  await expect(titleField()).toHaveValue(first)
  await expect(flag()).toHaveAccessibleName('Приоритет: Без приоритета')
  await flag().press('Enter')
  const priorities = page.getByRole('menuitemradio')
  await expect(priorities).toHaveText([
    'Без приоритета',
    'Самый высокий',
    'Высокий',
    'Средний',
    'Низкий',
    'Самый низкий',
  ])
  await expect(priorities.first()).toBeChecked()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toBeHidden()
  await expect(flag()).toBeFocused()
  await expect(details()).toBeVisible()
  await flag().press('Enter')
  await expect(priorities.first()).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(priorities.nth(1)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(flag()).toHaveAccessibleName('Приоритет: Самый высокий')
  await expect(flag()).toBeFocused()
  await expect(row(first)).toHaveAccessibleDescription('Сегодня Приоритет: Самый высокий')
  await expect(row(second)).toHaveAccessibleDescription('Сегодня')
  await whileLocked(guestFile, async () => {
    await flag().press('Enter')
    await page.getByRole('menuitemradio', { name: 'Самый низкий' }).press('Enter')
    await expect(alert()).toHaveText('Не удалось сохранить приоритет. Повторите попытку.')
    await expect(flag()).toHaveAccessibleName('Приоритет: Самый высокий')
  })
  for (const priority of ['Самый низкий', 'Самый высокий']) {
    await flag().press('Enter')
    await page.getByRole('menuitemradio', { name: priority }).press('Enter')
    await expect(flag()).toHaveAccessibleName('Приоритет: ' + priority)
    await expect(alert()).toHaveCount(0)
  }
  await expect(page.locator('.task-title')).toHaveText([first, second])

  // The longest title keeps its row and details in place.
  const long = 'Очень длинное название '.repeat(25).slice(0, 499) + 'я'
  await row(second).click()
  await titleField().fill(long)
  await titleField().press('Enter')
  await expect(row(long)).toBeVisible()
  expect(await fitsWidth(page.getByRole('region', { name: 'Задачи на сегодня' }))).toBe(true)
  expect(await fitsWidth(details())).toBe(true)
  await titleField().fill(second)
  await titleField().press('Enter')
  await expect(row(second)).toBeVisible()

  // In a narrow window the details replace the list and return to the same row.
  await page.setViewportSize({ width: 900, height: 800 })
  if (await details().isVisible()) await details().getByRole('button', { name: 'Назад' }).click()
  await row(first).press('Enter')
  await expect(row(second)).toBeHidden()
  await titleField().fill('')
  await details().getByRole('button', { name: 'Назад' }).click()
  await expect(titleField()).toBeFocused()
  await expect(alert()).toHaveText('Введите название задачи.')
  await titleField().press('Escape')
  await titleField().press('Escape')
  await expect(row(first)).toBeFocused()
  await page.setViewportSize({ width: 1280, height: 820 })

  // An edit is not lost with its task: marked elsewhere, it leaves «Входящие» only after it.
  await link('Входящие').click()
  await row(first).click()
  await titleField().fill('')
  await page.evaluate(async (id) => {
    const { scope } = await window.steady.getAccountContext()
    await window.steady.setTaskCompleted(scope, id, true)
  }, before.id)
  await expect(row(first)).toHaveCount(0)
  await expect(titleField()).toHaveValue('')
  await titleField().fill(first + '!')
  await titleField().press('Enter')
  await expect(titleField()).toHaveValue(second)
  await page.evaluate(async (id) => {
    const { scope } = await window.steady.getAccountContext()
    await window.steady.setTaskCompleted(scope, id, false)
  }, before.id)
  await link('Сегодня').click()

  // A restart keeps the title and the priority, and nothing else of the task changed.
  await app.close()
  await open()
  await expect(row(first + '!')).toHaveAccessibleDescription('Сегодня Приоритет: Самый высокий')
  expect((await listed('today'))[0]).toEqual({ ...before, title: first + '!', priority: 'highest' })

  // The guest has nothing to send.
  expect(await page.evaluate(() => window.steady.readUnsentTaskChanges())).toBe(0)
  console.log('Packaged Steady.app edited the title and the priority of a guest task.')
} catch (error) {
  await page
    ?.screenshot({ path: join(tmpdir(), 'steady-task-editing-failure.png') })
    .catch(() => {})
  throw error
} finally {
  await app?.close()
  services.close()
  await rm(scratch, { recursive: true, force: true })
}
