// Changing and ending a series from one of its days on (#166) and a task once a week (#167) of an
// account in the packaged app on the stand. Run by `task-sync-smoke.mjs`.
import { createHash, randomUUID } from 'node:crypto'
import { expect } from '@playwright/test'
import { deliveryNote, focusSql, today } from './sync-stand.mjs'

const main = (page) => page.getByRole('main')
const link = (page, name) =>
  page
    .getByRole('complementary', { name: 'Списки и проекты' })
    .getByRole('button', { name, exact: true })
const row = (page, title) => main(page).getByRole('button', { name: title, exact: true })
const rows = (page, title) => main(page).locator('.task-row').filter({ hasText: title })
const check = (page, title) =>
  main(page).getByRole('checkbox', { name: 'Выполнено: ' + title, exact: true })
const details = (page) => page.getByRole('complementary', { name: 'Детали задачи' })
const inDetails = (page, name) => details(page).getByRole('button', { name, exact: true })
const chip = (page) => details(page).getByRole('button', { name: /^Расписание: / })
const schedule = (page) => page.getByRole('dialog', { name: 'Расписание' })
const inSchedule = (page, name) => schedule(page).getByRole('button', { name, exact: true })
const eventually = (read) => expect.poll(read, { timeout: 30_000 })
const arrives = { timeout: 30_000 }

/** The local day `count` days after today. */
function dayIn(count) {
  const [year, month, date] = today.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, date + count)).toISOString().slice(0, 10)
}
/** The day of the week of today, 1 is Monday. */
const weekDay = new Date(today + 'T00:00:00Z').getUTCDay() || 7
const monday = dayIn(1 - weekDay)
const sunday = dayIn(7 - weekDay)

const idOf = (title) => focusSql(`SELECT id FROM tasks WHERE title = '${title}'`)
const ruleOf = (title) => focusSql(`SELECT recurrence FROM tasks WHERE title = '${title}'`)
/** The rows of a series in Focus: «week 2026-12-21 2026-12-27 open», without a day «-». */
const occurrencesOf = (title) =>
  focusSql(`SELECT string_agg(o.period || ' ' || o.source_on || ' ' ||
      COALESCE(o.scheduled_on::text, '-') || ' ' ||
      CASE WHEN o.completed THEN 'done' WHEN o.skipped THEN 'skipped' ELSE 'open' END, ', '
      ORDER BY o.source_on) FROM task_occurrences o JOIN tasks t ON t.id = o.task_id
    WHERE t.title = '${title}'`)

/** The UUIDv5 of a task and what of its rule an occurrence is of, the only id Focus takes for it. */
function occurrenceOf(task, period, on) {
  const id = createHash('sha1')
    .update(Buffer.from(task.replaceAll('-', ''), 'hex'))
    .update(`${period}/${on}`)
    .digest()
    .subarray(0, 16)
  id[6] = (id[6] & 0x0f) | 0x50
  id[8] = (id[8] & 0x3f) | 0x80
  return id.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
}
/** The first change of an occurrence of the series `title`, as another device of A sends it. */
const changeOf = (title, period, on, change) => () => {
  const task = idOf(title)
  return {
    id: randomUUID(),
    table: 'task_occurrences',
    op: 'put',
    row_id: occurrenceOf(task, period, on),
    data: {
      task_id: task,
      period,
      source_on: on,
      ...(period === 'day' ? { scheduled_on: on } : {}),
      completed: false,
      ...change,
    },
  }
}
const mark = { completed: true, completed_at: new Date().toISOString() }

/** Takes the kind `name` in the open «Расписание». */
async function chooseKind(page, name) {
  await schedule(page)
    .getByRole('button', { name: /^Повтор / })
    .click()
  await schedule(page)
    .getByRole('button', { name: /^Правило повторения: / })
    .click()
  await page.getByRole('menuitemradio', { name, exact: true }).click()
}

/** Creates a task from today on by «Новая задача» with the repeat `kind`. */
async function create(page, title, kind) {
  await main(page).getByRole('button', { name: 'Новая задача', exact: true }).click()
  const form = page.getByRole('complementary', { name: 'Новая задача' })
  await form.getByLabel('Название', { exact: true }).fill(title)
  await form.getByRole('button', { name: /^Расписание: / }).click()
  await chooseKind(page, kind)
  await inSchedule(page, 'Готово').click()
  await form.getByRole('button', { name: 'Создать задачу' }).click()
  await expect(details(page).getByRole('textbox', { name: 'Название задачи' })).toHaveValue(title)
  await eventually(() => idOf(title)).not.toBe('')
}

/** Runs with `openToday` and `send` as `checkLabels`. */
export async function checkSeries({ openToday, send }) {
  const tomorrow = dayIn(1)
  const walk = 'Размять плечи'
  let page = await openToday('online')
  await create(page, walk, 'Каждый день')

  // Without a network this Mac changes the series from today on, while another device marks a day the
  // new rule does not give: the rule reaches Focus, and the mark stays here on its day.
  page = await openToday('offline')
  await row(page, walk).click()
  await chip(page).click()
  await chooseKind(page, 'По дням недели')
  await inSchedule(page, 'Готово').click()
  await expect(chip(page)).toHaveAccessibleName('Расписание: Сегодня, По дням недели')
  await link(page, 'Завтра').click()
  await expect(rows(page, walk)).toHaveCount(0)
  await send(changeOf(walk, 'day', tomorrow, mark))
  page = await openToday('online')
  const byDays = `[{"from":"${today}","kind":"days","days":[${weekDay}]}]`
  await eventually(() => ruleOf(walk)).toBe(byDays)
  await link(page, 'Завтра').click()
  await expect(check(page, walk)).toBeChecked(arrives)

  // Ended here without a network and changed on another device meanwhile: a conflict of the repeat, in
  // which this Mac keeps its own, and its mark still arrives.
  page = await openToday('offline')
  await link(page, 'Сегодня').click()
  await row(page, walk).click()
  await chip(page).click()
  await chooseKind(page, 'Не повторять')
  await inSchedule(page, 'Готово').click()
  await expect(chip(page)).toHaveAccessibleName('Расписание: Сегодня')
  const weekdays = `[{"from":"${today}","kind":"weekdays"}]`
  await send(() => ({
    id: randomUUID(),
    table: 'tasks',
    op: 'patch',
    row_id: idOf(walk),
    data: { recurrence: weekdays },
    expected: {
      recurrence: Number(focusSql(`SELECT recurrence_revision FROM tasks WHERE title = '${walk}'`)),
    },
  }))
  page = await openToday('online')
  await link(page, 'Сегодня').click()
  await expect(rows(page, walk)).toContainText('Конфликт: на сервере другой повтор', arrives)
  await row(page, walk).click()
  await expect(chip(page)).toHaveAccessibleName('Расписание: Сегодня')
  await check(page, walk).click()
  await eventually(() => occurrencesOf(walk)).toBe(
    `day ${today} ${today} done, day ${tomorrow} ${tomorrow} done`,
  )
  expect(ruleOf(walk)).toBe(weekdays)

  // Once a week: a day another device chose comes here and is given up here.
  const cactus = 'Полить кактус'
  await create(page, cactus, 'Раз в неделю')
  await expect(chip(page)).toHaveAccessibleName('Расписание: Эта неделя, Раз в неделю')
  expect(occurrencesOf(cactus)).toBe('')
  // With a day of its own it is in Today no more, and in the list of all days it is.
  await link(page, 'Все задачи').click()
  await row(page, cactus).click()
  await send(changeOf(cactus, 'week', monday, { scheduled_on: sunday }))
  await expect(inDetails(page, 'Расписание: Эта неделя, Раз в неделю')).toHaveCount(0, arrives)
  await chip(page).click()
  await inSchedule(page, 'Убрать день').click()
  await inSchedule(page, 'Готово').click()
  await eventually(() => occurrencesOf(cactus)).toBe(`week ${monday} - open`)
  await link(page, 'Сегодня').click()
  await expect(rows(page, cactus)).toContainText('Эта неделя · день не выбран')

  // Skipped here without a network, through a restart, and done on another device: each keeps its own.
  const plans = 'Сверить планы'
  await create(page, plans, 'Раз в неделю')
  page = await openToday('offline')
  await link(page, 'Сегодня').click()
  await row(page, plans).click()
  await inDetails(page, 'Пропустить').click()
  await expect(rows(page, plans)).toContainText('Пропущено')
  page = await openToday('offline')
  await link(page, 'Сегодня').click()
  await expect(rows(page, plans)).toContainText('Пропущено')
  await expect(deliveryNote(page, plans)).toHaveText('Ожидает отправки')
  await send(changeOf(plans, 'week', monday, mark))
  page = await openToday('online')
  await link(page, 'Сегодня').click()
  await expect(deliveryNote(page, plans)).toHaveText(
    'Конфликт: на сервере задача выполнена',
    arrives,
  )
  await expect(rows(page, plans)).toContainText('Пропущено')
  expect(occurrencesOf(plans)).toBe(`week ${monday} - done`)
  return page
}
