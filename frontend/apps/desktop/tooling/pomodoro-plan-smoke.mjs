// The settings of the pomodoro in the packaged app (#174, #176, #177): what is left changed twice without a
// stop, the general ones, the ones for one run and for good, and the ones of a task and its subtask, over a
// restart. Run by `run-smoke.mjs`.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { fitsWidth, unavailableServices } from './guest-fixtures.mjs'
import { openPackagedApp } from './packaged-app.mjs'

const scratch = await mkdtemp(join(tmpdir(), 'steady-pomodoro-plan-'))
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
const tools = (title) => main().getByRole('button', { name: 'Инструменты времени: ' + title })
const item = (name) => page.getByRole('menuitem', { name, exact: true })
const dialog = () => page.getByRole('dialog', { name: 'Параметры помодоро' })
const inDialog = (name) => dialog().getByRole('button', { name, exact: true })
const number = (name) => dialog().getByRole('spinbutton', { name, exact: true })
const change = () => page.getByRole('dialog', { name: 'Изменить остаток' })
const details = (name = 'Детали задачи') => page.getByRole('complementary', { name })
const section = (place, name = 'Инструменты') => place.getByRole('region', { name, exact: true })
const choice = (place, name) => place.getByRole('radio', { name, exact: true })
const seconds = async (place = shelf()) => {
  const [minutes, rest] = (await place.getByRole('timer').textContent()).split(':').map(Number)
  return minutes * 60 + rest
}
const minute = 60

try {
  await open()
  const layout = 'Собрать макет'
  const letter = 'Написать письмо'
  const field = main().getByRole('textbox', { name: 'Новая задача' })
  for (const title of [layout, letter]) {
    await field.fill(title)
    await field.press('Enter')
    await expect(button(title)).toBeVisible()
  }

  // Five minutes twice, the second time from «Фокус» with one Enter, and the time goes on.
  await tools(layout).click()
  await item('Помодоро').click()
  await inShelf('Изменить оставшееся время').click()
  await expect(change().getByRole('spinbutton')).toBeFocused()
  await change().getByRole('spinbutton').press('ArrowUp')
  await expect(change()).toContainText(/Новый остаток: (31:00|30:\d\d)/)
  await page.keyboard.press('Escape')
  await expect(change()).toHaveCount(0)
  await expect(inShelf('Изменить оставшееся время')).toBeFocused()
  expect(await seconds()).toBeLessThanOrEqual(25 * minute)
  await inShelf('Изменить оставшееся время').press('Enter')
  await expect(change().getByRole('spinbutton')).toHaveValue('5')
  await change().getByRole('button', { name: 'Прибавить минуту' }).click()
  await change().getByRole('button', { name: 'Убавить минуту' }).click()
  await change().getByRole('button', { name: 'Применить' }).click()
  await expect.poll(() => seconds()).toBeGreaterThan(29 * minute)
  await rail('Фокус').click()
  await button('Изменить оставшееся время').click()
  await change().getByRole('spinbutton').press('Enter')
  await expect.poll(() => seconds(main())).toBeGreaterThan(34 * minute)
  await expect.poll(() => seconds()).toBeGreaterThan(34 * minute)
  await expect(inShelf('Пауза')).toBeVisible()

  // Down to nothing it ends by hand: the break waits, and nothing is counted as a full pomodoro.
  for (let count = 0; count < 2; count += 1) {
    await button('Изменить оставшееся время').click()
    await change().getByRole('spinbutton').fill('-20')
    await change().getByRole('spinbutton').press('Enter')
    await expect(change()).toHaveCount(0)
  }
  await expect(button('Начать отдых')).toBeVisible()
  await expect(button('Начать отдых')).toBeFocused()
  await expect(button('Изменить оставшееся время')).toHaveCount(0)
  await button('Стоп').click()
  await expect(button('Сбросить цикл: 0 из 4')).toBeVisible()

  // The general settings: a wrong number is told and stays, Escape changes nothing.
  await expect(main()).toContainText('4 × 25 мин · отдых 5 / 15 мин')
  await button('Параметры').click()
  await number('Работа, мин').fill('181')
  await number('Работа, мин').press('Enter')
  await expect(dialog().getByRole('alert')).toHaveText('Целое число от 1 до 180')
  await expect(number('Работа, мин')).toBeFocused()
  await expect(number('Работа, мин')).toHaveValue('181')
  await page.keyboard.press('Escape')
  await expect(dialog()).toHaveCount(0)
  await expect(main()).toContainText('4 × 25 мин')
  await expect(button('Параметры')).toBeFocused()
  await button('Параметры').press('Enter')
  await number('Работа, мин').fill('50')
  await number('Короткий отдых, мин').fill('10')
  await dialog().getByRole('switch', { name: 'Автоматически начинать отдых' }).press('Space')
  // One interval has no breaks, and they come back as they were typed.
  await number('Интервалов').fill('1')
  await expect(number('Короткий отдых, мин')).toHaveCount(0)
  await expect(dialog().getByRole('switch')).toHaveCount(0)
  await number('Интервалов').fill('3')
  await expect(number('Короткий отдых, мин')).toHaveValue('10')
  await inDialog('Сохранить').click()
  await expect(dialog()).toHaveCount(0)
  await expect(main()).toContainText('3 × 50 мин · отдых 10 / 15 мин')
  await expect(main()).toContainText('50:00')

  // For one run of a task, which goes by the general ones again after it.
  await rail('Задачи').click()
  await tools(letter).click()
  await item('Настроить помодоро…').press('Enter')
  await expect(dialog()).toContainText(letter)
  await expect(number('Работа, мин')).toHaveValue('50')
  await number('Интервалов').fill('1')
  await number('Работа, мин').fill('10')
  await number('Работа, мин').press('Enter')
  await expect(shelf()).toContainText('Интервал 1 из 1')
  await expect.poll(() => seconds()).toBeLessThanOrEqual(10 * minute)
  await expect(tools(letter)).toBeFocused()
  await inShelf('Стоп').click()
  await expect(shelf()).toHaveCount(0)
  await button(letter).click()
  await expect(choice(section(details()), 'Общие')).toBeChecked()
  await expect(section(details())).toContainText('Как в общих: 3 × 50 мин')

  // For good, with «Запомнить».
  await tools(letter).click()
  await item('Настроить помодоро…').click()
  await number('Работа, мин').fill('20')
  await dialog()
    .getByRole('checkbox', { name: /^Запомнить/ })
    .press('Space')
  await inDialog('Начать помодоро').click()
  await expect(shelf()).toContainText('Интервал 1 из 3')
  await inShelf('Стоп').click()
  await expect(choice(section(details()), 'Свои')).toBeChecked()
  await expect(section(details())).toContainText('3 × 20 мин')

  // The details change them, and a subtask goes by its task until it has its own.
  await section(details()).getByRole('button', { name: 'Изменить…' }).click()
  await number('Работа, мин').fill('15')
  await inDialog('Сохранить').click()
  await expect(section(details())).toContainText('3 × 15 мин')
  const subtask = details().getByRole('textbox', { name: 'Новая подзадача' })
  await subtask.fill('Черновик')
  await subtask.press('Enter')
  await details().getByRole('button', { name: 'Открыть подзадачу Черновик' }).click()
  const child = section(details('Детали подзадачи'))
  await expect(choice(child, 'Как у родителя')).toBeChecked()
  await expect(child).toContainText('Как у родителя: 3 × 15 мин')
  await choice(child, 'Как у родителя').press('ArrowRight')
  await expect(choice(child, 'Свои')).toBeChecked()
  await child.getByRole('button', { name: 'Изменить…' }).click()
  await expect(dialog()).toContainText('Черновик')
  await number('Работа, мин').fill('5')
  await inDialog('Сохранить').click()
  await expect(child).toContainText('3 × 5 мин')

  // A new task takes its settings with it, and its subtask its own.
  const plan = 'План недели'
  await page.keyboard.press('Meta+n')
  const form = details('Новая задача')
  await form.getByRole('textbox', { name: 'Название', exact: true }).fill(plan)
  await choice(section(form), 'Свои').check()
  await section(form).getByRole('button', { name: 'Изменить…' }).click()
  await number('Работа, мин').fill('45')
  await number('Работа, мин').press('Enter')
  await expect(dialog()).toHaveCount(0)
  await expect(section(form)).toContainText('3 × 45 мин')
  await form.getByRole('textbox', { name: 'Новая подзадача' }).fill('Список')
  await form.getByRole('textbox', { name: 'Новая подзадача' }).press('Enter')
  await form.getByRole('button', { name: 'Список', exact: true }).click()
  const ofChild = section(form, 'Инструменты подзадачи')
  await expect(ofChild).toContainText('Как у родителя: 3 × 45 мин')
  await choice(ofChild, 'Свои').check()
  await form.getByRole('button', { name: 'Создать задачу' }).click()
  await expect(section(details())).toContainText('3 × 45 мин')
  await expect(choice(section(details()), 'Свои')).toBeChecked()

  // Everything is there after a restart, and «Фокус» goes by the task that is chosen.
  await app.quit()
  await app.quitted
  await open()
  // The window knows where the user was.
  await expect(rail('Задачи')).toHaveAttribute('aria-current', 'page')
  await rail('Фокус').click()
  await expect(main()).toContainText('3 × 50 мин · отдых 10 / 15 мин')
  await main()
    .getByRole('button', { name: /^Задача для фокуса: / })
    .click()
  await page.getByRole('menuitemradio', { name: letter }).click()
  await expect(main()).toContainText('3 × 15 мин')
  await button('Параметры').click()
  await expect(dialog()).toContainText(letter)
  await page.setViewportSize({ width: 480, height: 560 })
  await expect(inDialog('Сохранить')).toBeVisible()
  expect(await fitsWidth(dialog())).toBe(true)
  await page.keyboard.press('Escape')
  await button('Начать').click()
  await expect.poll(() => seconds()).toBeLessThanOrEqual(15 * minute)
  for (const name of ['Изменить оставшееся время', 'Пауза', 'Стоп'])
    await expect(inShelf(name)).toBeInViewport({ ratio: 1 })
  expect(await fitsWidth(page.locator('.today-window'))).toBe(true)
  console.log(
    'Packaged Steady.app: the guest changed what is left of a pomodoro twice and down to nothing, set the general settings, the ones for one run and the ones of a task, its subtask and a new task, and found them after a restart',
  )
} catch (error) {
  await page
    ?.screenshot({ path: join(tmpdir(), 'steady-pomodoro-plan-failure.png') })
    .catch(() => {})
  throw error
} finally {
  await app?.close()
  services.close()
  await rm(scratch, { recursive: true, force: true })
}
