// The time of the stopwatch (#171) of an account in the packaged app on the stand: with a network and
// without, of a task and of a day of a series. Run by `task-sync-smoke.mjs`.
import { randomUUID } from 'node:crypto'
import { expect } from '@playwright/test'
import { deliveryNote, focusSql, today } from './sync-stand.mjs'

const main = (page) => page.getByRole('main')
const row = (page, title) => main(page).getByRole('button', { name: title, exact: true })
const check = (page, title) =>
  main(page).getByRole('checkbox', { name: 'Выполнено: ' + title, exact: true })
const shelf = (page) => page.getByRole('region', { name: 'Активная сессия фокуса' })
const inShelf = (page, name) => shelf(page).getByRole('button', { name, exact: true })
const history = (page) =>
  page
    .getByRole('complementary', { name: 'Детали задачи' })
    .getByRole('region', { name: 'История фокуса' })
    .getByRole('listitem')
const openReport = (page) =>
  page
    .getByRole('navigation', { name: 'Разделы Steady' })
    .getByRole('button', { name: 'Отчёт' })
    .click()
const openTasks = (page) =>
  page
    .getByRole('navigation', { name: 'Разделы Steady' })
    .getByRole('button', { name: 'Задачи' })
    .click()
const tab = (page, name) => main(page).getByRole('radio', { name, exact: true })
const entries = (page) => main(page).getByRole('list', { name: 'Хронология' }).getByRole('listitem')
const waiting = (place) => place.getByRole('status').filter({ hasText: 'отправки' })
const eventually = (read) => expect.poll(read, { timeout: 30_000 })

/** The results of a task in Focus: «stopped 2 done», with the state of the occurrence they are of. */
const resultsOf = (title) =>
  focusSql(`SELECT string_agg(r.end_reason || ' ' || r.active_seconds || ' ' ||
      CASE WHEN o.completed THEN 'done' ELSE 'open' END, ', ' ORDER BY r.ended_at)
    FROM time_tool_results r JOIN tasks t ON t.id = r.task_id
      JOIN task_occurrences o ON o.id = r.occurrence_id AND o.task_id = t.id
    WHERE t.title = '${title}' AND r.task_title = t.title AND r.owner_id = t.owner_id`)

/** The seconds the shelf shows. */
async function shown(page) {
  const [minutes, seconds] = (await shelf(page).getByRole('timer').textContent()).split(':')
  return Number(minutes) * 60 + Number(seconds)
}

/** Works on a task with the stopwatch for a second or more and pauses it; gives the time it shows. */
async function work(page, title) {
  await main(page)
    .getByRole('button', { name: 'Инструменты времени: ' + title })
    .click()
  await page.getByRole('menuitem', { name: 'Секундомер', exact: true }).click()
  await expect(shelf(page)).toContainText(title)
  await eventually(() => shown(page)).toBeGreaterThanOrEqual(1)
  await inShelf(page, 'Пауза').click()
  await expect(inShelf(page, 'Продолжить')).toBeVisible()
  return shown(page)
}

/** Runs with `openToday` and `send` as `checkLabels`. */
export async function checkStopwatch({ openToday, send }) {
  const report = 'Свести отчёт'
  const reading = 'Читать вслух'
  let page = await openToday('online')
  const line = main(page).getByRole('textbox', { name: 'Новая задача' })
  await line.fill(report)
  await line.press('Enter')
  const reported = await work(page, report)
  await inShelf(page, 'Стоп').click()
  await expect(shelf(page)).toHaveCount(0)
  await eventually(() => resultsOf(report)).toBe(`stopped ${reported} open`)
  await row(page, report).click()
  await expect(history(page)).toHaveCount(1)

  // Without a network the mark ends the session of a day of a series, which has no row yet, and both
  // wait here over a restart.
  await main(page).getByRole('button', { name: 'Новая задача', exact: true }).click()
  const form = page.getByRole('complementary', { name: 'Новая задача' })
  await form.getByLabel('Название', { exact: true }).fill(reading)
  await form.getByRole('button', { name: /^Расписание: / }).click()
  const schedule = page.getByRole('dialog', { name: 'Расписание' })
  await schedule.getByRole('button', { name: /^Повтор / }).click()
  await schedule.getByRole('button', { name: /^Правило повторения: / }).click()
  await page.getByRole('menuitemradio', { name: 'Каждый день', exact: true }).click()
  await schedule.getByRole('button', { name: 'Готово', exact: true }).click()
  await form.getByRole('button', { name: 'Создать задачу' }).click()
  await eventually(() => focusSql(`SELECT count(*) FROM tasks WHERE title = '${reading}'`)).toBe(
    '1',
  )
  page = await openToday('offline')
  const read = await work(page, reading)
  await check(page, reading).click()
  await expect(shelf(page)).toHaveCount(0)
  page = await openToday('offline')
  await expect(check(page, reading)).toBeChecked()
  await expect(deliveryNote(page, reading)).toHaveText('Ожидает отправки')
  await row(page, reading).click()
  await expect(history(page)).toHaveText([/Ожидает отправки/])
  // «Отчёт» and the dialog of the account count what waits, and «Повторить» stands in no one's way.
  await openReport(page)
  await expect(waiting(main(page))).toHaveText('1 результат ожидает отправки')
  await main(page).getByRole('button', { name: 'Повторить', exact: true }).click()
  await tab(page, 'Хронология').check({ force: true })
  await expect(entries(page)).toContainText([report, reading, reading])
  // The marks of the tasks of other scenarios stand between them.
  const timed = entries(page).filter({ hasText: reading }).filter({ hasText: 'Секундомер' })
  await expect(timed).toContainText('Ожидает отправки')
  await page.getByRole('button', { name: 'Аккаунт', exact: true }).click()
  const account = page.getByRole('dialog', { name: 'Аккаунт Steady' })
  await expect(waiting(account)).toHaveText('1 результат ожидает отправки')
  await account.getByRole('button', { name: 'Готово', exact: true }).click()
  expect(resultsOf(reading)).toBe('')
  page = await openToday('online')
  await eventually(() => resultsOf(reading)).toBe(`owner_completed ${read} done`)
  await openReport(page)
  await expect(waiting(main(page))).toHaveCount(0, { timeout: 30_000 })
  for (const title of [report, reading])
    await expect(
      entries(page).filter({ hasText: title }).filter({ hasText: 'Секундомер' }),
    ).toHaveCount(1)
  await expect(main(page)).not.toContainText('Ожидает отправки')

  // The time of another device joins the history of the open task.
  await openTasks(page)
  await row(page, report).click()
  await expect(history(page)).toHaveCount(1)
  const [task, occurrence] = focusSql(
    `SELECT t.id || ' ' || o.id FROM tasks t JOIN task_occurrences o ON o.task_id = t.id
     WHERE t.title = '${report}'`,
  ).split(' ')
  const at = (time) => `${today}T${time}.000Z`
  await send(() => ({
    id: randomUUID(),
    table: 'time_tool_results',
    op: 'put',
    row_id: randomUUID(),
    data: {
      session_id: randomUUID(),
      tool: 'pomodoro',
      task_id: task,
      occurrence_id: occurrence,
      task_title: report,
      started_at: at('00:00:00'),
      ended_at: at('00:25:00'),
      time_zone: 'UTC',
      active_seconds: 1500,
      full_pomodoros: 1,
      end_reason: 'finished',
      plan: '{}',
      segments: JSON.stringify([
        { kind: 'work', started_at: at('00:00:00'), ended_at: at('00:25:00') },
      ]),
    },
  }))
  await expect(history(page)).toHaveCount(2, { timeout: 30_000 })
  await expect(history(page).filter({ hasText: 'Помодоро' })).toContainText('25 мин')
}
