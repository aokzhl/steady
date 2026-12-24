// The labels of an account (#159, #160) in the packaged app on the stand. Run by
// `task-sync-smoke.mjs`.
import { randomUUID } from 'node:crypto'
import { expect } from '@playwright/test'
import { createTask, deliveryNote, focusSql } from './sync-stand.mjs'

const main = (page) => page.getByRole('main')
const sidebar = (page) => page.getByRole('complementary', { name: 'Списки и проекты' })
const details = (page) => page.getByRole('complementary', { name: 'Детали задачи' })
const link = (page, name) => sidebar(page).getByRole('button', { name, exact: true })
const heading = (page) => page.getByRole('heading', { level: 1 })
const rowOf = (page, title) => main(page).locator('[data-task-id]').filter({ hasText: title })
const tags = (page, title) => rowOf(page, title).locator('.task-label')
const eventually = (read) => expect.poll(read, { timeout: 30_000 })
const arrives = { timeout: 30_000 }

/** What Focus holds for a label: its name and whether it is deleted. */
const stored = (label) =>
  focusSql(`SELECT name || ' ' || (deleted_at IS NOT NULL) FROM labels WHERE id = '${label}'`)
const links = (label) =>
  focusSql(`SELECT count(*) FROM task_labels l JOIN tasks t ON t.id = l.task_id
    AND t.owner_id = l.owner_id WHERE l.label_id = '${label}'`)
const linkOf = (label, title) =>
  focusSql(`SELECT l.id FROM task_labels l JOIN tasks t ON t.id = l.task_id
    WHERE l.label_id = '${label}' AND t.title = '${title}'`)

/** An operation that changes one group of a label on the revision Focus holds now. */
function labelPatch(label, group, data) {
  const revision = focusSql(`SELECT ${group}_revision FROM labels WHERE id = '${label}'`)
  return {
    id: randomUUID(),
    table: 'labels',
    op: 'patch',
    row_id: label,
    data,
    expected: { [group]: Number(revision) },
  }
}

/** Gives the open task `title` a label by its name, a new one if there is none. */
async function give(page, title, name) {
  await expect(details(page).getByRole('textbox', { name: 'Название задачи' })).toHaveValue(title)
  // «Ожидает отправки» of a new task goes away as Focus takes it, and the button moves up under the press.
  const search = page.getByRole('combobox', { name: 'Найти или создать метку' })
  await expect(async () => {
    if (!(await search.isVisible()))
      await details(page).getByRole('button', { name: 'Метка', exact: true }).click()
    await expect(search).toBeVisible({ timeout: 2000 })
  }).toPass({ timeout: 30_000 })
  await search.fill(name)
  await page.keyboard.press('Enter')
  await expect(details(page).locator('.label-chip').filter({ hasText: name })).toBeVisible()
  await page.keyboard.press('Escape')
}

/**
 * `openToday(network)` opens the app signed in to A, online or without any service, after closing
 * the one before; `send` makes a change as another device of A. `accountB` is another account.
 */
export async function checkLabels({ openToday, send, accountB }) {
  focusSql(
    `INSERT INTO labels (id, owner_id, name) VALUES ('${randomUUID()}', '${accountB}', 'метка B')`,
  )
  let page = await openToday('online')
  // Two tasks with one label reach Focus; the label of B is not here.
  await createTask(page, 'Сверить смету')
  await give(page, 'Сверить смету', 'деньги')
  await createTask(page, 'Оплатить счёт')
  await give(page, 'Оплатить счёт', 'деньги')
  let label = ''
  await eventually(
    () => (label = focusSql(`SELECT id FROM labels WHERE name = 'деньги'`)),
  ).not.toBe('')
  await eventually(() => links(label)).toBe('2')
  await expect(link(page, 'метка B')).toHaveCount(0)
  await expect(deliveryNote(page, 'Оплатить счёт')).toHaveCount(0, arrives)

  // Another device takes the label from a task and renames it: the filtered list follows at once.
  await link(page, 'деньги').click()
  await expect(heading(page)).toHaveText('#деньги')
  await expect(rowOf(page, 'Сверить смету')).toBeVisible()
  const link_ = linkOf(label, 'Сверить смету')
  // A shared list narrowed by the label follows another device as the list of the label does.
  await link(page, 'Все задачи').click()
  await main(page).getByRole('button', { name: 'Фильтр по меткам' }).click()
  await page.getByRole('menuitemcheckbox', { name: '#деньги' }).click()
  await page.keyboard.press('Escape')
  await expect(heading(page)).toHaveText('Все задачи · #деньги')
  await expect(rowOf(page, 'Сверить смету')).toBeVisible()
  await send({ id: randomUUID(), table: 'task_labels', op: 'delete', row_id: link_ })
  await expect(rowOf(page, 'Сверить смету')).toHaveCount(0, arrives)
  await expect(rowOf(page, 'Оплатить счёт')).toBeVisible()
  await link(page, 'деньги').click()
  await expect(rowOf(page, 'Сверить смету')).toHaveCount(0)
  await send(() => labelPatch(label, 'name', { name: 'финансы' }))
  await expect(heading(page)).toHaveText('#финансы', arrives)
  await expect(tags(page, 'Оплатить счёт')).toHaveText(['финансы'])

  // The same label is given to the same task here without a network, also after a restart, and on
  // another device: one link.
  const task = focusSql(`SELECT id FROM tasks WHERE title = 'Сверить смету'`)
  page = await openToday('offline')
  await link(page, 'Сегодня').click()
  await rowOf(page, 'Сверить смету').locator('.task-open').click()
  await give(page, 'Сверить смету', 'финансы')
  await expect(deliveryNote(page, 'Сверить смету')).toHaveText('Ожидает отправки')
  page = await openToday('offline')
  await expect(tags(page, 'Сверить смету')).toHaveText(['финансы'])
  await expect(deliveryNote(page, 'Сверить смету')).toHaveText('Ожидает отправки')
  await send({
    id: randomUUID(),
    table: 'task_labels',
    op: 'put',
    row_id: link_,
    data: { task_id: task, label_id: label },
  })
  page = await openToday('online')
  await expect(deliveryNote(page, 'Сверить смету')).toHaveCount(0, arrives)
  await eventually(() => links(label)).toBe('2')
  await expect(tags(page, 'Сверить смету')).toHaveText(['финансы'])

  // Deleted here and brought back: the same links are in Focus again.
  await sidebar(page).getByRole('button', { name: 'Меню метки финансы' }).click()
  await page.getByRole('menuitem', { name: 'Удалить' }).click()
  const undo = page
    .getByRole('group', { name: 'Уведомление' })
    .getByRole('button', { name: 'Отменить' })
  // The notice stays while the focus is on it.
  await undo.focus()
  await expect(link(page, 'финансы')).toHaveCount(0)
  await eventually(() => stored(label)).toBe('финансы true')
  await eventually(() => links(label)).toBe('0')
  await undo.click()
  await eventually(() => stored(label)).toBe('финансы false')
  await eventually(() => links(label)).toBe('2')
  await expect(tags(page, 'Сверить смету')).toHaveText(['финансы'])

  // Given here to a task without a network while another device deletes it: Focus refuses the link,
  // and the next change still leaves.
  page = await openToday('offline')
  await link(page, 'Сегодня').click()
  await createTask(page, 'Позвонить в банк')
  await give(page, 'Позвонить в банк', 'финансы')
  await send(() => labelPatch(label, 'deleted', { deleted_at: new Date().toISOString() }))
  page = await openToday('online')
  await expect(link(page, 'финансы')).toHaveCount(0, arrives)
  await eventually(() =>
    focusSql(`SELECT count(*) FROM tasks WHERE title = 'Позвонить в банк'`),
  ).toBe('1')
  await expect(deliveryNote(page, 'Позвонить в банк')).toHaveCount(0, arrives)
  await expect(tags(page, 'Позвонить в банк')).toHaveCount(0)
  await eventually(() => linkOf(label, 'Позвонить в банк')).toBe('')
  await link(page, 'Сегодня').click()
  await expect(heading(page)).toHaveText('Сегодня')
  return page
}
