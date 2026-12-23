// The search of the guest in the packaged app (#162): ⌘K, words of titles and notes, every task by
// one command, and what a result, Escape and the note do. Run by `run-smoke.mjs`.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { fitsWidth, unavailableServices } from './guest-fixtures.mjs'
import { openPackagedApp } from './packaged-app.mjs'

const scratch = await mkdtemp(join(tmpdir(), 'steady-search-'))
const services = await unavailableServices()
const env = {
  ...process.env,
  STEADY_SSO_ORIGIN: services.origin,
  STEADY_FOCUS_ORIGIN: services.origin,
  STEADY_SYNC_ORIGIN: services.origin,
}
const app = await openPackagedApp(scratch, env)
const page = app.window
page.setDefaultTimeout(15_000)

const main = page.getByRole('main')
const heading = page.getByRole('heading', { level: 1 })
const link = (name) =>
  page
    .getByRole('complementary', { name: 'Списки и проекты' })
    .getByRole('button', { name, exact: true })
const row = (title) => main.getByRole('button', { name: title, exact: true })
const details = page.getByRole('complementary', { name: 'Детали задачи' })
const childDetails = page.getByRole('complementary', { name: 'Детали подзадачи' })
const dialog = page.getByRole('dialog', { name: 'Поиск задач' })
const field = dialog.getByRole('combobox', { name: 'Найти задачу' })
const button = page.getByRole('button', { name: 'Поиск', exact: true })
const everywhere = dialog.getByRole('option', { name: 'Искать во всех задачах' })
const results = dialog.getByRole('group').getByRole('option')
const active = dialog.locator('[data-active]')
/** Opens the search with ⌘K; `key` is the letter the layout gives. */
async function open() {
  await page.keyboard.press('Meta+k')
  await expect(field).toBeFocused()
}

const long = 'Оченьдлинноеслово'.repeat(12)

try {
  await page.setViewportSize({ width: 1280, height: 820 })
  await expect(main.getByRole('button', { name: 'Новая задача' })).toBeVisible()
  // An empty storage reads differently from no matches.
  await open()
  await expect(dialog.getByText('Задач пока нет').first()).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)

  await page.evaluate(async (long) => {
    const { steady } = window
    const { scope } = await steady.getAccountContext()
    const { id: studio } = await steady.createProject(scope, 'Студия')
    const { id: old } = await steady.createProject(scope, 'Старый')
    const add = async (title, project = null, day = null) =>
      steady.createTask(scope, { title, day, project })
    const layout = await add('Макет лендинга', studio)
    await steady.setTaskNote(scope, layout.taskId, 'Проверить ==Контраст==\nи **шрифт**')
    const draft = await steady.addChild(scope, layout.taskId, 'Черновик')
    await steady.setTaskNote(scope, draft.taskId, 'Светлая и тёмная', undefined)
    await steady.addChild(scope, layout.taskId, 'Ревью')
    await add('Собрать отзывы', studio)
    const done = await add('Отправить счёт')
    await steady.setTaskCompleted(scope, done.id, true)
    await add('Счёт за прошлый год', old)
    await steady.archiveProject(scope, old)
    await add('Йога')
    await add(long)
  }, long)

  // The open list first: a word of a formatted note, whatever its case.
  await link('Входящие').click()
  await row('Йога').click()
  await expect(details.getByRole('heading', { name: 'Йога' })).toBeVisible()
  await open()
  await field.fill('КОНТРАСТ')
  await expect(dialog.getByText('Ничего не найдено').first()).toBeVisible()
  await expect(
    dialog.getByText('Попробуйте искать во всех задачах', { exact: false }).first(),
  ).toBeVisible()
  // Escape clears the text, then closes: the list, the task and the focus are as they were.
  await page.keyboard.press('Escape')
  await expect(field).toHaveValue('')
  await expect(results.first()).toHaveText('Йога')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(heading).toHaveText('Входящие')
  await expect(details.getByRole('heading', { name: 'Йога' })).toBeVisible()
  await expect(details.getByRole('button', { name: /^Расписание: / })).toBeFocused()

  // Every task by one command, all with the keyboard: a result of another list opens «Все задачи».
  await open()
  await page.keyboard.type('контраст')
  await expect(active).toHaveText('Искать во всех задачах')
  await page.keyboard.press('Enter')
  await expect(dialog.getByText('Все задачи')).toBeVisible()
  await expect(everywhere).toHaveCount(0)
  await expect(results).toHaveText(['Макет лендинга'])
  await page.keyboard.press('Enter')
  await expect(dialog).toHaveCount(0)
  await expect(heading).toHaveText('Все задачи')
  await expect(row('Макет лендинга')).toHaveAttribute('aria-current', 'true')
  await expect(details.getByRole('button', { name: /^Расписание: / })).toBeFocused()

  // A subtask comes with its task as the path, and its row shows under the task once it is chosen.
  // Enter right after typing takes what is found for the whole word, not for its beginning.
  await expect(row('Макет лендинга › Черновик')).toHaveCount(0)
  await open()
  await page.keyboard.type('тем')
  await expect(results).toHaveText(['Макет лендингаЧерновик'])
  await field.fill('')
  await page.keyboard.type('ревью')
  await page.keyboard.press('Enter')
  await expect(childDetails.getByRole('heading', { name: 'Ревью' })).toBeVisible()
  await expect(row('Макет лендинга › Ревью')).toHaveAttribute('aria-current', 'true')

  // The arrows go over the results and the command after them, and around.
  await link('Студия').click()
  await button.click()
  await expect(field).toBeFocused()
  await expect(results).toHaveCount(4)
  await page.keyboard.press('ArrowUp')
  await expect(active).toHaveText('Искать во всех задачах')
  await page.keyboard.press('ArrowDown')
  await expect(active).toHaveText('Макет лендинга')
  await page.keyboard.press('ArrowDown')
  await expect(active).toHaveText('Макет лендингаЧерновик')
  // The search follows the tasks while it is open.
  await field.fill('отзывы')
  await expect(results).toHaveText(['Собрать отзывы'])
  await page.evaluate(async () => {
    const { steady } = window
    const { scope } = await steady.getAccountContext()
    await steady.createTask(scope, { title: 'Отзывы клиентов', day: null })
  })
  await everywhere.click()
  await expect(field).toBeFocused()
  await expect(results).toHaveText(['Собрать отзывы', 'Отзывы клиентов'])

  // One that comes above the chosen result does not take its place under Enter.
  await page.mouse.move(0, 0)
  await page.keyboard.press('Escape')
  await expect(results.filter({ hasText: 'Йога' })).toHaveCount(1)
  await page.keyboard.type('отзывы')
  await expect(results).toHaveText(['Собрать отзывы', 'Отзывы клиентов'])
  await expect(dialog.getByRole('status')).toHaveText('Найдено: 2')
  await expect(active).toHaveText('Собрать отзывы')
  await page.evaluate(async () => {
    const { steady } = window
    const { scope } = await steady.getAccountContext()
    await steady.createTask(scope, { title: 'Отзывы первыми', day: '2020-01-01' })
  })
  await expect(results.first()).toHaveText('Отзывы первыми')
  await expect(dialog.getByRole('status')).toHaveText('Найдено: 3')
  await expect(active).toHaveText('Собрать отзывы')
  await page.keyboard.press('ArrowDown')
  await expect(active).toHaveText('Отзывы клиентов')

  // Enter and Escape sooner than the answer clear the text and open nothing.
  await page.evaluate(async () => {
    const press = (key) =>
      document.activeElement.dispatchEvent(
        new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }),
      )
    const field = document.activeElement
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, 'йога')
    field.dispatchEvent(new InputEvent('input', { bubbles: true }))
    await Promise.resolve()
    press('Enter')
    await Promise.resolve()
    press('Escape')
  })
  await expect(field).toHaveValue('')
  // More than the three of before: the answer to the cleared text has come.
  await expect(results.filter({ hasText: 'Йога' })).toHaveCount(1)
  await expect(results.filter({ hasText: 'отзывы' })).toHaveCount(3)
  await expect(field).toBeFocused()

  // A filter and a period narrow the search, and Escape leaves them as they are.
  await page.keyboard.press('Escape')
  await link('Студия').click()
  await main.getByRole('radio', { name: 'Сегодня' }).click()
  await expect(heading).toHaveText('Студия · Сегодня')
  await open()
  await page.keyboard.type('отзывы')
  await expect(dialog.getByText('Ничего не найдено').first()).toBeVisible()
  // The list of results holds nothing but what can be chosen.
  await expect(dialog.getByRole('listbox')).toHaveText('Искать во всех задачах')
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(heading).toHaveText('Студия · Сегодня')

  // The row the search was opened from is gone by its end: the focus stays in the list.
  await link('Входящие').click()
  await row('Отзывы первыми').focus()
  await open()
  await page.evaluate(async () => {
    const { steady } = window
    const { scope } = await steady.getAccountContext()
    const [{ item }] = (
      await steady.searchTasks(scope, {
        query: 'отзывы первыми',
        list: 'all',
        filter: { period: 'all', labels: [], match: 'any' },
        today: '2026-12-23',
        everywhere: true,
      })
    ).results
    await steady.deleteTask(scope, item.taskId, false)
  })
  await expect(main.locator('[data-task-id]').filter({ hasText: 'Отзывы первыми' })).toHaveCount(0)
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(main.getByRole('region', { name: 'Входящие задачи' })).toBeFocused()
  await open()
  await everywhere.click()

  // A done task opens «Выполненные», one of an archived project its project.
  await field.fill('счет')
  await expect(results).toHaveText([/^Счёт за прошлый год/, 'Отправить счёт'])
  await expect(results.first()).toContainText('Архив')
  await results.last().click()
  await expect(heading).toHaveText('Выполненные')
  await expect(details.getByRole('heading', { name: 'Отправить счёт' })).toBeVisible()
  await open()
  await page.keyboard.type('прошлый')
  await expect(results).toHaveCount(0)
  await expect(active).toHaveText('Искать во всех задачах')
  await page.keyboard.press('Enter')
  await expect(results).toHaveText([/^Счёт за прошлый год/])
  await page.keyboard.press('Enter')
  await expect(heading).toContainText('Старый')
  await expect(details.getByRole('heading', { name: 'Счёт за прошлый год' })).toBeVisible()

  // A note keeps ⌘K to itself.
  await link('Все задачи').click()
  await row('Йога').click()
  await details.getByRole('textbox', { name: 'Заметка' }).click()
  await page.keyboard.press('Meta+k')
  await page.keyboard.type('Коврик')
  await expect(details.getByRole('textbox', { name: 'Заметка' })).toHaveText('Коврик')
  await expect(dialog).toHaveCount(0)

  // A long title fits, also in a narrow window, where the button keeps its name.
  await page.setViewportSize({ width: 560, height: 640 })
  await button.click()
  await page.keyboard.type('оченьдлинное')
  await expect(results).toHaveText([long])
  expect(await fitsWidth(dialog)).toBe(true)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await expect(button).toBeFocused()
  console.log(
    'Steady.app found words of titles and notes in the open list and everywhere, opened tasks and subtasks in the list that shows them, and left everything as it was after Escape.',
  )
} finally {
  await app.close()
  services.close()
  await rm(scratch, { recursive: true, force: true })
}
