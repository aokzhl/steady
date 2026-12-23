// «Календарь» of the guest in the packaged app: the month, a whole day and a new task of a day (#168),
// the tasks without a day and moving them by dragging (#169). Run by `run-smoke.mjs`.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { fitsWidth, unavailableServices } from './guest-fixtures.mjs'
import { openPackagedApp } from './packaged-app.mjs'

const scratch = await mkdtemp(join(tmpdir(), 'steady-calendar-'))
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
}
async function restart() {
  await app.quit()
  await app.quitted
  await open()
}

// One moment for the whole run: a day does not change in the middle of it.
const now = new Date()
const isoOf = (date) =>
  [date.getFullYear(), date.getMonth() + 1, date.getDate()]
    .map((part) => String(part).padStart(2, '0'))
    .join('-')
/** The day `count` days from now as it is kept. */
const dayIn = (count) => isoOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() + count))
/** «23 декабря», as the calendar names a day of this year. */
const named = (iso) => {
  const [year, month, date] = iso.split('-').map(Number)
  return new Date(year, month - 1, date).toLocaleDateString('ru', { day: 'numeric', month: 'long' })
}
const [yesterday, today] = [-1, 0].map(dayIn)
/** How far today is from the Monday of its week, which is all in the grid of the month. */
const sinceMonday = (now.getDay() + 6) % 7
/** Two days of this week, neither today nor yesterday, which has its own checks. */
const [near, far] = [0, 1, 2, 3, 4, 5, 6]
  .map((day) => dayIn(day - sinceMonday))
  .filter((day) => day !== today && day !== yesterday)

const main = () => page.getByRole('main')
const inMain = (name) => main().getByRole('button', { name, exact: true })
const rail = (name) =>
  page.getByRole('navigation', { name: 'Разделы Steady' }).getByRole('button', { name })
const link = (name) =>
  page
    .getByRole('complementary', { name: 'Списки и проекты' })
    .getByRole('button', { name, exact: true })
const heading = () => main().getByRole('heading', { level: 1 })
const cell = (iso) => main().locator(`.month-day[data-day="${iso}"]`)
const cells = () => main().locator('.month-day')
const previews = (iso) => cell(iso).locator('.month-task')
const preview = (iso, title) => previews(iso).filter({ hasText: title })
const more = (iso) => cell(iso).locator('.month-more')
const dayButton = (iso) => cell(iso).getByRole('button', { name: /^Задачи на / })
const addTo = (iso) => cell(iso).getByRole('button', { name: /^Добавить задачу на / })
const check = (title) => main().getByRole('checkbox', { name: 'Выполнено: ' + title, exact: true })
const showCompleted = () => main().getByRole('checkbox', { name: 'Показывать выполненные' })
const group = (name) => main().getByRole('region', { name })
const undated = () => group(/^Без даты/)
const week = () => group(/^На этой неделе · день не выбран/)
const details = () => page.getByRole('complementary', { name: 'Детали задачи' })
const form = () => page.getByRole('complementary', { name: 'Новая задача' })
const chip = (place) => place.getByRole('button', { name: /^Расписание: / })
const notice = () => page.getByRole('group', { name: 'Уведомление' })
const outsideWeek = 'Недельное дело можно перенести только на день его недели (пн–вс)'

/** Brings the month of a day into view. */
async function showDay(iso) {
  if ((await cell(iso).count()) > 0) return
  const later = iso > (await cells().first().getAttribute('data-day'))
  await inMain(later ? 'Следующий месяц' : 'Предыдущий месяц').click()
  await expect(cell(iso)).toBeVisible()
}
/** Calls a command of the window as another device would: the user sees only the result. */
const elsewhere = (command, ...args) =>
  page.evaluate(
    async ([command, args]) => {
      const { scope } = await window.steady.getAccountContext()
      return window.steady[command](scope, ...args)
    },
    [command, args],
  )
const add = (title, day) => elsewhere('createTask', { title, day })
async function addSeries(title, day, repeat, plannedTime = null) {
  await elsewhere('saveDraft', {
    title,
    priority: null,
    note: null,
    project: null,
    labels: [],
    day,
    plannedTime,
    repeat,
    children: [],
    newChild: '',
  })
  return elsewhere('createTaskFromDraft')
}
/** Where an occurrence is planned as it is stored, whatever the window shows. */
const stored = (id) =>
  page.evaluate(async (id) => {
    const { scope } = await window.steady.getAccountContext()
    const task = await new Promise((resolve) => {
      const stop = window.steady.watchTask(scope, id, (task) => {
        setTimeout(() => stop())
        resolve(task)
      })
    })
    return [task.scheduledOn, task.plannedTime, task.completedAt]
  }, id)
const centre = async (locator) => {
  const { x, y, width, height } = await locator.boundingBox()
  return [x + width / 2, y + height / 2]
}
/** Takes `source` with the mouse and holds it over `target`. */
async function drag(source, target) {
  await page.mouse.move(...(await centre(source)))
  await page.mouse.down()
  const [x, y] = await centre(target)
  await page.mouse.move(x - 5, y, { steps: 4 })
  await page.mouse.move(x, y)
}
async function drop(source, target) {
  await drag(source, target)
  await expect(target).toHaveAttribute('data-over', 'true')
  await page.mouse.up()
}
const undo = () => notice().getByRole('button', { name: 'Отменить' }).click()

try {
  await open()
  await expect(link('Сегодня')).toHaveAttribute('aria-current', 'page')
  const busy = Array.from({ length: 9 }, (_, index) => `Дело ${index + 1}`)
  for (const title of busy) await add(title, today)
  const walk = await addSeries('Прогулка', dayIn(-8), { kind: 'daily' }, 540)

  // The typed title waits in its line for the way back from the calendar.
  await page.getByRole('textbox', { name: 'Новая задача' }).fill('Почти записано')
  await rail('Календарь').press('Enter')
  await expect(rail('Календарь')).toHaveAttribute('aria-current', 'page')
  await expect(link('Сегодня')).toHaveAttribute('aria-current', 'true')
  const month = await heading().textContent()
  expect(month?.toLowerCase()).toContain(now.toLocaleDateString('ru', { month: 'long' }))
  await expect(cells()).toHaveCount(await cells().count())
  expect((await cells().count()) % 7).toBe(0)
  await expect(dayButton(today)).toHaveAttribute('aria-current', 'date')
  await expect(dayButton(today)).toHaveAccessibleName(`Задачи на ${named(today)}: 10 задач`)
  await expect(addTo(today)).toHaveAccessibleName('Добавить задачу на ' + named(today))

  // The month fits the window, and «Ещё N» counts exactly what does not fit the cell.
  const lines = []
  for (const [width, height] of [
    [1440, 1000],
    [1440, 700],
    [900, 900],
    [480, 560],
  ]) {
    await page.setViewportSize({ width, height })
    await expect
      .poll(async () => {
        const shown = await previews(today).count()
        const hidden = Number((await more(today).textContent()).replace('Ещё ', ''))
        const box = await cell(today).boundingBox()
        const last = await more(today).boundingBox()
        return [shown + hidden, last.y + last.height <= box.y + box.height]
      })
      .toEqual([10, true])
    await expect(more(today)).toHaveAccessibleName(/^Ещё \d+ задач\S* на /)
    expect(await fitsWidth(main())).toBe(true)
    lines.push(await previews(today).count())
  }
  expect(lines[0]).toBeGreaterThan(lines[1])
  await expect(rail('Задачи')).toBeVisible()
  await page.setViewportSize({ width: 1440, height: 900 })

  // The arrows and «Сегодня»; a day of the series is on every day of it, also in the next month.
  await inMain('Следующий месяц').press('Enter')
  await expect(heading()).not.toHaveText(month)
  await expect(cells().first()).toBeVisible()
  for (const day of await cells().all())
    await expect(day.locator('.month-task').filter({ hasText: 'Прогулка' })).toHaveCount(1)
  await inMain('Предыдущий месяц').click()
  await expect(heading()).toHaveText(month)
  await inMain('Предыдущий месяц').click()
  await inMain('Предыдущий месяц').click()
  await expect(main().getByText('Задач в этом месяце нет')).toBeVisible()
  await inMain('Сегодня').click()
  await expect(heading()).toHaveText(month)
  await expect(main().getByText('Задач в этом месяце нет')).toHaveCount(0)

  // A press in the empty place of a day adds nothing; «+» opens the form with its day.
  const box = await cell(near).boundingBox()
  await page.mouse.click(box.x + box.width / 2, box.y + box.height - 6)
  await expect(form()).toHaveCount(0)
  await expect(details()).toHaveCount(0)
  await addTo(near).press('Enter')
  await expect(form().getByLabel('Название', { exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(form()).toHaveCount(0)
  await expect(addTo(near)).toBeFocused()
  await addTo(near).click()
  await form().getByLabel('Название', { exact: true }).fill('Врач')
  // The same draft goes to another day by its «+».
  await addTo(far).click()
  await expect(form().getByLabel('Название', { exact: true })).toHaveValue('Врач')
  await addTo(near).click()
  await expect(form().getByLabel('Название', { exact: true })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(preview(near, 'Врач')).toHaveCount(1)
  await expect(heading()).toHaveText(month)
  await expect(details().getByRole('textbox', { name: 'Название задачи' })).toHaveValue('Врач')
  await expect(notice()).toContainText('Задача создана')
  await details().getByRole('button', { name: 'Закрыть панель' }).click()
  await expect(details()).toHaveCount(0)
  await expect(preview(near, 'Врач')).toBeFocused()

  // The task of the calendar stays the selected one in a list that shows it.
  await more(today).click()
  const added = await add('Почта', today)
  await inMain('Почта').click()
  await rail('Задачи').click()
  await expect(main().locator(`[data-task-id="${added.id}"]`)).toHaveAttribute(
    'data-selected',
    'true',
  )
  await expect(details().getByRole('textbox', { name: 'Название задачи' })).toHaveValue('Почта')
  await elsewhere('deleteTask', added.taskId, false)
  await rail('Календарь').click()
  await inMain('К месяцу').click()

  // A missed day of the series is marked later, from its whole day: it stays on its day, and the lists
  // show the same occurrence.
  await showDay(yesterday)
  await dayButton(yesterday).press('Enter')
  await expect(heading()).toHaveText(new RegExp('^' + named(yesterday)))
  await expect(heading()).toBeFocused()
  await expect(check('Прогулка')).not.toBeChecked()
  await check('Прогулка').click()
  await expect(check('Прогулка')).toHaveCount(0)
  await showCompleted().click()
  await expect(check('Прогулка')).toBeChecked()
  await inMain('К месяцу').press('Enter')
  await expect(dayButton(yesterday)).toBeFocused()
  await expect(preview(yesterday, 'Прогулка')).toHaveAccessibleName('09:00 Прогулка, выполнено')
  await link('Выполненные').click()
  await expect(rail('Задачи')).toHaveAttribute('aria-current', 'page')
  await expect(main().locator('.task-row').filter({ hasText: 'Прогулка' })).toHaveCount(1)
  await link('Сегодня').click()
  await expect(page.getByRole('textbox', { name: 'Новая задача' })).toHaveValue('Почти записано')
  await check('Дело 1').click()

  // «Ещё N» opens the whole day; it and what is shown come back after a restart.
  await rail('Календарь').click()
  await inMain('Сегодня').click()
  await expect(preview(today, 'Дело 1')).toHaveAttribute('data-done', 'true')
  await more(today).press('Enter')
  await expect(heading()).toHaveText(named(today))
  await expect(main().locator('.task-row')).toHaveCount(10)
  await inMain('Дело 2').click()
  await expect(details()).toBeVisible()
  await restart()
  await expect(heading()).toHaveText(named(today))
  await expect(main().locator('.task-row')).toHaveCount(10)
  await expect(showCompleted()).toBeChecked()
  await expect(details()).toHaveCount(0)
  await showCompleted().click()
  await expect(main().locator('.task-row')).toHaveCount(9)
  // The details take the place of the calendar in a narrow window, and «Назад» returns to it.
  await page.setViewportSize({ width: 900, height: 900 })
  await inMain('Дело 2').click()
  await expect(main()).toBeHidden()
  await details().getByRole('button', { name: 'Назад' }).click()
  await expect(heading()).toHaveText(named(today))
  await expect(inMain('Дело 2')).toBeFocused()
  await inMain('К месяцу').click()
  // The month is back with the lines it had, and so is the focus.
  const shownThere = await previews(today).count()
  await previews(today).last().click()
  await expect(main()).toBeHidden()
  await details().getByRole('button', { name: 'Назад' }).click()
  await expect(previews(today)).toHaveCount(shownThere)
  await expect(previews(today).last()).toBeFocused()

  // The tasks without a day are apart, the same at any month; a week is on none of its days.
  await page.setViewportSize({ width: 1440, height: 900 })
  const idea = await add('Идея', null)
  const review = await addSeries('Итоги', today, { kind: 'weekly' })
  await expect(undated().getByRole('button', { name: 'Идея' })).toBeVisible()
  await expect(undated().getByRole('button', { name: 'Без даты: 1 задача' })).toBeVisible()
  await expect(week().getByRole('button', { name: 'Итоги' })).toBeVisible()
  await expect(main().locator('.month-task').filter({ hasText: 'Итоги' })).toHaveCount(0)
  await inMain('Следующий месяц').click()
  await expect(week().getByRole('button', { name: 'Итоги' })).toBeVisible()
  await undated()
    .getByRole('button', { name: /^Без даты/ })
    .press('Enter')
  await expect(undated().getByRole('button', { name: 'Идея' })).toHaveCount(0)
  await restart()
  await expect(heading()).not.toHaveText(month)
  await expect(undated().getByRole('button', { name: 'Идея' })).toHaveCount(0)
  await undated()
    .getByRole('button', { name: /^Без даты/ })
    .click()
  await inMain('Сегодня').click()

  // A one-off task goes from day to day with its time, and back.
  const doctor = await preview(near, 'Врач').getAttribute('data-task-id')
  await elsewhere('setTaskSchedule', doctor, { day: near, plannedTime: 780 }, {})
  await expect(preview(near, 'Врач')).toContainText('13:00')
  await drop(preview(near, 'Врач'), cell(far))
  await expect(notice()).toContainText('Перенесено')
  await expect(preview(near, 'Врач')).toHaveCount(0)
  await expect(preview(far, 'Врач')).toBeFocused()
  // A drag is no press: the details stay closed.
  await expect(details()).toHaveCount(0)
  await expect.poll(() => stored(doctor)).toEqual([far, 780, null])
  await undo()
  await expect(preview(near, 'Врач')).toContainText('13:00')
  await expect.poll(() => stored(doctor)).toEqual([near, 780, null])

  // Escape leaves everything as it was.
  await drag(preview(near, 'Врач'), cell(far))
  await expect(cell(far)).toHaveAttribute('data-over', 'true')
  await page.keyboard.press('Escape')
  await expect(cell(far)).not.toHaveAttribute('data-over')
  await page.mouse.up()
  await expect(preview(near, 'Врач')).toHaveCount(1)
  expect(await stored(doctor)).toEqual([near, 780, null])

  // What another device changes meanwhile stays: its time, and another day of the task.
  await drag(preview(near, 'Врач'), cell(far))
  await elsewhere('setTaskSchedule', doctor, { day: near, plannedTime: 840 }, {})
  await expect(preview(near, 'Врач')).toContainText('14:00')
  await page.mouse.up()
  await expect.poll(() => stored(doctor)).toEqual([far, 840, null])
  await drag(preview(far, 'Врач'), cell(near))
  await elsewhere('moveTask', { occurrence: doctor, from: far, to: null })
  await expect(undated().getByRole('button', { name: 'Врач' })).toBeVisible()
  await page.mouse.up()
  await expect(notice()).toHaveText('Задачу изменили. Перенесите её ещё раз.')
  expect((await stored(doctor))[0]).toBe(null)
  await elsewhere('setTaskSchedule', doctor, { day: near, plannedTime: 780 }, {})
  await expect(preview(near, 'Врач')).toContainText('13:00')

  // Without a date it loses its time, and «Отменить» brings both back.
  await drop(preview(near, 'Врач'), undated())
  await expect(undated().getByRole('button', { name: 'Врач' })).toBeVisible()
  await expect.poll(() => stored(doctor)).toEqual([null, null, null])
  await undo()
  await expect.poll(() => stored(doctor)).toEqual([near, 780, null])
  // The next one goes up to its place.
  await expect(undated().getByRole('button', { name: 'Врач' })).toHaveCount(0)
  await drop(undated().getByRole('button', { name: 'Идея' }), cell(far))
  await expect.poll(() => stored(idea.id)).toEqual([far, null, null])

  // A day of a series goes to another day alone, and always has one.
  const moved = await preview(near, 'Прогулка').getAttribute('data-task-id')
  await drag(preview(near, 'Прогулка'), undated())
  await expect(undated()).not.toHaveAttribute('data-over')
  await page.mouse.up()
  await expect(preview(near, 'Прогулка')).toHaveCount(1)
  expect((await stored(moved))[0]).toBe(near)
  await drop(preview(near, 'Прогулка'), cell(far))
  await expect.poll(async () => (await stored(moved))[0]).toBe(far)
  await expect(dayButton(far)).toHaveAccessibleName(/: 3 задачи$/)
  await undo()
  await expect.poll(async () => (await stored(moved))[0]).toBe(near)

  // A week takes only its days: another one tells why and stands out in nothing.
  const weekly = () => week().getByRole('button', { name: 'Итоги' })
  const outside = (await cell(dayIn(7 - sinceMonday)).count())
    ? dayIn(7 - sinceMonday)
    : dayIn(-1 - sinceMonday)
  await drag(weekly(), cell(outside))
  await expect(cell(outside)).toHaveAttribute('data-refused', 'true')
  await expect(cell(outside)).not.toHaveAttribute('data-over')
  await page.mouse.up()
  await expect(notice()).toHaveText(outsideWeek)
  await expect(weekly()).toBeVisible()
  await drop(weekly(), cell(far))
  await expect.poll(async () => (await stored(review.id))[0]).toBe(far)
  await expect(weekly()).toHaveCount(0)
  await drop(preview(far, 'Итоги'), undated())
  await expect(weekly()).toBeVisible()
  await undo()
  await expect(preview(far, 'Итоги')).toHaveCount(1)

  // The same by the keyboard, in «Расписание».
  await preview(far, 'Идея').press('Enter')
  await expect(chip(details())).toBeFocused()
  await chip(details()).press('Enter')
  const schedule = page.getByRole('dialog', { name: 'Расписание' })
  await schedule.getByRole('button', { name: 'Сегодня', exact: true }).press('Enter')
  await schedule.getByRole('button', { name: 'Готово' }).press('Enter')
  await expect.poll(() => stored(idea.id)).toEqual([today, null, null])
  await expect(notice()).toContainText('Перенесено')
  await expect(dayButton(today)).toHaveAccessibleName(/: 10 задач$/)
  await expect(chip(details())).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(details()).toHaveCount(0)

  // The lists show the moved ones on their new days, also after a restart.
  await restart()
  await expect(preview(far, 'Итоги')).toHaveCount(1)
  await link('Сегодня').click()
  await expect(inMain('Идея')).toBeVisible()
  await expect(inMain('Прогулка')).toBeVisible()
  expect((await stored(walk.id))[2]).toBe(null)
  console.log(
    'Packaged Steady.app: the guest saw the month with exact «Ещё N» at every size, marked a missed day of a series, created a task on a day, and moved tasks between days and the ones without a day by dragging with its undo, Escape and a refusal',
  )
} catch (error) {
  await page?.screenshot({ path: join(tmpdir(), 'steady-calendar-failure.png') }).catch(() => {})
  throw error
} finally {
  await app?.close()
  services.close()
  await rm(scratch, { recursive: true, force: true })
}
