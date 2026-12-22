// The title and the priority of an account task (#151) and a task from its draft (#152) in the
// packaged app on the stand. Run by `task-sync-smoke.mjs` before its own steps.
import { randomUUID } from 'node:crypto'
import { expect } from '@playwright/test'
import { createTask, deliveryNote, focusSql } from './sync-stand.mjs'

const row = (page, title) => page.getByRole('button', { name: title, exact: true })
const details = (page) => page.getByRole('complementary', { name: 'Детали задачи' })
const form = (page) => page.getByRole('complementary', { name: 'Новая задача' })
const titleField = (page) => details(page).getByRole('textbox', { name: 'Название задачи' })

/** Opens «Новая задача»; the button waits for the tasks of another account to be shown. */
const openForm = (page) =>
  page.getByRole('main').getByRole('button', { name: 'Новая задача' }).click()

async function choosePriority(page, label) {
  await page.getByRole('button', { name: /^Приоритет: / }).click()
  await page.getByRole('menuitemradio', { name: label, exact: true }).click()
}

/** What Focus holds for a task: its title, priority and the day and time of its occurrence. */
const inFocus = (task) =>
  focusSql(`SELECT t.title || '|' || COALESCE(t.priority, '-') || '|' || o.scheduled_on || '|' ||
    COALESCE(o.planned_time::text, '-') FROM tasks t JOIN task_occurrences o ON o.task_id = t.id
    WHERE t.id = '${task}'`)

/**
 * `openToday(network)` opens the app signed in to A, online or without any service, after closing
 * the one before; `changeTask` sends a change of a task as another device of A.
 */
export async function checkTaskEditing({ openToday, changeTask, signOut, signIn, today }) {
  let page = await openToday('online')
  // The draft of the account stays in its file: the task leaves only once it is created.
  await openForm(page)
  const title = form(page).getByRole('textbox', { name: 'Название' })
  await title.fill('Из черновика')
  await choosePriority(page, 'Низкий')
  await expect.poll(() => page.evaluate(() => window.steady.readUnsentTaskChanges())).toBe(0)
  await signOut(page)
  await openForm(page)
  await expect(title).toHaveValue('')
  await title.press('Escape')
  await signIn(page)
  await openForm(page)
  await expect(title).toHaveValue('Из черновика')
  await title.press('Enter')
  await expect(titleField(page)).toHaveValue('Из черновика')
  let task = ''
  await expect
    .poll(() => (task = focusSql(`SELECT id FROM tasks WHERE title = 'Из черновика'`)), {
      timeout: 30_000,
    })
    .not.toBe('')
  expect(inFocus(task)).toBe(`Из черновика|low|${today}|-`)
  await expect(deliveryNote(page, 'Из черновика')).toHaveCount(0, { timeout: 30_000 })

  // Without a network the changes show at once with «Ожидает отправки», also after a restart.
  page = await openToday('offline')
  await row(page, 'Из черновика').click()
  await titleField(page).fill('Правка с Mac')
  await titleField(page).press('Enter')
  await expect(details(page).getByText('Ожидает отправки')).toHaveCount(1)
  await choosePriority(page, 'Самый высокий')
  await expect(row(page, 'Правка с Mac')).toHaveAccessibleDescription(
    'Сегодня Ожидает отправки Приоритет: Самый высокий',
  )
  page = await openToday('offline')
  await expect(row(page, 'Правка с Mac')).toHaveAccessibleDescription(
    'Сегодня Ожидает отправки Приоритет: Самый высокий',
  )
  expect(inFocus(task)).toBe(`Из черновика|low|${today}|-`)
  page = await openToday('online')
  await expect
    .poll(() => inFocus(task), { timeout: 30_000 })
    .toBe(`Правка с Mac|highest|${today}|-`)
  await expect(deliveryNote(page, 'Правка с Mac')).toHaveCount(0, { timeout: 30_000 })

  // Changes from another device reach the open list and details.
  await row(page, 'Правка с Mac').click()
  await changeTask(task, { title: 'Правка с телефона' })
  await expect(row(page, 'Правка с телефона')).toBeVisible({ timeout: 30_000 })
  await expect(titleField(page)).toHaveValue('Правка с телефона')
  await changeTask(task, { priority: 'lowest' })
  await expect(page.getByRole('button', { name: 'Приоритет: Самый низкий' })).toBeVisible({
    timeout: 30_000,
  })

  // Two titles of one task conflict: this Mac keeps its own with the note, the priority still goes.
  page = await openToday('offline')
  await row(page, 'Правка с телефона').click()
  await titleField(page).fill('Своё название')
  await titleField(page).press('Enter')
  await expect(row(page, 'Своё название')).toBeVisible()
  await choosePriority(page, 'Высокий')
  await expect(deliveryNote(page, 'Своё название')).toHaveText('Ожидает отправки')
  await page.waitForTimeout(500)
  await changeTask(task, { title: 'Чужое название' })
  page = await openToday('online')
  const conflict = 'Конфликт: на сервере другое название'
  await expect(deliveryNote(page, 'Своё название')).toHaveText(conflict, { timeout: 30_000 })
  await row(page, 'Своё название').click()
  await expect(details(page).getByText(conflict)).toHaveCount(1)
  await expect(titleField(page)).toHaveValue('Своё название')
  await expect.poll(() => inFocus(task), { timeout: 30_000 }).toBe(`Чужое название|high|${today}|-`)
  // The conflict leaves the mark free, and the next checkpoints keep the local title.
  await page.getByRole('checkbox', { name: 'Выполнено: Своё название' }).check()
  await expect
    .poll(() => focusSql(`SELECT completed FROM task_occurrences WHERE task_id = '${task}'`), {
      timeout: 30_000,
    })
    .toBe('t')
  await expect(deliveryNote(page, 'Своё название')).toHaveText(conflict)

  // A title that comes from another device while the user types is not overwritten: both stay.
  await createTask(page, 'Набираю долго')
  let typed = ''
  await expect
    .poll(() => (typed = focusSql(`SELECT id FROM tasks WHERE title = 'Набираю долго'`)), {
      timeout: 30_000,
    })
    .not.toBe('')
  await expect(deliveryNote(page, 'Набираю долго')).toHaveCount(0, { timeout: 30_000 })
  await row(page, 'Набираю долго').click()
  await titleField(page).fill('Набрано на Mac')
  await changeTask(typed, { title: 'Пришло с телефона' })
  await expect(row(page, 'Пришло с телефона')).toBeVisible({ timeout: 30_000 })
  await expect(titleField(page)).toHaveValue('Набрано на Mac')
  await titleField(page).press('Enter')
  await expect(deliveryNote(page, 'Набрано на Mac')).toHaveText(conflict, { timeout: 30_000 })
  expect(inFocus(typed)).toBe(`Пришло с телефона|-|${today}|-`)
  return page
}

/** An operation that changes one group of a task on the revision Focus holds now. */
export function taskPatch(task, data) {
  const [column] = Object.keys(data)
  const group = column === 'deleted_at' ? 'deleted' : column
  const revision = Number(focusSql(`SELECT ${group}_revision FROM tasks WHERE id = '${task}'`))
  return {
    id: randomUUID(),
    table: 'tasks',
    op: 'patch',
    row_id: task,
    data,
    expected: { [group]: revision },
  }
}
