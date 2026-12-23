// The projects of an account (#157, #158) in the packaged app on the stand. Run by
// `task-sync-smoke.mjs`.
import { randomUUID } from 'node:crypto'
import { expect } from '@playwright/test'
import { createTask, focusSql } from './sync-stand.mjs'

const sidebar = (page) => page.getByRole('complementary', { name: 'Списки и проекты' })
const link = (page, name) => sidebar(page).getByRole('button', { name, exact: true })
const heading = (page) => page.getByRole('heading', { level: 1 })
const row = (page, title) =>
  page.getByRole('main').getByRole('button', { name: title, exact: true })
const title = (page) =>
  page
    .getByRole('complementary', { name: 'Детали задачи' })
    .getByRole('textbox', { name: 'Название задачи' })
const eventually = (read) => expect.poll(read, { timeout: 30_000 })
const arrives = { timeout: 30_000 }

/** What Focus holds for a project: its name and whether it is in the archive. */
const stored = (project) =>
  focusSql(`SELECT name || ' ' || archived FROM projects WHERE id = '${project}'`)

/** An operation that changes one group of a project on the revision Focus holds now. */
function projectPatch(project, group, data) {
  const revision = focusSql(`SELECT ${group}_revision FROM projects WHERE id = '${project}'`)
  return {
    id: randomUUID(),
    table: 'projects',
    op: 'patch',
    row_id: project,
    data,
    expected: { [group]: Number(revision) },
  }
}

async function rename(page, from, to) {
  await sidebar(page)
    .getByRole('button', { name: 'Меню проекта ' + from })
    .click()
  await page.getByRole('menuitem', { name: 'Переименовать' }).click()
  const field = sidebar(page).getByRole('textbox', { name: 'Название проекта' })
  await field.fill(to)
  await field.press('Enter')
  await expect(link(page, to)).toBeVisible()
}

/**
 * `openToday(network)` opens the app signed in to A, online or without any service, after closing
 * the one before; `send` makes a change as another device of A. `accountB` is another account.
 */
export async function checkProjects({ openToday, send, accountB }) {
  focusSql(`INSERT INTO projects (id, owner_id, name)
    VALUES ('${randomUUID()}', '${accountB}', 'Проект B')`)
  let page = await openToday('online')
  // A project and a task in it reach Focus; what another device does to the project comes back.
  await sidebar(page).getByRole('button', { name: 'Новый проект' }).click()
  await page.keyboard.type('Ремонт')
  await page.keyboard.press('Enter')
  await link(page, 'Ремонт').click()
  await expect(heading(page)).toHaveText('Ремонт')
  await createTask(page, 'Выбрать плитку')
  let project = ''
  await eventually(
    () =>
      (project = focusSql(`SELECT p.id FROM projects p JOIN tasks t ON t.project_id = p.id
        AND t.owner_id = p.owner_id WHERE t.title = 'Выбрать плитку'`)),
  ).not.toBe('')
  await send(() => projectPatch(project, 'name', { name: 'Ремонт кухни' }))
  await expect(heading(page)).toHaveText('Ремонт кухни', arrives)
  await expect(link(page, 'Проект B')).toHaveCount(0)

  // Another device archives the project while the title of its task is being typed: the text stays
  // in its field, and is saved once the project is back.
  await row(page, 'Выбрать плитку').click()
  await title(page).fill('Выбрать плитку и затирку')
  await send(() => projectPatch(project, 'archived', { archived: true }))
  await expect(page.getByText('Проект · в архиве')).toBeVisible(arrives)
  await expect(page.getByRole('alert')).toHaveText(
    'Проект задачи в архиве. Восстановите его, чтобы сохранить.',
  )
  await expect(title(page)).toHaveValue('Выбрать плитку и затирку')
  await page.getByRole('main').getByRole('button', { name: 'Восстановить' }).click()
  await eventually(() => focusSql(`SELECT title FROM tasks WHERE project_id = '${project}'`)).toBe(
    'Выбрать плитку и затирку',
  )
  await eventually(() => stored(project)).toBe('Ремонт кухни false')

  // Renamed here without a network, also after a restart, and archived on another device: both stay.
  page = await openToday('offline')
  await rename(page, 'Ремонт кухни', 'Ремонт дома')
  page = await openToday('offline')
  await expect(heading(page)).toHaveText('Ремонт дома')
  await send(() => projectPatch(project, 'archived', { archived: true }))
  page = await openToday('online')
  await eventually(() => stored(project)).toBe('Ремонт дома true')
  await expect(page.getByText('Проект · в архиве')).toBeVisible(arrives)
  await expect(heading(page)).toHaveText('Ремонт дома')
  await link(page, 'Все задачи').click()
  await expect(heading(page)).toHaveText('Все задачи')
  await expect(row(page, 'Выбрать плитку и затирку')).toHaveCount(0)
  await sidebar(page).getByRole('button', { name: 'Архив проектов' }).click()
  await sidebar(page).getByRole('button', { name: 'Восстановить: Ремонт дома' }).click()
  await expect(row(page, 'Выбрать плитку и затирку')).toBeVisible()
  await eventually(() => stored(project)).toBe('Ремонт дома false')

  // Two names conflict: this Mac keeps its own and says so, Focus keeps the other one.
  page = await openToday('offline')
  await rename(page, 'Ремонт дома', 'Дом')
  await send(() => projectPatch(project, 'name', { name: 'Квартира' }))
  page = await openToday('online')
  await expect(link(page, 'Дом')).toHaveAccessibleDescription(
    /Конфликт: на сервере другое название/,
    arrives,
  )
  await eventually(() => stored(project)).toBe('Квартира false')
  await link(page, 'Сегодня').click()
  await expect(heading(page)).toHaveText('Сегодня')
  return page
}
