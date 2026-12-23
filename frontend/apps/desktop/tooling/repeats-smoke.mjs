// Repeating tasks of the guest in the packaged app: choosing a repeat for a new and for an existing
// task, marking one day of it (#164), and moving one with its undo (#165). Run by `run-smoke.mjs`.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { unavailableServices, whileLocked } from './guest-fixtures.mjs'
import { openPackagedApp } from './packaged-app.mjs'

const scratch = await mkdtemp(join(tmpdir(), 'steady-repeats-'))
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

/** The day `count` days from now as it is kept, with its day of the week from 1, Monday. */
function dayIn(count) {
  const now = new Date()
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() + count)
  const [m, d] = [date.getMonth() + 1, date.getDate()].map((part) => String(part).padStart(2, '0'))
  return { iso: `${date.getFullYear()}-${m}-${d}`, week: date.getDay() || 7 }
}
const weekDays = ['понедельник', 'вторник', 'среда', 'четверг', 'пятница', 'суббота', 'воскресенье']

const main = () => page.getByRole('main')
const link = (name) =>
  page
    .getByRole('complementary', { name: 'Списки и проекты' })
    .getByRole('button', { name, exact: true })
const count = (name) => link(name).locator('small')
const rows = (title) => main().locator('.task-row').filter({ hasText: title })
const row = (title) => main().getByRole('button', { name: title, exact: true })
const checks = (title) => main().getByRole('checkbox', { name: 'Выполнено: ' + title, exact: true })
const overdue = () => main().getByRole('region', { name: 'Просроченные' })
const details = () => page.getByRole('complementary', { name: 'Детали задачи' })
const form = () => page.getByRole('complementary', { name: 'Новая задача' })
const chip = (place = details()) => place.getByRole('button', { name: /^Расписание: / })
const chipReads = (label, place) => expect(chip(place)).toHaveAccessibleName('Расписание: ' + label)
const schedule = () => page.getByRole('dialog', { name: 'Расписание' })
const inSchedule = (name) => schedule().getByRole('button', { name, exact: true })
const repeatRow = () => schedule().getByRole('button', { name: /^Повтор / })
const kind = () => schedule().getByRole('button', { name: /^Правило повторения: / })
const kindItem = (name) => page.getByRole('menuitemradio', { name, exact: true })
const weekDay = (number) =>
  schedule()
    .getByRole('group', { name: 'Дни недели' })
    .getByRole('button', { name: weekDays[number - 1], exact: true })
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
const nextSubtask = (place = details()) => place.getByRole('textbox', { name: 'Новая подзадача' })
/** A line under the month; a screen reader hears it apart as it changes. */
const note = (text) => schedule().locator('p[data-state]').filter({ hasText: text })
const notice = () => page.getByRole('group', { name: 'Уведомление' })
const undo = () => notice().getByRole('button', { name: 'Отменить' })
const noSubtasks = 'Подзадачи у повторяющейся задачи появятся позже.'
const noRepeat = 'Задача с подзадачами пока не может повторяться.'

async function quickAdd(title) {
  const line = page.getByRole('textbox', { name: 'Новая задача' })
  await line.fill(title)
  await line.press('Enter')
  await expect(line).toHaveValue('')
  await expect(row(title)).toBeVisible()
}
/** Opens the options of the repeat in the open «Расписание» and takes the kind `name`. */
async function chooseKind(name) {
  if ((await repeatRow().getAttribute('aria-expanded')) === 'false') await repeatRow().click()
  await kind().click()
  await kindItem(name).click()
  await expect(kind()).toHaveAccessibleName('Правило повторения: ' + name)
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
/** Creates a task through the draft, as another device does. */
async function addElsewhere(title, day, repeat = null) {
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
/** The days of a task in a list as they are stored, «2026-12-24 ✓» for a done one. */
const days = (list, title) =>
  page.evaluate(
    async ([list, title, today]) => {
      const { scope } = await window.steady.getAccountContext()
      const items = await new Promise((resolve) => {
        const stop = window.steady.watchTaskList(scope, list, today, (items) => {
          setTimeout(() => stop())
          resolve(items)
        })
      })
      return items
        .filter((item) => item.title === title)
        .map((item) => item.scheduledOn + (item.completed ? ' ✓' : ''))
    },
    [list, title, dayIn(0).iso],
  )
const [today, tomorrow] = [dayIn(0).iso, dayIn(1).iso]

try {
  await open()
  await expect(link('Сегодня')).toHaveAttribute('aria-current', /.+/)
  await quickAdd('Зарядка')
  await row('Зарядка').press('Enter')

  // An existing task by the keyboard alone. Escape first: it leaves everything as it was.
  for (const chosen of [false, true]) {
    await chip().press('Enter')
    await expect(gridDay(today)).toBeFocused()
    await repeatRow().focus()
    await page.keyboard.press('Enter')
    await expect(repeatRow()).toHaveAttribute('aria-expanded', 'true')
    await kind().focus()
    await page.keyboard.press('Enter')
    await expect(kindItem('Не повторять')).toBeFocused()
    await page.keyboard.press('ArrowDown')
    await expect(kindItem('Каждый день')).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(kind()).toBeFocused()
    await expect(kind()).toHaveAccessibleName('Правило повторения: Каждый день')
    await expect(repeatRow()).toContainText('Каждый день')
    await isMarked(tomorrow)
    await isNotMarked(dayIn(-1).iso)
    if (chosen) await inSchedule('Готово').press('Enter')
    else await page.keyboard.press('Escape')
    await expect(schedule()).toBeHidden()
    await expect(chip()).toBeFocused()
    await chipReads(chosen ? 'Сегодня, Каждый день' : 'Сегодня')
  }
  await expect(rows('Зарядка')).toContainText('Каждый день')
  await expect(details().getByText('· Сегодня')).toBeVisible()
  await expect(details().getByText(noSubtasks)).toBeVisible()
  await expect(nextSubtask()).toHaveCount(0)
  await expect(count('Все задачи')).toHaveText('1')
  await expect(count('Завтра')).toHaveText('1')

  // A new task by days of the week: they are switched by Tab and Space, and the last one stays.
  await page.keyboard.press('Meta+n')
  await form().getByLabel('Название', { exact: true }).fill('Бассейн')
  await chip(form()).click()
  await chooseKind('По дням недели')
  const { week } = dayIn(0)
  const other = (week % 7) + 1
  await expect(weekDay(week)).toHaveAttribute('aria-pressed', 'true')
  await weekDay(week).press('Space')
  await expect(weekDay(week)).toHaveAttribute('aria-pressed', 'true')
  await weekDay(1).focus()
  for (let day = 1; day < other; day += 1) await page.keyboard.press('Tab')
  await expect(weekDay(other)).toBeFocused()
  await page.keyboard.press('Space')
  await expect(weekDay(other)).toHaveAttribute('aria-pressed', 'true')
  await weekDay(week).press('Space')
  await expect(weekDay(week)).toHaveAttribute('aria-pressed', 'false')
  await isMarked(tomorrow)
  await isNotMarked(dayIn(2).iso)
  await inSchedule('Готово').click()
  await chipReads('Сегодня, По дням недели', form())
  await expect(form().getByText(noSubtasks)).toBeVisible()
  await form().getByRole('button', { name: 'Создать задачу' }).click()
  // It begins today and is first due tomorrow.
  await expect(details().getByRole('textbox', { name: 'Название задачи' })).toHaveValue('Бассейн')
  await chipReads('Завтра, По дням недели')
  await expect.poll(() => days('next7', 'Бассейн')).toEqual([tomorrow])
  await expect.poll(() => days('today', 'Бассейн')).toEqual([])

  // The draft keeps its repeat through closing the form and a restart, and a repeat chosen before a
  // subtask came can be removed. Created by weekdays, it is there on each of them.
  await page.keyboard.press('Meta+n')
  await form().getByLabel('Название', { exact: true }).fill('Планёрка')
  await chip(form()).click()
  await chooseKind('По будням')
  await inSchedule('Готово').click()
  await expect
    .poll(async () => (await elsewhere('readDraft'))?.repeat)
    .toEqual({ kind: 'weekdays' })
  await app.quit()
  await app.quitted
  await open()
  await page.keyboard.press('Meta+n')
  await expect(form().getByLabel('Название', { exact: true })).toHaveValue('Планёрка')
  await chipReads('Сегодня, По будням', form())
  await form().getByRole('button', { name: 'Создать задачу' }).click()
  await expect(details().getByRole('textbox', { name: 'Название задачи' })).toHaveValue('Планёрка')
  const workdays = [0, 1, 2, 3, 4, 5, 6].map(dayIn).filter(({ week }) => week <= 5)
  await expect.poll(() => days('next7', 'Планёрка')).toEqual([workdays[0].iso])

  // A double click marks one day; the next one comes in its place and stays open.
  await link('Все задачи').click()
  await expect(rows('Зарядка')).toContainText('Сегодня')
  await checks('Зарядка').dblclick()
  await expect(rows('Зарядка')).toContainText('Завтра')
  await expect(checks('Зарядка')).not.toBeChecked()
  await expect.poll(() => days('completed', 'Зарядка')).toEqual([today + ' ✓'])
  await expect.poll(() => days('tomorrow', 'Зарядка')).toEqual([tomorrow])

  // What was missed is no debt; a one-off task is.
  await addElsewhere('Дневник', dayIn(-3).iso, { kind: 'daily' })
  await addElsewhere('Счёт', dayIn(-3).iso)
  await link('Сегодня').click()
  await expect(overdue().locator('.task-row')).toHaveText([/Счёт/])
  await expect(rows('Дневник')).toHaveCount(1)
  await expect(rows('Дневник')).toContainText('Сегодня')

  // The same after a restart: the marked day, the open ones and the selected one, which has no row.
  await link('Завтра').click()
  await row('Зарядка').click()
  await chipReads('Завтра, Каждый день')
  await expect.poll(async () => (await elsewhere('readViewState')).list).toBe('tomorrow')
  await app.quit()
  await app.quitted
  await open()
  await chipReads('Завтра, Каждый день')
  await expect(checks('Зарядка')).not.toBeChecked()
  await link('Сегодня').click()
  await expect(checks('Зарядка')).toBeChecked()
  await link('Выполненные').click()
  await expect(rows('Зарядка')).toHaveCount(1)
  // Each kind gives the same days as before.
  await expect.poll(() => days('all', 'Бассейн')).toEqual([tomorrow])
  await expect.poll(() => days('all', 'Планёрка')).toEqual([workdays[0].iso])
  await expect.poll(() => days('all', 'Дневник')).toEqual([today])

  // An overdue task that begins to repeat leaves no debt either; its details go on with today.
  await link('Сегодня').click()
  await row('Счёт').click()
  await chip().click()
  await chooseKind('Каждый день')
  await inSchedule('Готово').click()
  await chipReads('Сегодня, Каждый день')
  await expect(chip()).toBeFocused()
  await expect(overdue()).toHaveCount(0)
  await expect.poll(() => days('today', 'Счёт')).toEqual([today])

  // A new day moves this one alone, and it always has one.
  await row('Дневник').click()
  await chip().click()
  await expect(inSchedule('Убрать дату')).toHaveCount(0)
  await expect(repeatRow()).toContainText('Каждый день')
  await expect(note('Новый день перенесёт только это выполнение')).toBeVisible()
  await isMarked(dayIn(-1).iso)
  await showDay(today)
  await gridDay(today).press('ArrowRight')
  await page.keyboard.press('Enter')
  await expect(note('Перенесёт только это выполнение')).toBeVisible()
  await inSchedule('Готово').press('Enter')
  await expect(notice()).toContainText('Перенесено')
  await expect(page.getByRole('status').filter({ hasText: 'Перенесено' })).toHaveCount(1)
  await chipReads('Завтра, Каждый день')
  // The day it is of stays beside the project.
  await expect(details().getByText('· Сегодня')).toBeVisible()
  await expect(chip()).toBeFocused()
  await expect(rows('Дневник')).toHaveCount(0)
  await expect.poll(() => days('tomorrow', 'Дневник')).toEqual([tomorrow, tomorrow])
  // «Отменить» by the keyboard gives the focus back to the details.
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Shift+Tab')
  await expect(undo()).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(notice()).toHaveCount(0)
  await expect(chip()).toBeFocused()
  await chipReads('Сегодня, Каждый день')
  await expect(rows('Дневник')).toHaveCount(1)
  await expect.poll(() => days('tomorrow', 'Дневник')).toEqual([tomorrow])

  // Two on one day are marked apart, and a move lasts through a restart.
  await chip().click()
  await inSchedule('Завтра').click()
  await inSchedule('Готово').click()
  await link('Завтра').click()
  await expect(rows('Дневник')).toHaveCount(2)
  await checks('Дневник').first().click()
  await expect
    .poll(async () => (await days('tomorrow', 'Дневник')).sort())
    .toEqual([tomorrow, tomorrow + ' ✓'])
  await app.quit()
  await app.quitted
  await open()
  await expect(rows('Дневник')).toHaveCount(2)
  await expect.poll(() => days('today', 'Дневник')).toEqual([])

  // A move that another device has changed since is not undone over that.
  await link('Сегодня').click()
  await row('Счёт').click()
  await chip().click()
  await inSchedule('Завтра').click()
  await inSchedule('Готово').click()
  await expect(notice()).toContainText('Перенесено')
  const moved = await page.evaluate(async () => {
    const { scope } = await window.steady.getAccountContext()
    return (await window.steady.readViewState(scope)).occurrence
  })
  await elsewhere('setTaskSchedule', moved, {
    day: dayIn(2).iso,
    plannedTime: null,
    repeat: { kind: 'daily' },
  })
  await undo().click()
  await expect(notice()).toContainText('День уже изменили после переноса.')
  // Another try would be refused too.
  await expect(notice().getByRole('button')).toHaveCount(0)
  await expect(chip()).toBeFocused()
  await expect.poll(async () => (await days('next7', 'Счёт')).includes(dayIn(2).iso)).toBe(true)

  // Another device makes the task repeat with a time while «Расписание» is open: the repeat chosen here
  // changes the series, and the time nobody chose here stays.
  await quickAdd('Полив')
  await row('Полив').click()
  await expect.poll(() => days('today', 'Полив')).toEqual([today])
  const plant = await page.evaluate(async () => {
    const { scope } = await window.steady.getAccountContext()
    return (await window.steady.readViewState(scope)).occurrence
  })
  await chip().click()
  await chooseKind('По будням')
  await elsewhere('setTaskSchedule', plant, {
    day: today,
    plannedTime: 540,
    repeat: { kind: 'daily' },
  })
  await expect(rows('Полив')).toContainText('Каждый день')
  await expect(schedule().getByRole('button', { name: /^Время / })).toContainText('09:00')
  await expect(kind()).toHaveAccessibleName('Правило повторения: По будням')
  await inSchedule('Готово').click()
  await expect(chip()).toHaveAccessibleName(/ · 09:00, По будням$/)

  // Until #163 a task has either subtasks or a repeat. A title typed for a subtask stays with the
  // reason when another device makes the task repeat.
  await quickAdd('Макет')
  await row('Макет').click()
  await expect.poll(() => days('today', 'Макет')).toEqual([today])
  await nextSubtask().fill('Черновик')
  await expect(nextSubtask()).toBeFocused()
  const mockup = await page.evaluate(async () => {
    const { scope } = await window.steady.getAccountContext()
    return (await window.steady.readViewState(scope)).occurrence
  })
  await elsewhere('setTaskSchedule', mockup, {
    day: today,
    plannedTime: null,
    repeat: { kind: 'daily' },
  })
  await expect(details().getByRole('alert')).toHaveText(noSubtasks)
  await expect(nextSubtask()).toHaveValue('Черновик')
  await details().getByRole('button', { name: 'Не добавлять' }).click()
  await expect(nextSubtask()).toHaveCount(0)
  await expect(details().getByText(noSubtasks)).toBeVisible()
  await quickAdd('Релиз')
  await row('Релиз').click()
  await nextSubtask().fill('Письмо')
  await nextSubtask().press('Enter')
  await expect(details().getByRole('button', { name: 'Открыть подзадачу Письмо' })).toBeVisible()
  await chip().click()
  await repeatRow().click()
  await expect(kind()).toHaveAccessibleDescription(noRepeat)
  await kind().click()
  for (const name of ['Каждый день', 'По будням', 'По дням недели', 'Раз в неделю'])
    await expect(kindItem(name)).toBeDisabled()
  await expect(kindItem('Не повторять')).toBeEnabled()
  // One Escape closes the menu, the next one «Расписание».
  await page.keyboard.press('Escape')
  await expect(kindItem('Не повторять')).toHaveCount(0)
  await expect(schedule()).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(schedule()).toBeHidden()

  // A failed write keeps «Расписание» with the choice.
  await quickAdd('Чтение')
  await row('Чтение').click()
  await expect.poll(() => days('today', 'Чтение')).toEqual([today])
  await chip().click()
  await chooseKind('Каждый день')
  await whileLocked(guestFile, async () => {
    await inSchedule('Готово').click()
    await expect(schedule().getByRole('alert')).toContainText('Не удалось сохранить задачу')
  })
  await expect(kind()).toHaveAccessibleName('Правило повторения: Каждый день')
  await inSchedule('Готово').click()
  await chipReads('Сегодня, Каждый день')

  // Its deletion takes the whole series with one row, and the undo brings back its marks.
  await link('Сегодня').click()
  await row('Зарядка').click()
  await details().getByRole('button', { name: 'Удалить задачу' }).click()
  await expect(rows('Зарядка')).toHaveCount(0)
  await expect.poll(async () => (await days('deleted', 'Зарядка')).length).toBe(1)
  await expect.poll(() => days('completed', 'Зарядка')).toEqual([])
  await undo().click()
  await expect(checks('Зарядка')).toBeChecked()
  await expect.poll(() => days('tomorrow', 'Зарядка')).toEqual([tomorrow])
  console.log(
    'Repeats of the guest: a repeat chosen by the keyboard for an existing and for a new task, one day marked and moved with its undo, no debt of the missed ones, the same after a restart.',
  )
} catch (error) {
  await page?.screenshot({ path: join(tmpdir(), 'steady-repeats-failure.png') }).catch(() => {})
  throw error
} finally {
  await app?.close()
  services.close()
  await rm(scratch, { recursive: true, force: true })
}
