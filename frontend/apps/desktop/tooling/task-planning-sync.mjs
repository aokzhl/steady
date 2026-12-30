// The day and the time (#156) and the note (#154) of an account task in the packaged app on the
// stand. Run by `task-sync-smoke.mjs`.
import { randomUUID } from 'node:crypto'
import { expect } from '@playwright/test'
import { createTask, deliveryNote, focusSql, today } from './sync-stand.mjs'

const row = (page, title) =>
  page.getByRole('main').getByRole('button', { name: title, exact: true })
const details = (page) => page.getByRole('complementary', { name: 'Детали задачи' })
const note = (page) => details(page).getByRole('textbox', { name: 'Заметка', exact: true })
const chip = (page) => details(page).getByRole('button', { name: /^Расписание: / })
const schedule = (page) => page.getByRole('dialog', { name: 'Расписание' })
const openList = (page, list) =>
  page
    .getByRole('complementary', { name: 'Списки и проекты' })
    .getByRole('button', { name: list, exact: true })
    .click()
const eventually = (read) => expect.poll(read, { timeout: 30_000 })

const nextDay = (day) => {
  const [year, month, date] = day.split('-').map(Number)
  return new Date(Date.UTC(year, month - 1, date + 1)).toISOString().slice(0, 10)
}
const tomorrow = nextDay(today)

/** What Focus holds for a task: the day and the time of its occurrence, and its note. */
const planned = (task) =>
  focusSql(`SELECT COALESCE(scheduled_on::text, '-') || ' ' || COALESCE(planned_time::text, '-')
    FROM task_occurrences WHERE task_id = '${task}'`)
const noteInFocus = (task) => focusSql(`SELECT note FROM tasks WHERE id = '${task}'`)

/** An operation that plans the occurrence of a task on the revision Focus holds now. */
function schedulePatch(task, data) {
  const [occurrence, revision] = focusSql(
    `SELECT id || ' ' || schedule_revision FROM task_occurrences WHERE task_id = '${task}'`,
  ).split(' ')
  return {
    id: randomUUID(),
    table: 'task_occurrences',
    op: 'patch',
    row_id: occurrence,
    data,
    expected: { schedule: Number(revision) },
  }
}

async function choose(page, change) {
  await chip(page).click()
  await change(schedule(page))
  await schedule(page).getByRole('button', { name: 'Готово' }).click()
  await expect(schedule(page)).toBeHidden()
}

/**
 * `openToday(network)` opens the app signed in to A, online or without any service, after closing
 * the one before; `changeTask` and `send` make a change as another device of A.
 */
export async function checkTaskPlanning({ openToday, changeTask, send }) {
  let page = await openToday('online')
  await openList(page, 'Сегодня')
  const title = 'План аккаунта'
  await createTask(page, title)
  let task = ''
  await eventually(
    () => (task = focusSql(`SELECT id FROM tasks WHERE title = '${title}'`)),
  ).not.toBe('')
  await expect(deliveryNote(page, title)).toHaveCount(0, { timeout: 30_000 })
  const patchSchedule = (data) => send(schedulePatch(task, data))

  // A new day and a note reach Focus, and those of another device the open list and details.
  await choose(page, async (open) => {
    await open.getByRole('button', { name: 'Завтра', exact: true }).click()
    await open.getByRole('button', { name: /^Время/ }).click()
    await open.getByRole('button', { name: '09:00' }).click()
  })
  await expect(row(page, title)).toHaveCount(0)
  await eventually(() => planned(task)).toBe(`${tomorrow} 540`)
  await note(page).click()
  await page.keyboard.type('- Взять справку')
  await eventually(() => noteInFocus(task)).toBe('- Взять справку')
  await patchSchedule({ scheduled_on: today, planned_time: null })
  await expect(row(page, title)).toBeVisible({ timeout: 30_000 })
  await expect(chip(page)).toHaveAccessibleName('Расписание: Сегодня')
  await changeTask(task, { note: '- Взять **справку** с телефона' })
  await expect(note(page).locator('strong')).toHaveText('справку', { timeout: 30_000 })
  await expect(note(page)).toBeFocused()

  // Without a network notes saved one after another and a day wait here, also after a restart, and
  // reach Focus without a conflict.
  page = await openToday('offline')
  await row(page, title).click()
  await note(page).click()
  await page.keyboard.press('Meta+ArrowDown')
  for (const text of [' и', ' паспорт', '\nполис']) {
    await page.keyboard.type(text)
    await page.waitForTimeout(900)
  }
  await choose(page, (open) => open.getByRole('button', { name: 'Завтра', exact: true }).click())
  await expect(details(page).getByText('Ожидает отправки')).toHaveCount(1)
  // Three notes and a day; a slow machine breaks the typing, and the note is saved once more.
  expect(await page.evaluate(() => window.steady.readUnsentTaskChanges())).toBeGreaterThanOrEqual(4)
  page = await openToday('offline')
  await openList(page, 'Завтра')
  await row(page, title).click()
  await expect(note(page).locator('li')).toHaveText(['Взять справку с телефона и паспорт', 'полис'])
  expect(noteInFocus(task)).toBe('- Взять **справку** с телефона')
  page = await openToday('online')
  await eventually(() => noteInFocus(task)).toBe(
    '- Взять **справку** с телефона и паспорт\n- полис',
  )
  await eventually(() => planned(task)).toBe(`${tomorrow} -`)
  await openList(page, 'Завтра')
  await expect(deliveryNote(page, title)).toHaveCount(0, { timeout: 30_000 })

  // A day another device chose while «Расписание» was open is not overwritten: both stay.
  await row(page, title).click()
  await chip(page).click()
  await schedule(page).getByRole('textbox', { name: 'Дата вручную' }).fill('24.12.2030')
  await patchSchedule({ scheduled_on: today, planned_time: 600 })
  await expect(row(page, title)).toHaveCount(0, { timeout: 30_000 })
  await schedule(page).getByRole('button', { name: 'Готово' }).click()
  await expect(details(page).getByText('Конфликт: на сервере другое расписание')).toBeVisible({
    timeout: 30_000,
  })
  await expect(chip(page)).toHaveAccessibleName('Расписание: 24 дек. 2030')
  expect(planned(task)).toBe(`${today} 600`)

  // Nor is a note that comes while the user types: the typed one stays here with the conflict.
  await note(page).click()
  await page.keyboard.press('Meta+a')
  let arrived = false
  const typing = (async () => {
    for (const part of ['С ', 'M', 'a', 'c', ' и ', 'дальше']) {
      await page.keyboard.type(part)
      await page.waitForTimeout(300)
    }
    // On a slow machine the other note is still on its way: a pause here would save the typed one first.
    while (!arrived) {
      await page.keyboard.type('!')
      await page.keyboard.press('Backspace')
      await page.waitForTimeout(200)
    }
  })()
  // Together: a failure of the one must not leave the other to end the whole run.
  await Promise.all([
    changeTask(task, { note: 'С телефона' }).finally(() => (arrived = true)),
    typing,
  ])
  await eventually(async () =>
    (await details(page).getByText('Конфликт: на сервере другая заметка').count()) > 0
      ? 'conflict'
      : noteInFocus(task),
  ).toBe('conflict')
  await expect(note(page)).toHaveText('С Mac и дальше')
  expect(noteInFocus(task)).toBe('С телефона')
  page = await openToday('offline')
  await openList(page, 'Все задачи')
  await row(page, title).click()
  await expect(note(page)).toHaveText('С Mac и дальше')
  await expect(chip(page)).toHaveAccessibleName('Расписание: 24 дек. 2030')
  await expect(details(page).getByText(/^Конфликт: /)).toHaveCount(2)
  await openList(page, 'Сегодня')
  return page
}
