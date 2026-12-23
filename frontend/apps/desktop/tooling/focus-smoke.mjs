// «Фокус» of the guest in the packaged app (#172, #175): a session without a task from the module, the same
// one in the shelf and at the tasks, a crash in the middle of it, the day and the last records. Run by
// `run-smoke.mjs`.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { fitsWidth, unavailableServices } from './guest-fixtures.mjs'
import { openPackagedApp } from './packaged-app.mjs'

const scratch = await mkdtemp(join(tmpdir(), 'steady-focus-'))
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

const main = () => page.getByRole('main')
const button = (name) => main().getByRole('button', { name, exact: true })
const rail = (name) =>
  page.getByRole('navigation', { name: 'Разделы Steady' }).getByRole('button', { name })
const shelf = () => page.getByRole('region', { name: 'Активная сессия фокуса' })
const inShelf = (name) => shelf().getByRole('button', { name, exact: true })
const tab = (name) => main().getByRole('radio', { name, exact: true })
const task = () => main().getByRole('button', { name: /^Задача для фокуса: / })
const item = (name) => page.getByRole('menuitem', { name, exact: true })
const tools = (title) => main().getByRole('button', { name: 'Инструменты времени: ' + title })
const day = () => main().getByRole('region', { name: 'Итог дня' })
const records = () => main().getByRole('region', { name: 'Последние записи' }).getByRole('listitem')
const seconds = async (place = main()) => {
  const [minutes, rest] = (await place.getByRole('timer').textContent()).split(':').map(Number)
  return minutes * 60 + rest
}
const add = async (title) => {
  const field = main().getByRole('textbox', { name: 'Новая задача' })
  await field.fill(title)
  await field.press('Enter')
  await expect(button(title)).toBeVisible()
}
/** Runs a session for a second or more, which is what leaves a record. */
async function session() {
  await button('Начать').click()
  await expect.poll(() => seconds()).toBeGreaterThanOrEqual(1)
  await button('Стоп').click()
  await expect(button('Начать')).toBeVisible()
}

try {
  await open()
  const letter = 'Написать письмо'
  await add(letter)
  await rail('Фокус').click()
  await expect(main().getByRole('heading', { name: 'Фокус', level: 1 })).toBeVisible()
  await expect(records()).toHaveCount(0)
  await expect(main()).toContainText('Записей пока нет')
  await expect(day()).toContainText('0 мин')

  // From the keyboard: the tool, no task, the start and the pause.
  await expect(tab('Помодоро')).toBeChecked()
  await tab('Помодоро').press('ArrowRight')
  await expect(tab('Секундомер')).toBeChecked()
  await expect(main()).toContainText('Учёт активного времени')
  await expect(task()).toHaveText('Без задачи')
  await button('Начать').press('Enter')
  await expect(shelf()).toContainText('Без задачи')
  await expect(tab('Помодоро')).toBeDisabled()
  await expect(button('Начать')).toHaveCount(0)
  await button('Пауза').press('Enter')
  await expect(button('Продолжить')).toBeFocused()
  await expect(inShelf('Продолжить')).toBeVisible()
  await button('Продолжить').press('Enter')

  // The tasks have the same session, and its name in the shelf leads back.
  await rail('Задачи').click()
  await tools(letter).click()
  await expect(item('Помодоро')).toHaveAccessibleDescription('Уже идёт сессия: Без задачи')
  await expect(item('К текущей задаче')).toHaveCount(0)
  await page.keyboard.press('Escape')
  await shelf()
    .getByRole('button', { name: /Без задачи/ })
    .click()
  await expect(rail('Фокус')).toHaveAttribute('aria-current', 'page')

  // Killed in the middle of the work it comes back on a pause, with all but the last second.
  await expect.poll(() => seconds()).toBeGreaterThanOrEqual(4)
  await expect(day()).toContainText('0 мин')
  const worked = await seconds()
  app.crash()
  await app.quitted
  await open()
  await expect(button('Продолжить')).toBeVisible()
  await expect(tab('Секундомер')).toBeChecked()
  const back = await seconds()
  expect(Math.abs(back - worked)).toBeLessThanOrEqual(1)
  // oxlint-disable-next-line playwright/no-wait-for-timeout -- nothing tells that the time stands
  await page.waitForTimeout(1500)
  expect(await seconds()).toBe(back)

  // A quit pauses it as well: nothing is counted until the next start.
  await button('Продолжить').click()
  await expect.poll(() => seconds()).toBeGreaterThanOrEqual(back + 1)
  await app.quit()
  await app.quitted
  await open()
  await expect(button('Продолжить')).toBeVisible()
  await button('Стоп').press('Enter')
  await expect(button('Начать')).toBeFocused()
  await expect(records()).toHaveText([/^Без задачиСекундомер · \d\d:\d\d–\d\d:\d\dМеньше минуты$/])
  await expect(day()).toContainText('Меньше минуты')

  // With a task, and only the last five of the records.
  await task().click()
  await page.getByRole('menuitemradio', { name: letter }).click()
  await expect(task()).toHaveText(letter)
  await session()
  await expect(records().first()).toContainText(letter)
  for (let count = 0; count < 4; count += 1) await session()
  await expect(records()).toHaveCount(5)
  await expect(records().filter({ hasText: 'Без задачи' })).toHaveCount(0)
  const kept = await records().allTextContents()
  await app.quit()
  await app.quitted
  await open()
  await expect(records()).toHaveText(kept)
  await expect(tab('Секундомер')).toBeChecked()

  await page.setViewportSize({ width: 480, height: 560 })
  await expect(button('Начать')).toBeVisible()
  expect(await fitsWidth(main())).toBe(true)
  console.log(
    'Packaged Steady.app: the guest ran the stopwatch without a task from «Фокус», met it in the shelf and at the tasks, found it on a pause with its time after a crash and after a quit, and saw the day and the last five records',
  )
} catch (error) {
  await page?.screenshot({ path: join(tmpdir(), 'steady-focus-failure.png') }).catch(() => {})
  throw error
} finally {
  await app?.close()
  services.close()
  await rm(scratch, { recursive: true, force: true })
}
