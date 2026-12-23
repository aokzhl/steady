// Repeating tasks (#164) with their subtasks (#163) and the move of one day (#165) of an account in
// the packaged app on the stand. Run by `task-sync-smoke.mjs`.
import { createHash, randomUUID } from 'node:crypto'
import { expect } from '@playwright/test'
import { createTask, deliveryNote, focusSql, today } from './sync-stand.mjs'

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

const idOf = (title) => focusSql(`SELECT id FROM tasks WHERE title = '${title}'`)
/** The rows of a series in Focus: «2026-12-24 2026-12-25 t» is a done day moved to the next one. */
const daysOf = (title) =>
  focusSql(`SELECT string_agg(o.source_on || ' ' || o.scheduled_on || ' ' || o.completed::int, ', '
      ORDER BY o.source_on) FROM task_occurrences o JOIN tasks t ON t.id = o.task_id
    WHERE t.title = '${title}' AND o.period = 'day'`)

/** The UUIDv5 of a task and a day of its rule, the only id Focus takes for the occurrence of the day. */
const occurrenceOf = (task, day) => pairId(task, 'day/' + day)
/** The UUIDv5 of `name` for a task: of a subtask and the occurrence of its task, too. */
function pairId(task, name) {
  const id = createHash('sha1')
    .update(Buffer.from(task.replaceAll('-', ''), 'hex'))
    .update(name)
    .digest()
    .subarray(0, 16)
  id[6] = (id[6] & 0x0f) | 0x50
  id[8] = (id[8] & 0x3f) | 0x80
  return id.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
}

/** The first change of a day of the series `title`, as another device of A sends it. */
const changeOfDay = (title, day, change) => () => {
  const task = idOf(title)
  return {
    id: randomUUID(),
    table: 'task_occurrences',
    op: 'put',
    row_id: occurrenceOf(task, day),
    data: {
      task_id: task,
      period: 'day',
      source_on: day,
      scheduled_on: day,
      completed: false,
      ...change,
    },
  }
}
const mark = { completed: true, completed_at: new Date().toISOString() }

/** Runs with `openToday` and `send` as `checkLabels`. */
export async function checkRepeats({ openToday, send }) {
  const [tomorrow, later] = [dayIn(1), dayIn(2)]

  // A task made repeating here reaches Focus with its rule and without a row for any day.
  let page = await openToday('online')
  await createTask(page, 'Разминка у окна')
  await row(page, 'Разминка у окна').click()
  await chip(page).click()
  await schedule(page)
    .getByRole('button', { name: /^Повтор / })
    .click()
  await schedule(page)
    .getByRole('button', { name: /^Правило повторения: / })
    .click()
  await page.getByRole('menuitemradio', { name: 'Каждый день', exact: true }).click()
  await inSchedule(page, 'Готово').click()
  await expect(chip(page)).toHaveAccessibleName('Расписание: Сегодня, Каждый день')
  await eventually(() =>
    focusSql(`SELECT recurrence FROM tasks WHERE title = 'Разминка у окна'`),
  ).toBe(`[{"from":"${today}","kind":"daily"}]`)
  expect(daysOf('Разминка у окна')).toBe('')

  // Another device marks tomorrow; today stays as it is.
  await send(changeOfDay('Разминка у окна', tomorrow, mark))
  await link(page, 'Завтра').click()
  await expect(check(page, 'Разминка у окна')).toBeChecked(arrives)
  await link(page, 'Сегодня').click()
  await expect(check(page, 'Разминка у окна')).not.toBeChecked()

  // Without a network this Mac marks a day too, which waits for the network through a restart. The
  // same day marked on another device meanwhile is the same occurrence, without a conflict. The series
  // starts as one: a task made repeating keeps the row it had for its first day, and another device
  // would mark that row.
  await createDaily(page, 'Проветрить комнату')
  await eventually(() => idOf('Проветрить комнату')).not.toBe('')
  page = await openToday('offline')
  await link(page, 'Следующие 7 дней').click()
  await check(page, 'Проветрить комнату').first().click()
  await expect(check(page, 'Проветрить комнату').first()).toBeChecked()
  await send(changeOfDay('Проветрить комнату', today, mark))
  page = await openToday('offline')
  await link(page, 'Сегодня').click()
  await expect(check(page, 'Проветрить комнату')).toBeChecked()
  await expect(deliveryNote(page, 'Проветрить комнату')).toHaveText('Ожидает отправки')
  page = await openToday('online')
  await link(page, 'Сегодня').click()
  await expect(deliveryNote(page, 'Проветрить комнату')).toHaveCount(0, arrives)
  await eventually(() => daysOf('Проветрить комнату')).toBe(`${today} ${today} 1`)
  // What comes after both marks shows that nothing else of the day is on its way.
  await send(changeOfDay('Проветрить комнату', tomorrow, mark))
  await link(page, 'Завтра').click()
  await expect(check(page, 'Проветрить комнату')).toBeChecked(arrives)
  await link(page, 'Сегодня').click()
  await expect(rows(page, 'Проветрить комнату')).toHaveCount(1)
  await expect(check(page, 'Проветрить комнату')).toBeChecked()

  // A day moved here without a network and marked on another device keeps both, in its new place.
  page = await openToday('offline')
  await createDaily(page, 'Полистать словарь')
  page = await openToday('online')
  await eventually(() => idOf('Полистать словарь')).not.toBe('')
  page = await openToday('offline')
  await link(page, 'Сегодня').click()
  await row(page, 'Полистать словарь').click()
  await chip(page).click()
  await inSchedule(page, 'Завтра').click()
  await inSchedule(page, 'Готово').click()
  await expect(page.getByRole('group', { name: 'Уведомление' })).toContainText('Перенесено')
  await expect(rows(page, 'Полистать словарь')).toHaveCount(0)
  await send(changeOfDay('Полистать словарь', today, mark))
  page = await openToday('online')
  await eventually(() => daysOf('Полистать словарь')).toBe(`${today} ${tomorrow} 1`)
  await link(page, 'Завтра').click()
  await expect(rows(page, 'Полистать словарь')).toHaveCount(2, arrives)
  await expect(
    rows(page, 'Полистать словарь').getByRole('checkbox', { checked: true }),
  ).toHaveCount(1, arrives)

  // One day moved to different days on two devices is a conflict: this Mac keeps its own and tells.
  page = await openToday('offline')
  await link(page, 'Завтра').click()
  const open = rows(page, 'Полистать словарь').filter({
    has: page.getByRole('checkbox', { checked: false }),
  })
  await open.getByRole('button', { name: 'Полистать словарь', exact: true }).click()
  await chip(page).click()
  await schedule(page)
    .locator(`[data-day="${dayIn(3)}"]`)
    .getByRole('button')
    .click()
  await inSchedule(page, 'Готово').click()
  await expect(chip(page)).not.toHaveAccessibleName(/Завтра/)
  await send(changeOfDay('Полистать словарь', tomorrow, { scheduled_on: later }))
  page = await openToday('online')
  await link(page, 'Следующие 7 дней').click()
  const conflicting = rows(page, 'Полистать словарь').filter({
    hasText: 'Конфликт: на сервере другое расписание',
  })
  await expect(conflicting).toHaveCount(1, arrives)
  await conflicting.getByRole('button', { name: 'Полистать словарь', exact: true }).click()
  await expect(chip(page)).not.toHaveAccessibleName(/Завтра/)
  expect(daysOf('Полистать словарь')).toBe(`${today} ${tomorrow} 1, ${tomorrow} ${later} 0`)

  // A subtask of a series (#163) marked here for tomorrow without a network and on another device
  // meanwhile is one mark, and none of today.
  page = await openToday('online')
  await link(page, 'Сегодня').click()
  await createDaily(page, 'Собрать сумку')
  const next = details(page).getByRole('textbox', { name: 'Новая подзадача' })
  await next.fill('Положить ключи')
  await next.press('Enter')
  await expect(next).toHaveValue('')
  await eventually(() => idOf('Положить ключи')).not.toBe('')
  const marks = () =>
    focusSql(`SELECT string_agg(o.completed::int::text, ' ' ORDER BY o.completed)
      FROM task_occurrences o JOIN tasks t ON t.id = o.task_id WHERE t.title = 'Положить ключи'`)
  await eventually(marks).toBe('0')
  const under = () => main(page).getByRole('group', { name: 'Подзадачи: Собрать сумку' })
  const keys = () => under().getByRole('checkbox', { name: 'Выполнено: Положить ключи' })
  await main(page).getByRole('button', { name: 'Подзадачи: Собрать сумку', exact: true }).click()
  await expect(keys()).not.toBeChecked()
  page = await openToday('offline')
  await link(page, 'Завтра').click()
  await keys().click()
  await expect(keys()).toBeChecked()
  await expect(under()).toContainText('Ожидает отправки')
  await send(changeOfDay('Собрать сумку', tomorrow, {}))
  await send(() => {
    const parent = occurrenceOf(idOf('Собрать сумку'), tomorrow)
    const task = idOf('Положить ключи')
    return {
      id: randomUUID(),
      table: 'task_occurrences',
      op: 'put',
      row_id: pairId(task, parent),
      data: { task_id: task, parent_occurrence_id: parent, ...mark },
    }
  })
  page = await openToday('online')
  await link(page, 'Завтра').click()
  await expect(under().getByText(/Ожидает|Конфликт/)).toHaveCount(0, arrives)
  await expect(keys()).toBeChecked()
  await link(page, 'Сегодня').click()
  await expect(keys()).not.toBeChecked()
  expect(marks()).toBe('0 1')
  return page
}

/** Creates a task of every day from today on by «Новая задача». */
async function createDaily(page, title) {
  await main(page).getByRole('button', { name: 'Новая задача', exact: true }).click()
  const form = page.getByRole('complementary', { name: 'Новая задача' })
  await form.getByLabel('Название', { exact: true }).fill(title)
  await form.getByRole('button', { name: /^Расписание: / }).click()
  await schedule(page)
    .getByRole('button', { name: /^Повтор / })
    .click()
  await schedule(page)
    .getByRole('button', { name: /^Правило повторения: / })
    .click()
  await page.getByRole('menuitemradio', { name: 'Каждый день', exact: true }).click()
  await inSchedule(page, 'Готово').click()
  await form.getByRole('button', { name: 'Создать задачу' }).click()
  await expect(details(page).getByRole('textbox', { name: 'Название задачи' })).toHaveValue(title)
}
