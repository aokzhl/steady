// Filters of the lists of the guest in the packaged app: periods of a project and a label, labels with
// «Любая / Все», the three empty states and the return after a restart (#160). Run by `run-smoke.mjs`.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect as playwrightExpect } from '@playwright/test'
import { fitsWidth, unavailableServices } from './guest-fixtures.mjs'
import { openPackagedApp } from './packaged-app.mjs'

// CI machines are slow, and several checks may share one.
const expect = playwrightExpect.configure({ timeout: 15_000 })
const scratch = await mkdtemp(join(tmpdir(), 'steady-filters-'))
const services = await unavailableServices()
const env = {
  ...process.env,
  STEADY_SSO_ORIGIN: services.origin,
  STEADY_FOCUS_ORIGIN: services.origin,
  STEADY_SYNC_ORIGIN: services.origin,
}
let app
let page

async function open() {
  app = await openPackagedApp(scratch, env)
  page = app.window
  page.setDefaultTimeout(15_000)
  await page.setViewportSize({ width: 1280, height: 820 })
  await expect(page.getByRole('heading', { level: 1 })).not.toBeEmpty()
}
async function reopen() {
  await app.close()
  await open()
}

const main = () => page.getByRole('main')
const sidebar = () => page.getByRole('complementary', { name: 'Списки и проекты' })
const link = (name) => sidebar().getByRole('button', { name, exact: true })
const heading = () => page.getByRole('heading', { level: 1 })
const rows = () => main().locator('[data-task-id] .task-title')
const line = () => page.getByRole('textbox', { name: 'Новая задача' })
const filters = () => main().getByRole('group', { name: 'Фильтры списка' })
const count = () => filters().locator('.filter-count')
const period = (name) =>
  filters().getByRole('radiogroup', { name: 'Период' }).getByRole('radio', { name, exact: true })
const more = () => filters().getByRole('button', { name: /^Ещё периоды/ })
const later = (name) => page.getByRole('menuitemradio', { name, exact: true })
const byLabels = () => filters().getByRole('button', { name: /^Фильтр по меткам/ })
const label = (name) => page.getByRole('menuitemcheckbox', { name, exact: true })
const condition = (name) =>
  filters()
    .getByRole('radiogroup', { name: 'Условие меток' })
    .getByRole('radio', { name, exact: true })
const empty = (title) => main().getByRole('heading', { name: title, exact: true })

/** Puts the pointer where nothing answers to it. */
const away = () => page.mouse.move(640, 815)

/** Chooses or gives up labels in the filter, whose menu stays open meanwhile. */
async function choose(...names) {
  await byLabels().click()
  for (const name of names) await label(name).click()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
}

try {
  await open()
  // An empty storage reads the same whatever narrows the list.
  await expect(empty('Задач пока нет')).toBeVisible()
  await expect(byLabels()).toHaveCount(0)
  await page.evaluate(async () => {
    const { steady } = window
    const { scope } = await steady.getAccountContext()
    const day = (offset) => {
      const date = new Date()
      date.setDate(date.getDate() + offset)
      const parts = [date.getFullYear(), date.getMonth() + 1, date.getDate()]
      return parts.map((part) => String(part).padStart(2, '0')).join('-')
    }
    const studio = (await steady.createProject(scope, 'Студия')).id
    await steady.createProject(scope, 'Личное')
    const [design, urgent] = [
      (await steady.createLabel(scope, 'дизайн')).id,
      (await steady.createLabel(scope, 'важное')).id,
    ]
    await steady.createLabel(scope, 'чтение')
    const add = (title, project, offset, labels) =>
      steady.createTask(scope, {
        title,
        project,
        day: offset === null ? null : day(offset),
        labels,
      })
    await add('Собрать макет', studio, 0, [design])
    await add('Провести ревью', studio, 1, [design, urgent])
    await add('Обновить иконки', studio, 4, [design, urgent])
    await add('Разобрать идеи', studio, null, [])
    const done = await add('Отправить счёт', studio, 0, [urgent])
    await steady.setTaskCompleted(scope, done.id, true)
    await add('Купить подарок', null, 1, [urgent])
  })

  // The periods of a project; a completed task of today is found by «Сегодня».
  await link('Студия').click()
  await expect(period('Все')).toBeChecked()
  await expect(rows()).toHaveText([
    'Собрать макет',
    'Провести ревью',
    'Обновить иконки',
    'Разобрать идеи',
  ])
  await expect(count()).toHaveText('4 задачи')
  // The number stays in one element, which a screen reader follows.
  await count().evaluate((element) => element.setAttribute('data-same', ''))
  await period('Сегодня').click()
  await expect(rows()).toHaveText(['Собрать макет', 'Отправить счёт'])
  await expect(count()).toHaveText('2 задачи')
  await expect(count()).toHaveAttribute('data-same')
  await period('Завтра').click()
  await expect(heading()).toHaveText('Студия · Завтра')
  await expect(rows()).toHaveText(['Провести ревью'])
  await expect(count()).toHaveText('1 задача')

  // «Ещё» opens under the pointer and closes without it, and nothing is chosen by that.
  await away()
  await more().hover()
  await expect(later('Без даты')).toBeVisible()
  await later('Без даты').hover()
  await away()
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(heading()).toHaveText('Студия · Завтра')
  // A press keeps it open without the pointer.
  await more().click()
  await expect(later('Без даты')).toBeVisible()
  await away()
  await later('Без даты').click()
  await expect(heading()).toHaveText('Студия · Без даты')
  await expect(rows()).toHaveText(['Разобрать идеи'])
  await expect(more()).toHaveText('Без даты')
  // From the keyboard: Escape changes nothing, Enter takes a period.
  await away()
  await more().focus()
  await page.keyboard.press('Enter')
  await expect(later('Следующие 7 дней')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(later('Без даты')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(later('Выполненные')).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(more()).toBeFocused()
  await expect(heading()).toHaveText('Студия · Без даты')
  await page.keyboard.press('Space')
  await expect(later('Следующие 7 дней')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(heading()).toHaveText('Студия · Следующие 7 дней')
  await expect(rows()).toHaveCount(4)
  await more().focus()
  await page.keyboard.press('ArrowDown')
  await expect(later('Следующие 7 дней')).toBeFocused()
  await later('Выполненные').focus()
  await page.keyboard.press('Enter')
  await expect(rows()).toHaveText(['Отправить счёт'])
  // Sorted by the moment of the mark, the rows show it.
  await expect(main().locator('.task-date')).toHaveText(/^Выполнено сегодня, /)

  // While a title is being typed the pointer over «Ещё» does not take the keyboard.
  await line().fill('Недописанная')
  await more().hover()
  await page.waitForTimeout(500)
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(line()).toBeFocused()
  await line().fill('')
  await away()

  // A period stays between projects and labels; a shared list has none.
  await period('Завтра').click()
  await link('дизайн').click()
  await expect(heading()).toHaveText('#дизайн · Завтра')
  await expect(rows()).toHaveText(['Провести ревью'])
  await link('Студия').click()
  await expect(heading()).toHaveText('Студия · Завтра')
  await link('Все задачи').click()
  await expect(heading()).toHaveText('Все задачи')
  await expect(period('Все')).toHaveCount(0)
  await expect(count()).toHaveText('5 задач')
  await link('Студия').click()
  await expect(heading()).toHaveText('Студия')

  // The label of an open list is in its filter; another one widens the list, or narrows it.
  await link('дизайн').click()
  await expect(byLabels()).toHaveText('#дизайн')
  await expect(condition('Любая')).toHaveCount(0)
  await byLabels().click()
  await expect(label('#дизайн')).toBeChecked()
  await expect(label('#дизайн')).toBeDisabled()
  await label('#важное').click()
  await page.keyboard.press('Escape')
  await expect(heading()).toHaveText('#дизайн или #важное')
  await expect(condition('Любая')).toBeChecked()
  await expect(count()).toHaveText('4 задачи')
  await condition('Все').click()
  await expect(heading()).toHaveText('#дизайн и #важное')
  await expect(link('дизайн')).toHaveAttribute('aria-current', 'page')
  await expect(rows()).toHaveText(['Провести ревью', 'Обновить иконки'])

  // The same after a restart, with a period too.
  await period('Завтра').click()
  await expect(rows()).toHaveText(['Провести ревью'])
  await page.getByRole('button', { name: 'Скрыть боковую панель' }).click()
  await reopen()
  await expect(heading()).toHaveText('#дизайн и #важное · Завтра')
  await expect(condition('Все')).toBeChecked()
  await expect(period('Завтра')).toBeChecked()
  await expect(rows()).toHaveText(['Провести ревью'])
  await page.getByRole('button', { name: 'Показать боковую панель' }).click()

  // An empty period and labels without tasks read differently; «Сбросить фильтры» shows the project.
  await link('Личное').click()
  await expect(empty('Завтра: задач нет')).toBeVisible()
  await expect(main().getByRole('button', { name: 'Сбросить фильтры' })).toHaveCount(0)
  await link('Студия').click()
  await choose('#чтение')
  await expect(heading()).toHaveText('Студия · Завтра · #чтение')
  await expect(empty('Нет задач по выбранным фильтрам')).toBeVisible()
  await expect(count()).toHaveText('0 задач')
  await main().getByRole('button', { name: 'Сбросить фильтры' }).click()
  await expect(heading()).toHaveText('Студия')
  await expect(main().getByRole('region', { name: 'Задачи проекта Студия' })).toBeFocused()
  await expect(rows()).toHaveCount(4)

  // A shared list is narrowed by labels and keeps its groups.
  await link('Завтра').click()
  await choose('#важное', '#дизайн')
  await condition('Все').click()
  await expect(heading()).toHaveText('Завтра · #важное и #дизайн')
  // The filter names them in the order of the heading.
  await expect(byLabels()).toHaveText('#важное, #дизайн')
  await expect(rows()).toHaveText(['Провести ревью'])
  // The list follows the labels of its tasks at once.
  await main()
    .getByRole('button', { name: /^Провести ревью/ })
    .click()
  await page.getByRole('button', { name: 'Убрать метку важное' }).click()
  await expect(empty('Нет задач по выбранным фильтрам')).toBeVisible()

  // A label deleted meanwhile leaves the filter, and comes back to it with the undo.
  await sidebar().getByRole('button', { name: 'Меню метки важное' }).click()
  await page.getByRole('menuitem', { name: 'Удалить' }).click()
  const undo = page
    .getByRole('group', { name: 'Уведомление' })
    .getByRole('button', { name: 'Отменить' })
  // The notice stays while the focus is on it.
  await undo.focus()
  await expect(heading()).toHaveText('Завтра · #дизайн')
  await expect(rows()).toHaveText(['Провести ревью'])
  await undo.click()
  await expect(heading()).toHaveText('Завтра · #важное и #дизайн')

  // A new task the filter hides opens the list without that filter, not another list.
  await link('Студия').click()
  await period('Завтра').click()
  await line().fill('Согласовать правки')
  await line().press('Enter')
  await expect(heading()).toHaveText('Студия')
  await expect(rows()).toContainText(['Согласовать правки'])

  // «Удалённые» has no filters, and a narrow window keeps them inside.
  await link('Удалённые').click()
  await expect(filters()).toHaveCount(0)
  await link('дизайн').click()
  await choose('#важное', '#чтение')
  await page.setViewportSize({ width: 480, height: 820 })
  const back = page.getByRole('button', { name: 'Назад' })
  if (await back.isVisible()) await back.click()
  await expect(filters()).toBeVisible()
  expect(await fitsWidth(main())).toBe(true)
  console.log('Filters of the guest: periods, labels with «Любая / Все», empty states, a restart')
} finally {
  await app?.close()
  services.close()
  await rm(scratch, { recursive: true, force: true })
}
