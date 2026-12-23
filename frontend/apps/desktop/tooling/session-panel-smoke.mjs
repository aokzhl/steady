// The session outside the window in the packaged app (#179, #180): the panel and the window show one session, the
// session goes on with the window closed, and the panel has nothing but it. The checks have no icon in the menu bar
// and drive the page of the panel. Run by `run-smoke.mjs`.
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { unavailableServices } from './guest-fixtures.mjs'
import { openPackagedApp } from './packaged-app.mjs'

const scratch = await mkdtemp(join(tmpdir(), 'steady-session-panel-'))
const services = await unavailableServices()
const env = {
  ...process.env,
  STEADY_SSO_ORIGIN: services.origin,
  STEADY_FOCUS_ORIGIN: services.origin,
  STEADY_SYNC_ORIGIN: services.origin,
}
let app
let page
let panel

async function open(more = {}) {
  app = await openPackagedApp(scratch, { ...env, ...more })
  page = app.window
  panel = app.panel
  for (const each of [page, panel]) each.setDefaultTimeout(15_000)
  await page.setViewportSize({ width: 1280, height: 820 })
}

const region = () => panel.getByRole('region', { name: 'Сессия фокуса' })
const inPanel = (name) => panel.getByRole('button', { name, exact: true })
const shelf = () => page.getByRole('region', { name: 'Активная сессия фокуса' })
const inShelf = (name) => shelf().getByRole('button', { name, exact: true })
const adjust = () => inPanel('Изменить оставшееся время')
const seconds = async (place) => {
  const [minutes, rest] = (await place.getByRole('timer').textContent()).split(':').map(Number)
  return minutes * 60 + rest
}
/** Whether the window is there, as the app last told. */
const seen = () => app.log.findLast((line) => line.startsWith('Steady window is '))

try {
  await open()
  await expect(region()).toContainText('Сессии нет')
  // Nothing of the tasks and the account is in the page of the panel.
  expect(await panel.evaluate(() => typeof window.steady)).toBe('undefined')

  // A pomodoro from the panel is in the window at once, and its pause from there in the panel.
  await inPanel('Помодоро').press('Enter')
  await expect(shelf()).toContainText('Без задачи')
  await expect(region()).toContainText('Интервал 1 из 4')
  await expect(inPanel('Помодоро')).toHaveCount(0)
  await inShelf('Пауза').click()
  await expect(region()).toContainText('Пауза · Интервал 1 из 4')
  // What is left changes only while the work goes on.
  await expect(adjust()).toHaveCount(0)
  await inPanel('Продолжить').click()
  await expect(inShelf('Пауза')).toBeVisible()

  // Five minutes twice are ten, without a stop; Escape changes nothing.
  const before = await seconds(shelf())
  for (let count = 0; count < 2; count += 1) {
    await adjust().press('Enter')
    await expect(panel.getByRole('spinbutton', { name: 'Приращение, минуты' })).toHaveValue('5')
    await inPanel('Применить').click()
    await expect(inPanel('Применить')).toHaveCount(0)
  }
  await expect.poll(() => seconds(shelf())).toBeGreaterThan(before + 9 * 60)
  const added = await seconds(shelf())
  expect(added).toBeLessThanOrEqual(before + 10 * 60)
  expect(Math.abs((await seconds(region())) - added)).toBeLessThanOrEqual(2)
  await panel.getByRole('timer').hover()
  await expect(inPanel('Применить')).toBeVisible()
  await inPanel('Прибавить минуту').click()
  await panel.keyboard.press('Escape')
  await expect(inPanel('Применить')).toHaveCount(0)
  expect(await seconds(region())).toBeLessThanOrEqual(added)

  // The choice goes with a pause, and does not open by itself after it.
  await adjust().click()
  await expect(inPanel('Применить')).toBeVisible()
  await inShelf('Пауза').click()
  await expect(inPanel('Применить')).toHaveCount(0)
  await inShelf('Продолжить').click()
  await expect(adjust()).toBeVisible()
  await expect(inPanel('Применить')).toHaveCount(0)

  // The window goes and the session does not; its page is the same one as it comes back.
  await page.evaluate(() => (window.kept = 'kept'))
  app.closeWindow()
  await expect.poll(seen).toBe('Steady window is hidden')
  const hidden = await seconds(region())
  await expect.poll(() => seconds(region())).toBeLessThan(hidden)
  await inPanel('Открыть Steady').click()
  await expect.poll(seen).toBe('Steady window is shown')
  expect(await page.evaluate(() => window.kept)).toBe('kept')
  await expect(shelf()).toContainText('Интервал 1 из 4')
  await inPanel('Стоп').click()
  await expect(shelf()).toHaveCount(0)
  await expect(region()).toContainText('Сессии нет')

  // With the window closed the app quits all the same, and the session is there on a pause.
  await inPanel('Секундомер').click()
  await expect.poll(() => seconds(region())).toBeGreaterThanOrEqual(1)
  app.closeWindow()
  await expect.poll(seen).toBe('Steady window is hidden')
  await app.quit()
  await app.quitted
  await open()
  await expect(region()).toContainText('Пауза · Секундомер')
  await expect(inShelf('Продолжить')).toBeVisible()
  await inShelf('Стоп').click()
  await expect(region()).toContainText('Сессии нет')

  // The same panel at the notch (#181), of a MacBook the check gives: closed there are the ears alone.
  await app.quit()
  await app.quitted
  const screens = join(scratch, 'screens.json')
  await writeFile(
    screens,
    JSON.stringify({
      displays: [{ id: 1, internal: true, bounds: { x: 0, y: 0, width: 1512, height: 982 } }],
      probe: [{ id: 1, width: 1512, top: 32, left: 663, right: 664 }],
    }),
  )
  await open({ STEADY_SCREENS_FILE: screens })
  await expect(region()).toHaveAttribute('data-at', 'notch')
  await expect(inPanel('Помодоро')).toHaveCount(0)
  await region().hover()
  await inPanel('Помодоро').click()
  await expect(shelf()).toContainText('Интервал 1 из 4')
  await expect(region()).toContainText('Работа')
  const started = await seconds(shelf())
  for (let count = 0; count < 2; count += 1) {
    await adjust().click()
    await inPanel('Применить').click()
    await expect(inPanel('Применить')).toHaveCount(0)
  }
  await expect.poll(() => seconds(shelf())).toBeGreaterThan(started + 9 * 60)
  // The first Escape is of the choice, the next one of the panel.
  await adjust().click()
  await expect(inPanel('Применить')).toBeVisible()
  await panel.keyboard.press('Escape')
  await expect(inPanel('Применить')).toHaveCount(0)
  await expect(inPanel('Открыть Steady')).toBeVisible()
  await panel.keyboard.press('Escape')
  await expect(inPanel('Открыть Steady')).toHaveCount(0)
  await expect(region()).toHaveText(/^\s*Работа\d\d:\d\d$/)
  await inShelf('Пауза').click()
  await expect(region()).toHaveText(/^\s*Пауза\d\d:\d\d$/)
  await inShelf('Стоп').click()
  await expect(region()).toHaveText('')
  console.log(
    'Packaged Steady.app: the panel started, changed and stopped the session of the window, which went on with the window closed and came back with it, had none of the channels of the tasks, and opened and closed at the notch',
  )
} finally {
  await app?.close()
  services.close()
  await rm(scratch, { recursive: true, force: true })
}
