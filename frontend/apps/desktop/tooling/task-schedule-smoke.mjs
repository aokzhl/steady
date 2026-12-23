// «Расписание» of the guest in the packaged app (#156): the day and the time in the details and in
// «Новая задача». Run by `run-smoke.mjs`.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { unavailableServices, whileLocked } from './guest-fixtures.mjs'
import { openPackagedApp } from './packaged-app.mjs'

const scratch = await mkdtemp(join(tmpdir(), 'steady-task-schedule-'))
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
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect(page.getByRole('main').getByRole('button', { name: 'Новая задача' })).toBeVisible()
}

/** The day `count` days from now: as it is kept, as it is typed and as the chip reads. */
function dayIn(count) {
  const now = new Date()
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + count)
  const [d, m] = [date.getDate(), date.getMonth() + 1].map((part) => String(part).padStart(2, '0'))
  return {
    iso: `${date.getFullYear()}-${m}-${d}`,
    typed: `${d}.${m}.${date.getFullYear()}`,
    label:
      date.toLocaleDateString('ru', { day: 'numeric', month: 'short' }) +
      (date.getFullYear() === now.getFullYear() ? '' : ' ' + date.getFullYear()),
  }
}

const region = (name) => page.getByRole('region', { name, exact: true })
const row = (title) => page.getByRole('main').getByRole('button', { name: title, exact: true })
const link = (list) =>
  page.getByRole('navigation', { name: 'Списки' }).getByRole('button', { name: list, exact: true })
const heading = () => page.getByRole('heading', { level: 1 })
const details = () => page.getByRole('complementary', { name: 'Детали задачи' })
const form = () => page.getByRole('complementary', { name: 'Новая задача' })
const titleOfDetails = () => details().getByRole('textbox', { name: 'Название задачи' })
const chip = () => page.getByRole('button', { name: /^Расписание: / })
/** Also waits until «Расписание» is gone: the next click on the chip would only close it. */
async function chipReads(label) {
  await expect(chip()).toHaveAccessibleName('Расписание: ' + label)
  await expect(schedule()).toBeHidden()
}
const schedule = () => page.getByRole('dialog', { name: 'Расписание' })
const inSchedule = (name) => schedule().getByRole('button', { name, exact: true })
const typedDay = () => schedule().getByRole('textbox', { name: 'Дата вручную' })
const gridDay = (iso) => schedule().locator(`[data-day="${iso}"]`).getByRole('button')
const timeRow = () => schedule().getByRole('button', { name: /^Время/ })
const time = () => schedule().getByLabel('Плановое время')
const done = () => inSchedule('Готово')
const problem = () => schedule().getByRole('alert')

/** The tasks of a list with their schedule as the package gives them. */
const listed = (list) =>
  page.evaluate(
    ([list, day]) =>
      new Promise((resolve) => {
        void window.steady.getAccountContext().then(({ scope }) => {
          const stop = window.steady.watchTaskList(scope, list, day, (items) => {
            stop()
            resolve(
              items.map(({ title, scheduledOn, plannedTime, completedAt }) => ({
                title,
                scheduledOn,
                plannedTime,
                completedAt,
              })),
            )
          })
        })
      }),
    [list, dayIn(0).iso],
  )
const planned = async (list, title) => (await listed(list)).find((item) => item.title === title)

async function quickAdd(title) {
  const line = page.getByRole('textbox', { name: 'Новая задача' })
  await line.fill(title)
  await line.press('Enter')
  await expect(line).toHaveValue('')
}

try {
  await open()
  const task = 'Подготовить экран'
  await quickAdd('Купить хлеб')
  await quickAdd(task)
  await row(task).press('Enter')
  await details().getByRole('button', { name: 'Выполнить', exact: true }).click()
  await expect(details().getByRole('button', { name: 'Выполнено', exact: true })).toBeVisible()
  // The window shows a mark before it is written, so what is stored is waited for here and below.
  const marked = async () => (await planned('today', task)).completedAt
  await expect.poll(marked).toEqual(expect.any(String))
  const completedAt = await marked()

  // The keyboard: Enter opens «Расписание» on the day, the arrows walk the grid, Tab goes on to the
  // time and the buttons and around to the presets and the field.
  await chip().press('Enter')
  await expect(gridDay(dayIn(0).iso)).toBeFocused()
  await expect(gridDay(dayIn(0).iso)).toHaveAccessibleName(/^Сегодня, .*, выбрано$/)
  await page.keyboard.press('ArrowDown')
  await expect(gridDay(dayIn(7).iso)).toBeFocused()
  await page.keyboard.press('ArrowUp')
  await page.keyboard.press('ArrowRight')
  await expect(gridDay(dayIn(1).iso)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(gridDay(dayIn(1).iso)).toHaveAccessibleName(/, выбрано$/)
  await expect(typedDay()).toHaveValue(dayIn(1).typed)
  for (const stop of [
    timeRow(),
    schedule().getByRole('button', { name: /^Повтор/ }),
    inSchedule('Скопировать дату'),
    inSchedule('Отмена'),
    done(),
  ]) {
    await page.keyboard.press('Tab')
    await expect(stop).toBeFocused()
  }
  for (const stop of [
    inSchedule('Убрать дату'),
    inSchedule('Сегодня'),
    inSchedule('Завтра'),
    inSchedule('Через неделю'),
    typedDay(),
  ]) {
    await page.keyboard.press('Tab')
    await expect(stop).toBeFocused()
  }
  // Nothing is applied before «Готово»; then the task goes to Tomorrow, still open in the details.
  await expect(chip()).toHaveAccessibleName('Расписание: Сегодня')
  await done().press('Enter')
  await expect(schedule()).toBeHidden()
  await expect(chip()).toBeFocused()
  await chipReads('Завтра')
  await expect(row(task)).toHaveCount(0)
  await expect(titleOfDetails()).toHaveValue(task)
  // The completion keeps its moment.
  await expect
    .poll(() => planned('tomorrow', task))
    .toEqual({
      title: task,
      scheduledOn: dayIn(1).iso,
      plannedTime: null,
      completedAt,
    })
  await details().getByRole('button', { name: 'Выполнено', exact: true }).click()
  await expect(link('Завтра')).toHaveAccessibleDescription('1')

  // «Отмена», Escape and a click outside drop what was chosen.
  for (const close of [
    () => inSchedule('Отмена').click(),
    () => page.keyboard.press('Escape'),
    () => heading().click(),
  ]) {
    await chip().click()
    await inSchedule('Через неделю').click()
    await expect(typedDay()).toHaveValue(dayIn(7).typed)
    await timeRow().click()
    await inSchedule('09:00').click()
    await close()
    await expect(schedule()).toBeHidden()
    await chipReads('Завтра')
  }

  // A typed text that is not a day tells so, also at «Готово», and «Расписание» stays open.
  await chip().click()
  await typedDay().fill('31.02.2027')
  await done().click()
  await expect(problem()).toHaveText('Не удалось разобрать дату. Пример: 24.12.2026')
  await expect(schedule()).toBeVisible()
  await typedDay().fill('послезавтра')
  await expect(problem()).toHaveCount(0)
  await typedDay().press('Enter')
  await expect(problem()).toBeVisible()
  await expect(typedDay()).toHaveAttribute('aria-invalid', 'true')
  // A preset takes its place.
  await inSchedule('Через неделю').click()
  await expect(problem()).toHaveCount(0)
  await expect(typedDay()).toHaveValue(dayIn(7).typed)

  // The date goes to the clipboard as the field reads it back. The check keeps the clipboard of
  // the user: the page gives the text here instead.
  await page.evaluate(() => {
    window.copied = []
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText: async (text) => void window.copied.push(text) },
    })
  })
  await inSchedule('Скопировать дату').click()
  await expect(inSchedule('Дата скопирована')).toBeVisible()
  const [copied] = await page.evaluate(() => window.copied)
  expect(copied).toBe(dayIn(7).iso)
  await done().click()
  await chipReads(dayIn(7).label)
  await link('Сегодня').click()
  await row('Купить хлеб').click()
  await chip().click()
  await typedDay().fill(copied)
  await typedDay().press('Enter')
  await expect(gridDay(dayIn(7).iso)).toHaveAccessibleName(/, выбрано$/)
  await expect(typedDay()).toHaveValue(dayIn(7).typed)
  // A second Enter, with the day read, is «Готово».
  await typedDay().press('Enter')
  await expect(schedule()).toBeHidden()
  await chipReads(dayIn(7).label)
  await expect(link('Сегодня')).toHaveAccessibleDescription('')

  // Leafing through the months keeps the chosen day until another one is clicked.
  await chip().click()
  const caption = await schedule().getByRole('grid').getAttribute('aria-label')
  await schedule().getByRole('button', { name: 'Перейти к следующему месяцу' }).click()
  await expect(schedule().getByRole('grid')).not.toHaveAccessibleName(caption)
  await expect(schedule().locator('[data-day]')).toHaveCount(42)
  await expect(typedDay()).toHaveValue(dayIn(7).typed)
  // Yesterday, typed without the zero of its day, makes the open task overdue in Today.
  await typedDay().fill(dayIn(-1).typed.replace(/^0/, ''))
  // A write that fails keeps «Расписание» with what was chosen.
  await whileLocked(guestFile, async () => {
    await done().click()
    await expect(problem()).toHaveText('Не удалось сохранить задачу. Повторите попытку.')
    await expect(typedDay()).toHaveValue(dayIn(-1).typed)
  })
  await done().click()
  await expect(schedule()).toBeHidden()
  const overdue = region('Задачи на сегодня').getByRole('region', { name: 'Просроченные' })
  await expect(overdue.getByRole('button', { name: 'Купить хлеб', exact: true })).toBeVisible()
  await expect(titleOfDetails()).toHaveValue('Купить хлеб')

  // A time: the options, the field and «Убрать время», which leaves the day.
  await chip().click()
  await timeRow().click()
  await inSchedule('18:00').click()
  await expect(time()).toHaveValue('18:00')
  await inSchedule('Сегодня').click()
  await done().click()
  await chipReads('Сегодня · 18:00')
  await chip().click()
  await timeRow().click()
  await inSchedule('Убрать время').click()
  await expect(time()).toHaveValue('')
  await done().click()
  await chipReads('Сегодня')
  // Without a date there is no time either; a time brings Today back.
  await chip().click()
  await timeRow().click()
  await time().fill('07:45')
  await inSchedule('Убрать дату').click()
  await expect(time()).toHaveValue('')
  await expect(typedDay()).toHaveValue('')
  await done().click()
  await chipReads('Без даты')
  await expect(row('Купить хлеб')).toHaveCount(0)
  await expect(titleOfDetails()).toHaveValue('Купить хлеб')
  await expect
    .poll(() => planned('inbox', 'Купить хлеб'))
    .toMatchObject({
      scheduledOn: null,
      plannedTime: null,
    })
  await chip().click()
  await timeRow().click()
  await inSchedule('09:00').click()
  await expect(typedDay()).toHaveValue(dayIn(0).typed)
  await done().click()
  await chipReads('Сегодня · 09:00')
  await expect(row('Купить хлеб')).toHaveAccessibleDescription('Сегодня, 09:00')

  // A time chosen beside a text that was not a day still gets one once the text is erased.
  await chip().click()
  await inSchedule('Убрать дату').click()
  await typedDay().fill('abc')
  await timeRow().click()
  await inSchedule('09:00').click()
  await expect(problem()).toBeVisible()
  await expect(typedDay()).toHaveValue('abc')
  await typedDay().fill('')
  await done().click()
  await expect(schedule()).toBeHidden()
  await chipReads('Сегодня · 09:00')

  // The options of the time are beside the grid in a wide window and under it in a narrow one,
  // where «Расписание» is a dialog in the middle.
  const boxes = async () => {
    await timeRow().click()
    const options = await page.getByRole('region', { name: 'Настройка времени' }).boundingBox()
    const grid = await schedule().getByRole('grid').boundingBox()
    return { options, grid, all: await schedule().boundingBox() }
  }
  await chip().click()
  let shown = await boxes()
  expect(shown.options.x).toBeGreaterThan(shown.grid.x + shown.grid.width)
  expect(shown.all.width).toBe(552)
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 900, height: 820 })
  await expect(region('Задачи на сегодня')).toBeHidden()
  await chip().press('Enter')
  await expect(gridDay(dayIn(0).iso)).toBeFocused()
  shown = await boxes()
  expect(shown.options.y).toBeGreaterThan(shown.grid.y + shown.grid.height)
  expect(Math.round(shown.all.x + shown.all.width / 2)).toBe(450)
  await inSchedule('Завтра').click()
  await done().press('Enter')
  await expect(schedule()).toBeHidden()
  await expect(chip()).toBeFocused()
  await chipReads('Завтра · 09:00')
  // The task is not in Today any more, and its details stay until the user leaves them.
  await expect(titleOfDetails()).toHaveValue('Купить хлеб')
  await details().getByRole('button', { name: 'Назад' }).click()
  await expect(details()).toBeHidden()
  await expect(page.getByRole('heading', { name: 'На сегодня задач нет' })).toBeVisible()
  await page.setViewportSize({ width: 1440, height: 900 })

  // The schedule of «Новая задача» is kept in its draft and given to the task.
  await page.keyboard.press('Meta+n')
  await form().getByRole('textbox', { name: 'Название' }).fill('Из формы')
  await chip().click()
  await typedDay().fill(dayIn(9).typed)
  await timeRow().click()
  await inSchedule('13:00').click()
  await done().click()
  await expect(form()).toBeVisible()
  await chipReads(dayIn(9).label + ' · 13:00')
  await app.close()
  await open()
  await page.keyboard.press('Meta+n')
  await chipReads(dayIn(9).label + ' · 13:00')
  await form().getByRole('button', { name: 'Создать задачу' }).click()
  await expect(titleOfDetails()).toHaveValue('Из формы')
  await chipReads(dayIn(9).label + ' · 13:00')
  // A restart keeps every day and time.
  await expect.poll(() => planned('tomorrow', 'Купить хлеб')).toMatchObject({ plannedTime: 540 })
  await expect.poll(() => planned('next7', task)).toBeUndefined()
  await expect
    .poll(() => planned('all', task))
    .toMatchObject({ scheduledOn: dayIn(7).iso, plannedTime: null })
  await expect
    .poll(() => planned('all', 'Из формы'))
    .toMatchObject({
      scheduledOn: dayIn(9).iso,
      plannedTime: 780,
    })
  console.log('Packaged Steady.app verified «Расписание» of the guest.')
} finally {
  await app?.close()
  services.close()
  await rm(scratch, { recursive: true, force: true })
}
