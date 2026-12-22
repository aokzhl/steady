// «Отменить» after a task is created (#153) of the guest in the packaged app. Run by `smoke.mjs`.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { unavailableServices, whileLocked } from './guest-fixtures.mjs'
import { openPackagedApp } from './packaged-app.mjs'

const scratch = await mkdtemp(join(tmpdir(), 'steady-task-removal-'))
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
  await expect(page.getByRole('main').getByRole('button', { name: 'Новая задача' })).toBeVisible()
}

const main = () => page.getByRole('main')
const row = (title) => main().getByRole('button', { name: title, exact: true })
const link = (list) =>
  page
    .getByRole('complementary', { name: 'Списки и проекты' })
    .getByRole('button', { name: list, exact: true })
const heading = () => page.getByRole('heading', { level: 1 })
const line = () => page.getByRole('textbox', { name: 'Новая задача' })
const details = () => page.getByRole('complementary', { name: 'Детали задачи' })
const form = () => page.getByRole('complementary', { name: 'Новая задача' })
const choose = () => page.getByRole('heading', { name: 'Выберите задачу' })
const status = () => page.getByRole('status')
const undo = () => status().getByRole('button', { name: 'Отменить' })
const lists = ['Все задачи', 'Сегодня', 'Завтра', 'Следующие 7 дней', 'Входящие', 'Выполненные']

async function quickAdd(title) {
  await line().fill(title)
  await line().press('Enter')
  await expect(line()).toHaveValue('')
}

/** The task `title` is in none of `names`. */
async function inNone(names, title) {
  for (const list of names) {
    await link(list).click()
    await expect(heading()).toHaveText(list)
    await expect(main().getByRole('region').first()).toBeVisible()
    await expect(row(title)).toHaveCount(0)
  }
}

try {
  await open()
  // The line says where the task goes: its day is the one the task gets.
  for (const [list, context, day] of [
    ['Сегодня', 'Входящие · Сегодня', 'Сегодня'],
    ['Завтра', 'Входящие · Завтра', 'Завтра'],
    ['Следующие 7 дней', 'Входящие · Без даты', 'Без даты'],
    ['Все задачи', 'Входящие · Без даты', 'Без даты'],
    ['Входящие', 'Входящие · Без даты', 'Без даты'],
  ]) {
    await link(list).click()
    await expect(main().getByText(context, { exact: true })).toBeVisible()
    await quickAdd('Проверить подпись')
    // The new task is selected, and the line keeps the focus.
    await expect(details().getByRole('button', { name: 'Расписание: ' + day })).toBeVisible()
    await expect(line()).toBeFocused()
    await expect(status()).toHaveText('Задача созданаОтменить')
    await undo().click()
    await expect(row('Проверить подпись')).toHaveCount(0)
    await expect(status()).toBeEmpty()
    await expect(line()).toBeFocused()
  }

  // The keyboard: Tab goes from the line to «Отменить», which stays while it has the focus.
  await link('Сегодня').click()
  await quickAdd('Купить хлеб')
  await expect(undo()).toBeVisible()
  // The notice goes away by itself, and the task stays.
  await expect(status()).toBeEmpty({ timeout: 7000 })
  await quickAdd('Позвонить в банк')
  await page.keyboard.press('Tab')
  await expect(undo()).toBeFocused()
  await page.waitForTimeout(6000)
  await expect(undo()).toBeFocused()
  // Without a write the notice tells it, and the task stays for another try.
  await whileLocked(guestFile, async () => {
    await page.keyboard.press('Enter')
    await expect(status()).toHaveText('Не удалось отменить добавление.Повторить')
    await expect(row('Позвонить в банк')).toBeVisible()
  })
  await status().getByRole('button', { name: 'Повторить' }).press('Enter')
  await expect(row('Позвонить в банк')).toHaveCount(0)
  await expect(choose()).toBeVisible()
  await expect(row('Купить хлеб')).toBeVisible()
  await expect(line()).toBeFocused()

  // A new task takes the notice over: it undoes the last one only, also after it was changed and
  // from another list.
  await quickAdd('Первая')
  await quickAdd('Вторая')
  await row('Вторая').click()
  const title = details().getByRole('textbox', { name: 'Название задачи' })
  await title.fill('Вторая, но позже')
  await title.press('Enter')
  await expect(row('Вторая, но позже')).toBeVisible()
  await details().getByRole('button', { name: 'Выполнить' }).click()
  await link('Выполненные').click()
  await expect(row('Вторая, но позже')).toBeVisible()
  await expect(line()).toHaveCount(0)
  await undo().click()
  await expect(row('Вторая, но позже')).toHaveCount(0)
  await link('Сегодня').click()
  await expect(row('Первая')).toBeVisible()

  // The form tells the same, also in a narrow window, where the details take the place of the
  // list. The undo leaves nothing: neither the task nor its draft.
  await page.setViewportSize({ width: 900, height: 800 })
  await page.keyboard.press('Meta+n')
  const formTitle = form().getByRole('textbox', { name: 'Название' })
  await formTitle.fill('Из формы')
  await formTitle.press('Enter')
  await expect(details().getByRole('heading', { name: 'Из формы' })).toBeAttached()
  await expect(undo()).toBeVisible()
  await undo().click()
  await expect(details()).toBeHidden()
  await expect(row('Из формы')).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Задачи на сегодня' })).toBeFocused()
  await page.keyboard.press('Meta+n')
  await expect(formTitle).toHaveValue('')
  await formTitle.press('Escape')
  await page.setViewportSize({ width: 1280, height: 820 })
  await inNone(lists, 'Из формы')
  await app.close()
  await open()
  await inNone(lists, 'Из формы')
  await inNone(lists, 'Позвонить в банк')
  await link('Сегодня').click()
  await expect(main().locator('.task-title')).toHaveText(['Купить хлеб', 'Первая'])
  console.log('Packaged Steady.app undid the creation of guest tasks.')
} catch (error) {
  await page
    ?.screenshot({ path: join(tmpdir(), 'steady-task-removal-failure.png') })
    .catch(() => {})
  throw error
} finally {
  await app?.close()
  services.close()
  await rm(scratch, { recursive: true, force: true })
}
