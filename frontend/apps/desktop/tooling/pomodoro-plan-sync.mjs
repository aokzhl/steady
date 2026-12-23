// The pomodoro settings of a task (#176, #177) of an account in the packaged app on the stand: they go to
// Focus, the ones of another device come, and two at once are a conflict of them alone. Run by
// `task-sync-smoke.mjs`.
import { expect } from '@playwright/test'
import { focusSql } from './sync-stand.mjs'
import { taskPatch } from './task-editing-sync.mjs'

const main = (page) => page.getByRole('main')
const row = (page, title) => main(page).getByRole('button', { name: title, exact: true })
const details = (page) => page.getByRole('complementary', { name: 'Детали задачи' })
const tools = (page) => details(page).getByRole('region', { name: 'Инструменты', exact: true })
const eventually = (read) => expect.poll(read, { timeout: 30_000 })
const planOf = (title) =>
  focusSql(`SELECT coalesce(pomodoro_plan, 'none') FROM tasks WHERE title = '${title}'`)
/** The settings as every client writes them. */
const plan = (work) =>
  JSON.stringify({
    work,
    shortBreak: 5,
    longBreak: 15,
    intervals: 4,
    longBreakAfter: 4,
    autoBreak: false,
    autoNext: false,
  })

/** Chooses the minutes of work in the settings of the open task. */
async function choose(page, minutes) {
  await tools(page).getByRole('button', { name: 'Изменить…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Параметры помодоро' })
  await dialog.getByRole('spinbutton', { name: 'Работа, мин' }).fill(String(minutes))
  await dialog.getByRole('button', { name: 'Сохранить' }).click()
  await expect(dialog).toHaveCount(0)
  await expect(tools(page)).toContainText(`4 × ${minutes} мин`)
}

/** Runs with `openToday` and `send` as `checkLabels`. */
export async function checkPomodoroPlan({ openToday, send }) {
  const title = 'Собрать отчёт'
  let page = await openToday('online')
  const line = main(page).getByRole('textbox', { name: 'Новая задача' })
  await line.fill(title)
  await line.press('Enter')
  await row(page, title).click()
  const own = tools(page).getByRole('radio', { name: 'Свои' })
  // It is chosen once it is saved.
  await own.click()
  await expect(own).toBeChecked()
  await choose(page, 50)
  await eventually(() => planOf(title)).toBe(plan(50))

  // The phone chooses others, and the open details show them.
  const task = focusSql(`SELECT id FROM tasks WHERE title = '${title}'`)
  await send(() => taskPatch(task, { pomodoro_plan: plan(30) }))
  await expect(tools(page)).toContainText('4 × 30 мин', { timeout: 30_000 })

  // Without a network the Mac changes them as well: each device keeps its own, and the rest goes on.
  page = await openToday('offline')
  await row(page, title).click()
  await choose(page, 45)
  await send(() => taskPatch(task, { pomodoro_plan: plan(35) }))
  page = await openToday('online')
  await row(page, title).click()
  await expect(details(page)).toContainText('Конфликт: на сервере другие параметры помодоро', {
    timeout: 30_000,
  })
  await expect(tools(page)).toContainText('4 × 45 мин')
  expect(planOf(title)).toBe(plan(35))
  await main(page)
    .getByRole('checkbox', { name: 'Выполнено: ' + title, exact: true })
    .click()
  await eventually(() =>
    focusSql(`SELECT o.completed FROM tasks t JOIN task_occurrences o ON o.task_id = t.id
      WHERE t.id = '${task}'`),
  ).toBe('t')
}
