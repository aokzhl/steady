// Undoing the creation of an account task (#153) and deleting and restoring one (#155) in the
// packaged app on the stand. Run by `task-sync-smoke.mjs`.
import { expect } from '@playwright/test'
import { createTask, deliveryNote, env, focusSql } from './sync-stand.mjs'

const row = (page, title) => page.getByRole('button', { name: title, exact: true })
const details = (page) => page.getByRole('complementary', { name: 'Детали задачи' })
const undo = (page) =>
  page.getByRole('group', { name: 'Уведомление' }).getByRole('button', { name: 'Отменить' })
const openList = (page, list) =>
  page
    .getByRole('complementary', { name: 'Списки и проекты' })
    .getByRole('button', { name: list, exact: true })
    .click()

/** The id of the titled task in Focus; '' if it has none. */
const idInFocus = (title) => focusSql(`SELECT id FROM tasks WHERE title = '${title}'`)
/** The id of the titled task of Today on this Mac, which Focus may not have. */
const idOnMac = (page, title) =>
  page.evaluate(async (title) => {
    const { scope } = await window.steady.getAccountContext()
    return new Promise((resolve) => {
      const stop = window.steady.watchTaskList(scope, 'all', '2026-01-01', (tasks) => {
        stop()
        resolve(tasks.find((task) => task.title === title)?.taskId)
      })
    })
  }, title)
/** What Focus holds for a task: its title and whether it is deleted. */
const inFocus = (task) =>
  focusSql(`SELECT title || '|' || (deleted_at IS NOT NULL) FROM tasks WHERE id = '${task}'`)
const eventually = (read) => expect.poll(read, { timeout: 30_000 })

async function deleteTask(page, title) {
  await row(page, title).click()
  await details(page).getByRole('button', { name: 'Удалить задачу' }).click()
  await expect(row(page, title)).toHaveCount(0)
}

/**
 * `openToday(network)` opens the app signed in to A, online or without any service, after closing
 * the one before; `changeTask` sends a change of a task as another device of A.
 */
export async function checkTaskRemoval({ openToday, changeTask }) {
  let page = await openToday('online')
  await openList(page, 'Сегодня')
  // A task that Focus and another device already have is undone there too, and stays away.
  const added = 'Отменить после отправки'
  await createTask(page, added)
  await undo(page).focus()
  let task = ''
  await eventually(() => (task = idInFocus(added))).not.toBe('')
  await changeTask(task, { title: 'Уже переименована' })
  await undo(page).press('Enter')
  await eventually(() => inFocus(task)).toBe('')
  await page.waitForTimeout(3000)
  for (const title of [added, 'Уже переименована']) await expect(row(page, title)).toHaveCount(0)

  const kept = 'Удалить на Mac'
  await createTask(page, kept)
  await eventually(() => (task = idInFocus(kept))).not.toBe('')
  await expect(deliveryNote(page, kept)).toHaveCount(0, { timeout: 30_000 })

  // Without a network the deletion waits in «Удалённые», also after a restart. A task created and
  // undone meanwhile leaves nothing there.
  page = await openToday('offline')
  await deleteTask(page, kept)
  await createTask(page, 'Отменить без сети')
  await undo(page).click()
  await expect(row(page, 'Отменить без сети')).toHaveCount(0)
  await openList(page, 'Удалённые')
  await expect(deliveryNote(page, kept)).toHaveText('Ожидает отправки')
  page = await openToday('offline')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Удалённые')
  await expect(deliveryNote(page, kept)).toHaveText('Ожидает отправки')
  await expect(page.getByRole('main').locator('.task-title')).toHaveText([kept])
  // Another device renames it meanwhile: both changes stay.
  await changeTask(task, { title: 'Переименована с телефона' })
  page = await openToday('online')
  await eventually(() => inFocus(task)).toBe('Переименована с телефона|true')
  await expect(row(page, 'Переименована с телефона')).toBeVisible({ timeout: 30_000 })
  await expect(deliveryNote(page, 'Переименована с телефона')).toHaveCount(0, { timeout: 30_000 })
  expect(idInFocus('Отменить без сети')).toBe('')

  // A restoration on another device reaches the open list, and so does a deletion there.
  await changeTask(task, { deleted_at: null })
  await expect(row(page, 'Переименована с телефона')).toHaveCount(0, { timeout: 30_000 })
  await openList(page, 'Сегодня')
  await expect(row(page, 'Переименована с телефона')).toBeVisible()
  await changeTask(task, { deleted_at: new Date().toISOString() })
  await expect(row(page, 'Переименована с телефона')).toHaveCount(0, { timeout: 30_000 })
  await openList(page, 'Удалённые')
  await page.getByRole('button', { name: 'Восстановить: Переименована с телефона' }).click()
  await eventually(() => inFocus(task)).toBe('Переименована с телефона|false')
  await openList(page, 'Сегодня')
  await expect(deliveryNote(page, 'Переименована с телефона')).toHaveCount(0, { timeout: 30_000 })

  // Deleted here and restored there: a conflict, and the task stays where this Mac put it.
  page = await openToday('offline')
  await deleteTask(page, 'Переименована с телефона')
  await changeTask(task, { deleted_at: new Date().toISOString() })
  await changeTask(task, { deleted_at: null })
  page = await openToday('online')
  await openList(page, 'Удалённые')
  await expect(deliveryNote(page, 'Переименована с телефона')).toHaveText(
    'Конфликт: на сервере задача не удалена',
    { timeout: 30_000 },
  )
  expect(inFocus(task)).toBe('Переименована с телефона|false')
  await openList(page, 'Сегодня')
  await expect(row(page, 'Переименована с телефона')).toHaveCount(0)
  await checkDiscarding(openToday)
  return openToday('online')
}

/** A task whose creation Focus refused goes from this Mac alone, once the user confirms it. */
async function checkDiscarding(openToday) {
  let page = await openToday('offline')
  const refused = 'Сервер не принял'
  await createTask(page, refused)
  // Its id is taken by a task of another account, so Focus refuses the creation.
  const task = await idOnMac(page, refused)
  focusSql(`INSERT INTO tasks (id, owner_id, title)
    VALUES ('${task}', '${env('STEADY_TEST_ACCOUNT_ID_B')}', 'Задача B с тем же id')`)
  page = await openToday('online')
  await expect(deliveryNote(page, refused)).toHaveText('Не отправлено: сервер отклонил изменение', {
    timeout: 30_000,
  })
  await row(page, refused).click()
  const bin = details(page).getByRole('button', { name: 'Удалить задачу' })
  const question = page.getByRole('dialog', { name: 'Удалить задачу с этого устройства?' })
  await bin.click()
  await expect(question).toContainText('Сервер её не принял, восстановить будет нельзя.')
  await question.getByRole('button', { name: 'Отмена' }).click()
  await expect(question).toBeHidden()
  await expect(bin).toBeFocused()
  await expect(row(page, refused)).toBeVisible()
  await bin.press('Enter')
  await question.getByRole('button', { name: 'Удалить', exact: true }).press('Enter')
  await expect(row(page, refused)).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Задачи на сегодня' })).toBeFocused()
  // Nothing of it stays: no «Отменить», nothing to send and nothing in «Удалённые».
  await expect(page.getByRole('status')).toBeEmpty()
  expect(await page.evaluate(() => window.steady.readUnsentTaskChanges())).toBe(0)
  await openList(page, 'Удалённые')
  await expect(page.getByRole('main').getByRole('region').first()).toBeVisible()
  await expect(row(page, refused)).toHaveCount(0)
  page = await openToday('online')
  await openList(page, 'Сегодня')
  await expect(page.getByRole('main').getByRole('region').first()).toBeVisible()
  await expect(row(page, refused)).toHaveCount(0)
  expect(inFocus(task)).toBe('Задача B с тем же id|false')
  focusSql(`DELETE FROM tasks WHERE id = '${task}'`)
}
