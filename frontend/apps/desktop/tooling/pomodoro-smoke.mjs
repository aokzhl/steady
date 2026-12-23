// The pomodoro of the guest in the packaged app (#173, #175): its interval, an early break and the way back,
// the end that comes by itself, the count of the cycle and a file that takes no more. Run by `run-smoke.mjs`.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { leaveOfStage, unavailableServices, whileLocked } from './guest-fixtures.mjs'
import { openPackagedApp } from './packaged-app.mjs'

const scratch = await mkdtemp(join(tmpdir(), 'steady-pomodoro-'))
const file = join(scratch, 'profile', 'guest', 'tasks.sqlite')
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
const cycle = (count) => main().getByRole('button', { name: `Сбросить цикл: ${count} из 4` })
const minute = 60

try {
  await open()
  const layout = 'Собрать макет'
  await add(layout)
  await tools(layout).click()
  await item('Помодоро').click()
  await expect(page.getByRole('group', { name: 'Уведомление' })).toHaveText('Помодоро началось')
  await expect(shelf()).toContainText('Интервал 1 из 4')
  await expect(shelf()).toContainText(layout)
  // Without the settings and the change of the time, which come later.
  await expect(shelf().getByRole('button')).toHaveCount(3)
  await expect.poll(() => seconds(shelf())).toBeLessThan(25 * minute)
  await inShelf('Пауза').click()
  await expect(inShelf('Продолжить')).toBeVisible()
  const left = await seconds(shelf())

  // An early break, begun from the pause, keeps what is left of the interval.
  await shelf()
    .getByRole('button', { name: new RegExp(layout) })
    .click()
  await expect(cycle(0)).toBeVisible()
  await expect(tab('Помодоро')).toBeChecked()
  await button('Отдых').click()
  await expect(main()).toContainText('Короткий отдых')
  await expect(shelf()).toContainText('Короткий отдых')
  await expect.poll(() => seconds()).toBeLessThan(5 * minute)
  await button('Пауза').click()
  await button('К работе').click()
  await expect(main()).toContainText('Интервал 1 из 4')
  await expect.poll(() => seconds()).toBeLessThan(left)
  expect(left - (await seconds())).toBeLessThan(10)

  // The interval ends by itself: one full pomodoro, and the break waits.
  await app.quit()
  await app.quitted
  leaveOfStage(file, 3000)
  await open()
  await expect(button('Продолжить')).toBeVisible()
  await expect(main().getByRole('timer')).toHaveText('00:03')
  await button('Продолжить').click()
  await expect(button('Начать отдых')).toBeVisible()
  await expect(inShelf('Начать отдых')).toBeVisible()
  await expect(main().getByRole('timer')).toHaveText('05:00')
  await button('Начать отдых').click()
  await expect(button('Пауза')).toBeVisible()
  await button('К работе').click()
  await expect(main()).toContainText('Интервал 2 из 4')
  await cycle(1).click()
  await expect(cycle(0)).toBeVisible()

  // A file that takes no more leaves the session on a pause, in both places.
  await whileLocked(file, async () => {
    await expect(main().getByRole('alert')).toContainText(
      'Не удалось сохранить сессию. Повторите попытку.',
      { timeout: 60_000 },
    )
    await expect(shelf().getByRole('alert')).toContainText('Не удалось сохранить сессию')
  })
  const halted = await seconds()
  await button('Повторить').click()
  await expect(main().getByRole('alert')).toHaveCount(0)
  await expect(button('Продолжить')).toBeVisible()
  expect(await seconds()).toBe(halted)

  // «Стоп» saves the time of work alone, and the task stays open.
  await button('Стоп').click()
  await expect(button('Начать')).toBeVisible()
  await expect(records()).toHaveText([/^Собрать макетПомодоро · .*2[56] мин$/])
  await expect(day()).toContainText(/Полные помодоро ?1/)
  await rail('Задачи').click()
  await expect(
    main().getByRole('checkbox', { name: 'Выполнено: ' + layout, exact: true }),
  ).not.toBeChecked()
  console.log(
    'Packaged Steady.app: the guest ran a pomodoro of a task, took an early break and came back to the rest of the interval, met its own end once, began the cycle anew, kept the session over a locked file and saved the work alone',
  )
} catch (error) {
  await page?.screenshot({ path: join(tmpdir(), 'steady-pomodoro-failure.png') }).catch(() => {})
  throw error
} finally {
  await app?.close()
  services.close()
  await rm(scratch, { recursive: true, force: true })
}
