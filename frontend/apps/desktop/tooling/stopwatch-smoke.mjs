// The stopwatch of the guest in the packaged app (#171): one session at the bottom of every module, its
// pause and stop, the end with the mark of its task and «История фокуса». Run by `run-smoke.mjs`.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { fitsWidth, unavailableServices, whileLocked } from './guest-fixtures.mjs'
import { openPackagedApp } from './packaged-app.mjs'

const scratch = await mkdtemp(join(tmpdir(), 'steady-stopwatch-'))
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
async function restart() {
  await app.quit()
  await app.quitted
  await open()
}

const layout = 'Собрать макет'
const letter = 'Написать письмо'
const main = () => page.getByRole('main')
const row = (title) => main().getByRole('button', { name: title, exact: true })
const check = (title) => main().getByRole('checkbox', { name: 'Выполнено: ' + title, exact: true })
const list = (name) =>
  page
    .getByRole('complementary', { name: 'Списки и проекты' })
    .getByRole('button', { name, exact: true })
const rail = (name) =>
  page.getByRole('navigation', { name: 'Разделы Steady' }).getByRole('button', { name })
const details = () => page.getByRole('complementary', { name: 'Детали задачи' })
const inDetails = (name) => details().getByRole('button', { name, exact: true })
const titleField = () => details().getByRole('textbox', { name: 'Название задачи' })
const tools = (title) => main().getByRole('button', { name: 'Инструменты времени: ' + title })
const item = (name) => page.getByRole('menuitem', { name, exact: true })
const shelf = () => page.getByRole('region', { name: 'Активная сессия фокуса' })
const inShelf = (name) => shelf().getByRole('button', { name, exact: true })
const time = () => shelf().getByRole('timer')
const seconds = async () => {
  const [minutes, rest] = (await time().textContent()).split(':').map(Number)
  return minutes * 60 + rest
}
const reaches = (count) => expect.poll(seconds).toBeGreaterThanOrEqual(count)
const history = () =>
  details().getByRole('region', { name: 'История фокуса' }).getByRole('listitem')
const notice = () => page.getByRole('group', { name: 'Уведомление' })

/** The results of the time tools as they are stored, the last one first. */
const results = () =>
  page.evaluate(async () => {
    const { scope } = await window.steady.getAccountContext()
    const read = await new Promise((resolve) => {
      const stop = window.steady.watchTimeResults(scope, {}, (results) => {
        setTimeout(() => stop())
        resolve(results)
      })
    })
    return read.map(({ title, endReason, activeSeconds }) => ({ title, endReason, activeSeconds }))
  })
async function start(title) {
  await tools(title).click()
  await item('Секундомер').click()
  await expect(shelf()).toContainText(title)
}

try {
  await open()
  const add = main().getByRole('textbox', { name: 'Новая задача' })
  for (const title of [layout, letter]) {
    await add.fill(title)
    await add.press('Enter')
    await expect(row(title)).toBeVisible()
  }
  await expect(shelf()).toHaveCount(0)

  // From the keyboard: the shelf comes with the time, and the focus stays at the row.
  await tools(layout).press('Enter')
  await item('Секундомер').press('Enter')
  await expect(shelf()).toContainText(layout)
  await expect(shelf()).toContainText('Секундомер')
  await expect(notice()).toHaveText('Секундомер запущен')
  await expect(tools(layout)).toBeFocused()
  const [above, under] = [await notice().boundingBox(), await shelf().boundingBox()]
  expect(above.y + above.height).toBeLessThanOrEqual(under.y)
  await expect(notice()).toHaveCount(0, { timeout: 10_000 })

  // The time alone changes each second, not the list.
  await page.evaluate(() => {
    window.changes = 0
    new MutationObserver((records) => (window.changes += records.length)).observe(
      document.querySelector('main'),
      { subtree: true, childList: true, attributes: true, characterData: true },
    )
  })
  await reaches((await seconds()) + 2)
  expect(await page.evaluate(() => window.changes)).toBe(0)

  // On a pause it stands, and a double click is one press.
  await inShelf('Пауза').dblclick()
  await expect(inShelf('Продолжить')).toBeVisible()
  const paused = await seconds()
  // oxlint-disable-next-line playwright/no-wait-for-timeout -- nothing tells that the time stands
  await page.waitForTimeout(1500)
  expect(await seconds()).toBe(paused)
  await inShelf('Продолжить').press('Enter')
  await expect(inShelf('Пауза')).toBeFocused()
  await reaches(paused + 1)

  // Another task does not take the session, and nothing starts for it; the menu leads to the owner.
  await row(letter).click()
  await expect(titleField()).toHaveValue(letter)
  await expect(shelf()).toContainText(layout)
  await inDetails('Фокус').click()
  for (const name of ['Помодоро', 'Настроить помодоро…', 'Секундомер']) {
    await expect(item(name)).toBeDisabled()
    await expect(item(name)).toHaveAccessibleDescription('Уже идёт сессия: ' + layout)
  }
  await item('К текущей задаче').click()
  await expect(titleField()).toHaveValue(layout)
  await expect(details().getByRole('button', { name: /^Расписание: / })).toBeFocused()
  // Also from a list without it, which gives way to the one of the task.
  await rail('Календарь').click()
  await expect(shelf()).toContainText(layout)
  await reaches((await seconds()) + 1)
  await rail('Задачи').click()
  await list('Завтра').click()
  await expect(row(layout)).toHaveCount(0)
  await add.fill('Позвонить')
  await add.press('Enter')
  await tools('Позвонить').click()
  await item('К текущей задаче').click()
  await expect(list('Все задачи')).toHaveAttribute('aria-current', 'page')
  await expect(titleField()).toHaveValue(layout)
  await list('Сегодня').click()

  // In the narrowest window the session and its buttons are in sight, over the details as well.
  await page.setViewportSize({ width: 480, height: 560 })
  await row(layout).click()
  await expect(details()).toBeVisible()
  for (const name of ['Пауза', 'Стоп']) await expect(inShelf(name)).toBeInViewport({ ratio: 1 })
  await expect(time()).toBeInViewport({ ratio: 1 })
  expect(await fitsWidth(page.locator('.today-window'))).toBe(true)
  await page.setViewportSize({ width: 1280, height: 820 })

  // A session that cannot be written stands on a pause with its time, and «Повторить» writes it.
  await whileLocked(join(scratch, 'profile', 'guest', 'tasks.sqlite'), async () => {
    await expect(shelf().getByRole('alert')).toContainText('Не удалось сохранить сессию', {
      timeout: 60_000,
    })
  })
  await expect(shelf()).toContainText(layout)
  expect(await results()).toEqual([])
  const before = await seconds()
  await inShelf('Повторить').click()
  await expect(shelf().getByRole('alert')).toHaveCount(0)
  await expect(inShelf('Продолжить')).toBeVisible()
  expect(await seconds()).toBe(before)
  await inShelf('Стоп').dblclick()
  await expect(shelf()).toHaveCount(0)
  await expect(check(layout)).not.toBeChecked()
  await row(layout).click()
  await expect(history()).toHaveText([/^Секундомер(Меньше минуты|\d+ мин)$/])
  const [stopped, ...others] = await results()
  expect(others).toEqual([])
  expect(stopped).toMatchObject({ title: layout, endReason: 'stopped' })
  expect(stopped.activeSeconds).toBeGreaterThanOrEqual(before)

  // The mark of another task leaves the session, and the one of its owner ends it with the time.
  await start(layout)
  await check(letter).click()
  await expect(check(letter)).toBeChecked()
  await reaches(1)
  await expect(shelf()).toContainText(layout)
  await check(layout).click()
  await expect(shelf()).toHaveCount(0)
  await expect(history()).toHaveCount(2)
  expect((await results())[0]).toMatchObject({ title: layout, endReason: 'owner_completed' })
  await check(layout).click()
  await expect(check(layout)).not.toBeChecked()
  await expect(history()).toHaveCount(2)

  // A paused session and the history are there after a restart.
  await start(layout)
  await reaches(2)
  await inShelf('Пауза').click()
  await expect(inShelf('Продолжить')).toBeVisible()
  const left = await seconds()
  await restart()
  await expect(inShelf('Продолжить')).toBeVisible()
  await expect(shelf()).toContainText(layout)
  expect(await seconds()).toBe(left)
  await row(layout).click()
  await expect(history()).toHaveCount(2)
  // «Стоп» from the keyboard hands the focus to the list.
  await inShelf('Стоп').press('Enter')
  await expect(shelf()).toHaveCount(0)
  await expect(history()).toHaveCount(3)
  await expect(main().locator('.task-list')).toBeFocused()
  expect((await results())[0].activeSeconds).toBe(left)
  console.log(
    'Packaged Steady.app: the guest ran the stopwatch of a task from the row, the details and the calendar, paused it, met one session everywhere with the way to its task, kept its time over a failed write and a restart, and saved it once by a stop and by the mark of the task',
  )
} catch (error) {
  await page?.screenshot({ path: join(tmpdir(), 'steady-stopwatch-failure.png') }).catch(() => {})
  throw error
} finally {
  await app?.close()
  services.close()
  await rm(scratch, { recursive: true, force: true })
}
