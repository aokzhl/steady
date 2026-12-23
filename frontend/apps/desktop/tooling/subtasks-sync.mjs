// The subtasks (#161) and the search (#162) of an account in the packaged app on the stand. Run by
// `task-sync-smoke.mjs`.
import { createHash, randomUUID } from 'node:crypto'
import { expect } from '@playwright/test'
import { createTask, focusSql, today } from './sync-stand.mjs'

const main = (page) => page.getByRole('main')
const link = (page, name) =>
  page
    .getByRole('complementary', { name: 'Списки и проекты' })
    .getByRole('button', { name, exact: true })
const row = (page, title) => main(page).getByRole('button', { name: title, exact: true })
const details = (page) => page.getByRole('complementary', { name: 'Детали задачи' })
const childDetails = (page) => page.getByRole('complementary', { name: 'Детали подзадачи' })
const next = (page) => details(page).getByRole('textbox', { name: 'Новая подзадача' })
const opener = (page, title) =>
  details(page).getByRole('button', { name: 'Открыть подзадачу ' + title })
/** The titles of the subtasks in the open details. */
const subtasks = (page) =>
  details(page)
    .getByRole('region', { name: 'Подзадачи' })
    .getByRole('button', { name: /^Открыть подзадачу / })
const check = (place, title) =>
  place.getByRole('checkbox', { name: 'Выполнено: ' + title, exact: true })
const eventually = (read) => expect.poll(read, { timeout: 30_000 })
const arrives = { timeout: 30_000 }

const idOf = (title) => focusSql(`SELECT id FROM tasks WHERE title = '${title}'`)
const occurrenceOf = (title) =>
  focusSql(`SELECT o.id FROM task_occurrences o JOIN tasks t ON t.id = o.task_id
    WHERE t.title = '${title}'`)
const done = (title) =>
  focusSql(`SELECT o.completed FROM task_occurrences o JOIN tasks t ON t.id = o.task_id
    WHERE t.title = '${title}'`)

/** The UUIDv5 of a subtask and the occurrence of its task: the id of the occurrence of the subtask. */
function childOccurrence(child, parentOccurrence) {
  const digest = createHash('sha1')
    .update(Buffer.from(child.replaceAll('-', ''), 'hex'))
    .update(parentOccurrence)
    .digest()
    .subarray(0, 16)
  digest[6] = (digest[6] & 0x0f) | 0x50
  digest[8] = (digest[8] & 0x3f) | 0x80
  return digest.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5')
}

/** Changes one group of a row on the revision Focus holds now, as another device of A. */
const patch = (table, id, group, data) => () => ({
  id: randomUUID(),
  table,
  op: 'patch',
  row_id: id,
  data,
  expected: {
    [group]: Number(focusSql(`SELECT ${group}_revision FROM ${table} WHERE id = '${id}'`)),
  },
})

/** Runs with `openToday` and `send` as `checkLabels`. */
export async function checkSubtasks({ openToday, send, accountB }) {
  /** Adds a subtask to the task `parent` as another device of A. */
  async function addElsewhere(parent, title) {
    const child = randomUUID()
    const occurrence = occurrenceOf(parent)
    await send({
      id: randomUUID(),
      table: 'tasks',
      op: 'put',
      row_id: child,
      data: { title, parent_id: idOf(parent) },
    })
    await send({
      id: randomUUID(),
      table: 'task_occurrences',
      op: 'put',
      row_id: childOccurrence(child, occurrence),
      data: { task_id: child, parent_occurrence_id: occurrence },
    })
  }

  let page = await openToday('online')
  await createTask(page, 'Собрать релиз')
  await row(page, 'Собрать релиз').click()
  await next(page).fill('Описать изменения')
  await next(page).press('Enter')
  await expect(subtasks(page)).toHaveText(['Описать изменения'])
  // It reaches Focus with its parent, and one of another device arrives.
  await eventually(() => occurrenceOf('Описать изменения')).not.toBe('')
  expect(
    focusSql(`SELECT p.title FROM tasks t JOIN tasks p ON p.id = t.parent_id
      WHERE t.title = 'Описать изменения'`),
  ).toBe('Собрать релиз')
  await addElsewhere('Собрать релиз', 'Письмо команде')
  await expect(subtasks(page)).toHaveText(['Описать изменения', 'Письмо команде'], arrives)

  // The parent marked here without a network and a subtask on another device are both kept.
  page = await openToday('offline')
  await link(page, 'Сегодня').click()
  await row(page, 'Собрать релиз').click()
  await check(main(page), 'Собрать релиз').click()
  await expect(check(main(page), 'Собрать релиз')).toBeChecked()
  // What is typed for a subtask here waits as well.
  await opener(page, 'Описать изменения').click()
  await childDetails(page).getByRole('textbox', { name: 'Заметка', exact: true }).click()
  await page.keyboard.type('Для всех клиентов')
  await expect(childDetails(page).getByText('Сохранено')).toBeVisible()
  await send(
    patch('task_occurrences', occurrenceOf('Письмо команде'), 'completed', { completed: true }),
  )
  page = await openToday('online')
  await eventually(() => done('Собрать релиз')).toBe('t')
  await eventually(() => done('Письмо команде')).toBe('t')
  await eventually(() => focusSql(`SELECT note FROM tasks WHERE title = 'Описать изменения'`)).toBe(
    'Для всех клиентов',
  )
  const under = main(page).getByRole('group', { name: 'Подзадачи: Собрать релиз' })
  await expect(check(under, 'Письмо команде')).toBeChecked(arrives)
  // An open subtask keeps the done parent in its list.
  await expect(check(main(page), 'Собрать релиз')).toBeChecked()
  await expect(check(under, 'Описать изменения')).not.toBeChecked()

  // Deleted here without a network, while another device deletes one subtask by itself and adds
  // another: the restoration brings back the ones that went with the parent.
  page = await openToday('offline')
  await link(page, 'Сегодня').click()
  await row(page, 'Собрать релиз').click()
  await details(page).getByRole('button', { name: 'Удалить задачу' }).click()
  await expect(row(page, 'Собрать релиз')).toHaveCount(0)
  await send(
    patch('tasks', idOf('Письмо команде'), 'deleted', { deleted_at: new Date().toISOString() }),
  )
  await addElsewhere('Собрать релиз', 'Отметить тег')
  page = await openToday('online')
  await link(page, 'Удалённые').click()
  await expect(row(page, 'Собрать релиз › Письмо команде')).toBeVisible(arrives)
  // The new one went with the parent, and Focus has the deletion the restoration is to undo.
  await row(page, 'Собрать релиз').click()
  await expect(subtasks(page)).toHaveText(['Описать изменения', 'Отметить тег'], arrives)
  await expect(row(page, 'Собрать релиз › Отметить тег')).toHaveCount(0)
  await eventually(() =>
    focusSql(`SELECT deleted_at IS NOT NULL FROM tasks WHERE title = 'Собрать релиз'`),
  ).toBe('t')
  await main(page).getByRole('button', { name: 'Восстановить: Собрать релиз', exact: true }).click()
  await expect(row(page, 'Собрать релиз')).toHaveCount(0)
  await expect(row(page, 'Собрать релиз › Письмо команде')).toBeVisible()
  await eventually(() =>
    focusSql(`SELECT deleted_at IS NULL FROM tasks WHERE title = 'Собрать релиз'`),
  ).toBe('t')
  await link(page, 'Сегодня').click()
  await row(page, 'Собрать релиз').click()
  await expect(subtasks(page)).toHaveText(['Описать изменения', 'Отметить тег'])

  // The search finds what another device wrote, and nothing of another account.
  const [strange, occurrence] = [randomUUID(), randomUUID()]
  focusSql(`INSERT INTO tasks (id, owner_id, title) VALUES ('${strange}', '${accountB}', 'Тег B');
    INSERT INTO task_occurrences (id, task_id, owner_id, scheduled_on)
    VALUES ('${occurrence}', '${strange}', '${accountB}', '${today}')`)
  await page.getByRole('button', { name: 'Поиск', exact: true }).click()
  const search = page.getByRole('dialog', { name: 'Поиск задач' })
  await search.getByRole('combobox', { name: 'Найти задачу' }).fill('тег')
  await search.getByRole('option', { name: 'Искать во всех задачах' }).click()
  const results = search.getByRole('option')
  await expect(results).toHaveText(['Собрать релизОтметить тег'])
  // A change of another device shows while the search is open.
  await send(patch('tasks', idOf('Отметить тег'), 'title', { title: 'Поставить тег' }))
  await expect(results).toHaveText(['Собрать релизПоставить тег'], arrives)
  await page.keyboard.press('Enter')
  await expect(childDetails(page).getByRole('heading', { name: 'Поставить тег' })).toBeVisible()
  await link(page, 'Сегодня').click()
  return page
}
