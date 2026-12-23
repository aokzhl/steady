// Changing and ending a series of the guest in the packaged app from one of its days on (#166), and a
// task once a week: its day, its skip and what comes back (#167). Run by `run-smoke.mjs`.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { unavailableServices, whileLocked } from './guest-fixtures.mjs'
import { openPackagedApp } from './packaged-app.mjs'

const scratch = await mkdtemp(join(tmpdir(), 'steady-series-'))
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
  await expect(main().getByRole('button', { name: 'Новая задача' })).toBeVisible()
}
async function restart() {
  await app.quit()
  await app.quitted
  await open()
}

// One moment for the whole run: a day does not change in the middle of it.
const now = new Date()
/** The day `count` days from now as it is kept. */
function dayIn(count) {
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + count)
  const [m, d] = [date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, '0'))
  return `${date.getFullYear()}-${m}-${d}`
}
const [yesterday, today, tomorrow] = [-1, 0, 1].map(dayIn)
/** How far today is from the Monday of its week. */
const sinceMonday = (now.getDay() + 6) % 7
const sunday = dayIn(6 - sinceMonday)
const nextMonday = dayIn(7 - sinceMonday)

const main = () => page.getByRole('main')
const link = (name) =>
  page
    .getByRole('complementary', { name: 'Списки и проекты' })
    .getByRole('button', { name, exact: true })
const rows = (title) => main().locator('.task-row').filter({ hasText: title })
const row = (title) => main().getByRole('button', { name: title, exact: true })
const check = (title) => main().getByRole('checkbox', { name: 'Выполнено: ' + title, exact: true })
const details = () => page.getByRole('complementary', { name: 'Детали задачи' })
const form = () => page.getByRole('complementary', { name: 'Новая задача' })
const inDetails = (name) => details().getByRole('button', { name, exact: true })
const chip = (place = details()) => place.getByRole('button', { name: /^Расписание: / })
const chipReads = (label) => expect(chip()).toHaveAccessibleName('Расписание: ' + label)
const schedule = () => page.getByRole('dialog', { name: 'Расписание' })
const inSchedule = (name) => schedule().getByRole('button', { name, exact: true })
const repeatRow = () => schedule().getByRole('button', { name: /^Повтор / })
const timeRow = () => schedule().getByRole('button', { name: /^Время / })
const kind = () => schedule().getByRole('button', { name: /^Правило повторения: / })
const gridDay = (iso) => schedule().locator(`[data-day="${iso}"]`).getByRole('button')
/** Brings the month of the day into view: six weeks from its first Monday do not have each neighbour. */
async function showDay(iso) {
  if ((await gridDay(iso).count()) > 0) return
  const later = iso > (await schedule().locator('[data-day]').first().getAttribute('data-day'))
  await schedule()
    .getByRole('button', { name: later ? /следующ/i : /предыдущ/i })
    .click()
  await expect(gridDay(iso)).toBeVisible()
}
async function isMarked(iso) {
  await showDay(iso)
  await expect(gridDay(iso)).toHaveAccessibleName(/, день повтора/)
}
async function isNotMarked(iso) {
  await showDay(iso)
  await expect(gridDay(iso)).not.toHaveAccessibleName(/, день повтора/)
}
/** A line under the month; a screen reader hears it apart as it changes. */
const note = (text) => schedule().locator('p[data-state]').filter({ hasText: text })
const notice = () => page.getByRole('group', { name: 'Уведомление' })
const outsideWeek = 'Недельное дело можно перенести только на день его недели (пн–вс)'

/** Opens the options of the repeat in the open «Расписание» and takes the kind `name`. */
async function chooseKind(name) {
  if ((await repeatRow().getAttribute('aria-expanded')) === 'false') await repeatRow().click()
  await kind().click()
  await page.getByRole('menuitemradio', { name, exact: true }).click()
  await expect(kind()).toHaveAccessibleName('Правило повторения: ' + name)
}
/** Skips the week by the menu of its row, with the keyboard alone. */
async function skipInRow(title) {
  await rows(title)
    .getByRole('button', { name: 'Инструменты времени: ' + title })
    .press('Enter')
  await expect(page.getByRole('menuitem').first()).toBeFocused()
  await page.keyboard.press('End')
  await expect(page.getByRole('menuitem', { name: 'Пропустить неделю' })).toBeFocused()
  await page.keyboard.press('Enter')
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
async function addElsewhere(title, day, repeat) {
  await elsewhere('saveDraft', {
    title,
    priority: null,
    note: null,
    project: null,
    labels: [],
    day,
    plannedTime: null,
    repeat,
    children: [],
    newChild: '',
  })
  return elsewhere('createTaskFromDraft')
}
/** The items of a task in a list as they are stored, whatever the window shows. */
const stored = (list, title) =>
  page.evaluate(
    async ([list, title, today]) => {
      const { scope } = await window.steady.getAccountContext()
      const items = await new Promise((resolve) => {
        const stop = window.steady.watchTaskList(scope, list, today, (items) => {
          setTimeout(() => stop())
          resolve(items)
        })
      })
      return items.filter((item) => item.title === title)
    },
    [list, title, today],
  )
/** «2026-12-24 ✓», and what an occurrence of a week without a day is of: «week 2026-12-21». */
const days = async (list, title) =>
  (await stored(list, title)).map(
    ({ scheduledOn, series, completed, skipped }) =>
      (scheduledOn ?? (series ? `${series.period} ${series.on}` : 'без даты')) +
      (completed ? ' ✓' : skipped ? ' →' : ''),
  )
const thisWeek = 'week ' + dayIn(-sinceMonday)
const nextWeek = 'week ' + nextMonday

try {
  await open()
  await expect(link('Сегодня')).toHaveAttribute('aria-current', /.+/)

  // A series from yesterday on, with tomorrow done already.
  await addElsewhere('Прогулка', yesterday, { kind: 'daily' })
  await link('Завтра').click()
  await check('Прогулка').click()
  await expect(check('Прогулка')).toBeChecked()
  await link('Сегодня').click()
  await row('Прогулка').click()

  // The time and the repeat change the series from today on; the month marks the days as they will be.
  await chip().click()
  await expect(note(/^Повтор и время изменятся с \d/)).toBeVisible()
  await timeRow().click()
  await inSchedule('09:00').click()
  await chooseKind('По дням недели')
  await isMarked(yesterday)
  await isNotMarked(tomorrow)
  await isMarked(dayIn(7))
  await inSchedule('Готово').click()
  await expect(schedule()).toBeHidden()
  await chipReads('Сегодня · 09:00, По дням недели')
  await expect(chip()).toBeFocused()
  // This day was not moved.
  await expect(notice()).toHaveCount(0)
  await expect.poll(() => days('today', 'Прогулка')).toEqual([today])
  await expect.poll(() => days('next7', 'Прогулка')).toEqual([today, tomorrow + ' ✓'])

  // Ended with today: this one is a one-off task, and what is done stays.
  await chip().click()
  await chooseKind('Не повторять')
  await expect(note(/^Серия закончится перед .*, это выполнение станет разовым$/)).toBeVisible()
  await isMarked(yesterday)
  await isNotMarked(dayIn(7))
  await inSchedule('Готово').click()
  await chipReads('Сегодня · 09:00')
  await expect(details().getByRole('textbox', { name: 'Новая подзадача' })).toBeVisible()
  const ended = { today: [today], all: [today], completed: [tomorrow + ' ✓'] }
  const isEnded = async () => {
    for (const [list, expected] of Object.entries(ended))
      await expect.poll(() => days(list, 'Прогулка')).toEqual(expected)
  }
  await isEnded()
  await restart()
  await chipReads('Сегодня · 09:00')
  await isEnded()
  // It may go without a date, and repeat again.
  await chip().click()
  await inSchedule('Убрать дату').click()
  await inSchedule('Готово').click()
  await chipReads('Без даты')
  await chip().click()
  await inSchedule('Сегодня').click()
  await chooseKind('Каждый день')
  await inSchedule('Готово').click()
  await chipReads('Сегодня, Каждый день')
  await expect.poll(() => days('tomorrow', 'Прогулка')).toEqual([tomorrow + ' ✓'])

  // A move made with another repeat, undone: the rule gives this day no more, so the details go on with
  // the next one it gives.
  await chip().click()
  await inSchedule('Завтра').click()
  await chooseKind('По дням недели')
  await expect(schedule().getByRole('group', { name: 'Дни недели' })).toBeVisible()
  const pressed = schedule()
    .getByRole('group', { name: 'Дни недели' })
    .locator('[aria-pressed=true]')
  await schedule()
    .getByRole('group', { name: 'Дни недели' })
    .getByRole('button')
    .nth((sinceMonday + 3) % 7)
    .click()
  await pressed.nth((sinceMonday + 3) % 7 > (sinceMonday + 1) % 7 ? 0 : 1).click()
  await expect(pressed).toHaveCount(1)
  await inSchedule('Готово').click()
  await expect(notice()).toContainText('Перенесено')
  await notice().getByRole('button', { name: 'Отменить' }).click()
  await expect.poll(() => days('all', 'Прогулка')).toEqual([dayIn(3)])
  await expect(details().getByRole('textbox', { name: 'Название задачи' })).toHaveValue('Прогулка')
  await expect(chip()).not.toHaveAccessibleName(/Сегодня|Завтра/)
  await addElsewhere('Пробежка', today, { kind: 'daily' })
  await row('Пробежка').click()

  // Another device sets a time while «Расписание» is open: the repeat chosen here joins it. «Не
  // повторять» is a choice also for a task that did not repeat as «Расписание» was opened.
  const walk = (await stored('today', 'Пробежка'))[0].id
  await chip().click()
  await chooseKind('По дням недели')
  await elsewhere(
    'setTaskSchedule',
    walk,
    {
      day: today,
      plannedTime: 600,
      repeat: { kind: 'daily' },
    },
    {},
  )
  await expect(timeRow()).toContainText('10:00')
  await inSchedule('Готово').click()
  await chipReads('Сегодня · 10:00, По дням недели')
  const plain = await elsewhere('createTask', { title: 'Полив', day: today })
  await row('Полив').click()
  await chipReads('Сегодня')
  await chip().click()
  await expect(repeatRow()).toContainText('Не повторять')
  await elsewhere(
    'setTaskSchedule',
    plain.id,
    {
      day: today,
      plannedTime: null,
      repeat: { kind: 'daily' },
    },
    {},
  )
  await expect(repeatRow()).toContainText('Каждый день')
  await chooseKind('Не повторять')
  await inSchedule('Готово').click()
  await chipReads('Сегодня')
  await expect.poll(() => days('tomorrow', 'Полив')).toEqual([])

  // Once a week: the day of the form tells only the first week.
  await page.keyboard.press('Meta+n')
  await form().getByLabel('Название', { exact: true }).fill('Итоги недели')
  await chip(form()).click()
  await chooseKind('Раз в неделю')
  await expect(schedule().getByText(/^Одно дело на неделю пн–вс\./)).toBeVisible()
  await inSchedule('Готово').click()
  await expect(chip(form())).toHaveAccessibleName('Расписание: Эта неделя, Раз в неделю')
  await form().getByRole('button', { name: 'Создать задачу' }).click()
  await chipReads('Эта неделя, Раз в неделю')
  await expect(details().getByText('· Эта неделя · день не выбран')).toBeVisible()
  await expect(rows('Итоги недели')).toContainText('Эта неделя · день не выбран')
  await expect.poll(() => days('today', 'Итоги недели')).toEqual([thisWeek])
  await expect.poll(() => days('all', 'Итоги недели')).toEqual([thisWeek])
  await expect.poll(() => days('tomorrow', 'Итоги недели')).toEqual([])

  // It takes a day of its week alone, and tells why not another one: pressed or typed.
  await chip().click()
  await expect(inSchedule('Убрать день')).toHaveCount(0)
  await expect(inSchedule('Убрать дату')).toHaveCount(0)
  // A screen reader hears the refusal each time, and a choice of the time that changes the series.
  const heard = () => schedule().locator('.schedule-note [role=status]').allTextContents()
  expect((await heard()).join('')).toBe('')
  await expect(inSchedule('Через неделю')).toHaveAttribute('aria-disabled', 'true')
  await inSchedule('Через неделю').press('Enter')
  const first = (await heard()).join('')
  expect(first).toContain(outsideWeek)
  await inSchedule('Через неделю').press('Enter')
  await expect.poll(async () => (await heard()).join('')).not.toBe(first)
  await showDay(sunday)
  await gridDay(sunday).focus()
  await page.keyboard.press('Enter')
  // Its month may have come with it.
  await expect(gridDay(sunday)).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(gridDay(nextMonday)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(note(outsideWeek)).toBeVisible()
  // Sunday stays chosen, and its field is right.
  await showDay(sunday)
  await expect(gridDay(sunday)).toHaveAttribute('data-selected', 'true')
  await expect(schedule().getByLabel('Дата вручную')).not.toHaveAttribute('aria-invalid', 'true')
  await schedule().getByLabel('Дата вручную').fill(nextMonday.split('-').reverse().join('.'))
  await inSchedule('Готово').click()
  await expect(schedule()).toBeVisible()
  await expect(schedule().getByLabel('Дата вручную')).toHaveAccessibleDescription(outsideWeek)
  await showDay(sunday)
  await gridDay(sunday).click()
  await expect(note(outsideWeek)).toHaveCount(0)
  await inSchedule('Готово').click()
  await expect(notice()).toContainText('Перенесено')
  await expect.poll(() => days('all', 'Итоги недели')).toEqual([sunday])
  await expect(details().getByText('· Эта неделя', { exact: true })).toBeVisible()

  // «Убрать день» by the keyboard, and its undo.
  await chip().press('Enter')
  await inSchedule('Убрать день').press('Enter')
  await expect(schedule().getByLabel('Дата вручную')).toBeFocused()
  await inSchedule('Готово').press('Enter')
  await expect(notice()).toContainText('День убран')
  await chipReads('Эта неделя, Раз в неделю')
  await expect(chip()).toBeFocused()
  await notice().getByRole('button', { name: 'Отменить' }).click()
  await expect.poll(() => days('all', 'Итоги недели')).toEqual([sunday])
  await chip().click()
  await inSchedule('Убрать день').click()
  await inSchedule('Готово').click()
  await expect.poll(() => days('today', 'Итоги недели')).toEqual([thisWeek])

  // A skip that could not be written tells so, and the week stays open.
  await whileLocked(guestFile, async () => {
    await inDetails('Пропустить').click()
    await expect(main().getByRole('alert')).toHaveText(
      'Не удалось изменить пропуск. Повторите попытку.',
    )
  })
  await expect(check('Итоги недели')).not.toBeChecked()

  // Skipped in the details by the keyboard, and taken back: the focus stays on the button.
  await inDetails('Пропустить').press('Enter')
  await expect(inDetails('Вернуть')).toBeFocused()
  await expect(rows('Итоги недели')).toContainText('Пропущено')
  await expect(check('Итоги недели')).toHaveCount(0)
  await expect.poll(() => days('today', 'Итоги недели')).toEqual([thisWeek + ' →'])
  await expect.poll(() => days('all', 'Итоги недели')).toEqual([nextWeek])
  await expect.poll(() => days('completed', 'Итоги недели')).toEqual([])
  await inDetails('Вернуть').press('Enter')
  await expect(inDetails('Пропустить')).toBeFocused()
  await expect(check('Итоги недели')).not.toBeChecked()

  // The same in its row: the focus goes to what takes the place of the menu and of the button.
  await skipInRow('Итоги недели')
  const back = () => main().getByRole('button', { name: 'Вернуть: Итоги недели' })
  await expect(back()).toBeFocused()
  await restart()
  // Nor does it read as an open one in the search of the list.
  await page.keyboard.press('Meta+k')
  await page.getByRole('combobox').fill('итоги')
  await expect(page.getByRole('option', { name: /Итоги недели/ })).toContainText('Пропущено')
  // One Escape clears the words, the next one closes the search.
  await page.keyboard.press('Escape')
  await expect(page.getByRole('combobox')).toHaveValue('')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('combobox')).toHaveCount(0)
  await expect(rows('Итоги недели')).toHaveCount(1)
  await expect(rows('Итоги недели')).toContainText('Пропущено')
  await back().press('Enter')
  await expect(check('Итоги недели')).toBeFocused()
  await expect.poll(() => days('today', 'Итоги недели')).toEqual([thisWeek])

  // Skipped from the list of all days, it stays in its details while the next week takes the row.
  await link('Все задачи').click()
  await row('Итоги недели').click()
  await inDetails('Пропустить').click()
  await expect(inDetails('Вернуть')).toBeVisible()
  await expect.poll(() => days('all', 'Итоги недели')).toEqual([nextWeek])
  await inDetails('Вернуть').click()
  await expect.poll(() => days('all', 'Итоги недели')).toEqual([thisWeek])
  // Skipped by the menu of its row, it leaves the list: «Отменить» brings it back, the details stay,
  // and the focus is in the list. The same in a narrow window, where the list is alone.
  for (const width of [1440, 900]) {
    await page.setViewportSize({ width, height: 900 })
    const goBack = inDetails('Назад')
    if (await goBack.isVisible()) await goBack.click()
    // The row of the next week is there until the list comes.
    await expect(rows('Итоги недели')).toContainText('Эта неделя')
    await skipInRow('Итоги недели')
    await expect(notice()).toContainText('Неделя пропущена')
    await expect.poll(() => days('all', 'Итоги недели')).toEqual([nextWeek])
    await expect(main().getByRole('region', { name: 'Все задачи' })).toBeFocused()
    if (width === 1440) await expect(details().getByText('Пропущено')).toBeVisible()
    await notice().getByRole('button', { name: 'Отменить' }).press('Enter')
    await expect(notice()).toHaveCount(0)
    await expect.poll(() => days('all', 'Итоги недели')).toEqual([thisWeek])
    expect(await page.evaluate(() => document.activeElement === document.body)).toBe(false)
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await row('Итоги недели').click()
  // A done week is in «Выполненные», and the next one is open.
  await inDetails('Выполнить').click()
  await expect.poll(() => days('completed', 'Итоги недели')).toEqual([thisWeek + ' ✓'])
  await expect.poll(() => days('all', 'Итоги недели')).toEqual([nextWeek])
  await link('Выполненные').click()
  await expect(rows('Итоги недели')).toHaveCount(1)

  // A week the series ends with is a one-off task without a date.
  const review = await addElsewhere('Обзор почты', today, { kind: 'weekly' })
  await link('Все задачи').click()
  await row('Обзор почты').click()
  await chipReads('Эта неделя, Раз в неделю')
  await chip().click()
  await chooseKind('Не повторять')
  await inSchedule('Готово').click()
  await chipReads('Без даты')
  await expect(inDetails('Пропустить')).toHaveCount(0)
  expect((await stored('all', 'Обзор почты')).map(({ id }) => id)).toEqual([review.id])
  console.log(
    'Packaged Steady.app: the guest changed a series from a day on with the days before kept, ended it with this day as a one-off task, and had a task once a week with a day of the week alone, a skip taken back by the keyboard and the next week open',
  )
} catch (error) {
  await page?.screenshot({ path: join(tmpdir(), 'steady-series-failure.png') }).catch(() => {})
  throw error
} finally {
  await app?.close()
  services.close()
  await rm(scratch, { recursive: true, force: true })
}
