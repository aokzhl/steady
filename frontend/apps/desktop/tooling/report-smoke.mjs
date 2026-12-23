// «Отчёт» of the guest in the packaged app (#186): the period, the summary and the timeline, what is empty,
// the way from «Фокус» and the place it comes back to. Run by `run-smoke.mjs`.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { addResults, fitsWidth, unavailableServices } from './guest-fixtures.mjs'
import { openPackagedApp } from './packaged-app.mjs'

const scratch = await mkdtemp(join(tmpdir(), 'steady-report-'))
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
const tab = (name) => main().getByRole('radio', { name, exact: true })
const total = () => main().getByRole('region', { name: 'Активное время' }).locator('.report-stats')
const list = (name) => main().getByRole('list', { name }).getByRole('listitem')
const summary = () => list('Сводка по задачам')
const timeline = () => list('Хронология')
const range = () => main().locator('.report-range .meta-line')
const seconds = async () => {
  const [minutes, rest] = (await main().getByRole('timer').textContent()).split(':').map(Number)
  return minutes * 60 + rest
}

try {
  await open()
  const letter = 'Написать письмо'
  const field = main().getByRole('textbox', { name: 'Новая задача' })
  await field.fill(letter)
  await field.press('Enter')
  await rail('Отчёт').click()
  await expect(main().getByRole('heading', { name: 'Отчёт', level: 1 })).toBeVisible()
  await expect(tab('Неделя')).toBeChecked()
  await expect(main()).toContainText('Записей пока нет')
  await expect(total()).toContainText('0 мин')
  // Nothing of the guest is sent.
  await expect(button('Повторить')).toHaveCount(0)

  // A session of a task and the mark that ends it, from «Фокус» to «Хронология» of the day.
  await rail('Фокус').click()
  await tab('Секундомер').check({ force: true })
  await main()
    .getByRole('button', { name: /^Задача для фокуса: / })
    .click()
  await page.getByRole('menuitemradio', { name: letter }).click()
  await button('Начать').click()
  await expect.poll(seconds).toBeGreaterThanOrEqual(1)
  await button('Стоп').click()
  await button('Хронология').click()
  await expect(rail('Отчёт')).toHaveAttribute('aria-current', 'page')
  await expect(tab('День')).toBeChecked()
  await expect(tab('Хронология')).toBeChecked()
  await expect(timeline()).toHaveCount(1)
  await expect(timeline()).toContainText(letter)
  await expect(timeline()).toContainText(/\d\d:\d\d — \d\d:\d\d · Секундомер/)
  await rail('Задачи').click()
  await main()
    .getByRole('checkbox', { name: 'Выполнено: ' + letter, exact: true })
    .click()
  await rail('Отчёт').click()
  await expect(timeline()).toHaveText([/Секундомер/, /выполнено$/])

  // A tool without a record hides them, and the button brings them back.
  const tool = () => main().getByRole('button', { name: /^Инструмент отчёта: / })
  await tool().click()
  await page.getByRole('menuitemradio', { name: 'Помодоро' }).click()
  await expect(main()).toContainText('Нет записей по выбранному фильтру')
  await button('Сбросить фильтр').click()
  await expect(tool()).toBeFocused()
  await expect(timeline()).toHaveCount(2)

  // The records of the weeks before, also one over midnight.
  await app.quit()
  await app.quitted
  const now = new Date()
  const monday = now.getDate() - ((now.getDay() + 6) % 7) - 7
  const at = (day, hours, minutes) =>
    new Date(now.getFullYear(), now.getMonth(), monday + day, hours, minutes).getTime()
  addResults(join(scratch, 'profile', 'guest', 'tasks.sqlite'), [
    { startedAt: at(0, 10, 0), seconds: 3000, title: 'Старая задача' },
    { startedAt: at(1, 23, 50), seconds: 1200 },
    { startedAt: at(2, 9, 0), seconds: 4500, title: 'Старая задача' },
  ])
  await open()
  // At the place of before.
  await expect(tab('День')).toBeChecked()
  await expect(timeline()).toHaveCount(2)
  await tab('День').press('ArrowRight')
  await expect(tab('Неделя')).toBeChecked()
  const thisWeek = await range().textContent()
  await expect(button('Сегодня')).toBeDisabled()
  await button('Предыдущий период').press('Enter')
  await expect(range()).not.toHaveText(thisWeek)
  await expect(timeline()).toHaveCount(3)
  await expect(timeline().nth(1)).toContainText('Без задачи')
  await expect(timeline().nth(1)).toContainText(/23:50 — .*00:10/)
  await tab('Хронология').press('ArrowLeft')
  await expect(tab('Сводка')).toBeChecked()
  await expect(total()).toContainText('2 ч 25 мин')
  await expect(summary()).toHaveText([
    'Старая задача2 ч 5 минСекундомер 2 ч 5 мин',
    'Без задачи20 минСекундомер 20 мин',
  ])

  // The past week is there after a restart too.
  const lastWeek = await range().textContent()
  await app.quit()
  await app.quitted
  await open()
  await expect(range()).toHaveText(lastWeek)
  await expect(summary()).toHaveCount(2)
  await button('Предыдущий период').click()
  await expect(main()).toContainText('За этот период записей нет')
  await button('Сегодня').press('Enter')
  await expect(range()).toHaveText(thisWeek)
  await expect(button('Сегодня')).toBeFocused()
  await expect(summary()).toHaveCount(1)
  await expect(summary()).toContainText(letter)

  await page.setViewportSize({ width: 480, height: 560 })
  await expect(tab('Месяц')).toBeVisible()
  expect(await fitsWidth(main())).toBe(true)
  console.log(
    'Packaged Steady.app: the guest came from «Фокус» to the timeline of the day with a session and a mark, told the empty reports apart, went over the weeks before with the arrows and the keyboard, and found the report at the same place after a restart',
  )
} catch (error) {
  await page?.screenshot({ path: join(tmpdir(), 'steady-report-failure.png') }).catch(() => {})
  throw error
} finally {
  await app?.close()
  services.close()
  await rm(scratch, { recursive: true, force: true })
}
