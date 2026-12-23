// «Отчёт» of the guest in the packaged app (#186): the period, the summary and the timeline, what is empty,
// the way from «Фокус» and the place it comes back to. Run by `run-smoke.mjs`.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { addResults, fitsWidth, unavailableServices } from './guest-fixtures.mjs'
import { openPackagedApp } from './packaged-app.mjs'

const scratch = await mkdtemp(join(tmpdir(), 'steady-report-'))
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
}

const main = () => page.getByRole('main')
const button = (name) => main().getByRole('button', { name, exact: true })
const rail = (name) =>
  page.getByRole('navigation', { name: 'Разделы Steady' }).getByRole('button', { name })
const tab = (name) => main().getByRole('radio', { name, exact: true })
const total = () => main().getByRole('region', { name: 'Активное время' }).locator('.report-stats')
/** The rows themselves: the subtasks are a list inside of theirs. */
const list = (name) => main().getByRole('list', { name, exact: true }).locator('> li')
const summary = () => list('Сводка по задачам')
const timeline = () => list('Хронология')
const tool = () => main().getByRole('button', { name: /^Инструмент отчёта: / })
const project = () => main().getByRole('button', { name: /^Проект отчёта: / })
const labels = () => main().getByRole('button', { name: /^Фильтр по меткам/ })
const range = () => main().locator('.report-range .meta-line')
const seconds = async () => {
  const [minutes, rest] = (await main().getByRole('timer').textContent()).split(':').map(Number)
  return minutes * 60 + rest
}

try {
  await open()
  const letter = 'Написать письмо'
  const field = main().getByRole('textbox', { name: 'Новая задача' })
  await field.fill(letter)
  await field.press('Enter')
  await rail('Отчёт').click()
  await expect(main().getByRole('heading', { name: 'Отчёт', level: 1 })).toBeVisible()
  await expect(tab('Неделя')).toBeChecked()
  await expect(main()).toContainText('Записей пока нет')
  await expect(total()).toContainText('0 мин')
  // Nothing of the guest is sent.
  await expect(button('Повторить')).toHaveCount(0)

  // A session of a task and the mark that ends it, from «Фокус» to «Хронология» of the day.
  await rail('Фокус').click()
  await tab('Секундомер').check({ force: true })
  await main()
    .getByRole('button', { name: /^Задача для фокуса: / })
    .click()
  await page.getByRole('menuitemradio', { name: letter }).click()
  await button('Начать').click()
  await expect.poll(seconds).toBeGreaterThanOrEqual(1)
  await button('Стоп').click()
  await button('Хронология').click()
  await expect(rail('Отчёт')).toHaveAttribute('aria-current', 'page')
  await expect(tab('День')).toBeChecked()
  await expect(tab('Хронология')).toBeChecked()
  await expect(timeline()).toHaveCount(1)
  await expect(timeline()).toContainText(letter)
  await expect(timeline()).toContainText(/\d\d:\d\d — \d\d:\d\d · Секундомер/)
  await rail('Задачи').click()
  await main()
    .getByRole('checkbox', { name: 'Выполнено: ' + letter, exact: true })
    .click()
  await rail('Отчёт').click()
  await expect(timeline()).toHaveText([/Секундомер/, /выполнено$/])

  // A tool without a record hides them, and the button brings them back.
  await tool().click()
  await page.getByRole('menuitemradio', { name: 'Помодоро' }).click()
  await expect(main()).toContainText('Нет записей по выбранным фильтрам')
  await button('Сбросить фильтры').click()
  await expect(project()).toBeFocused()
  await expect(tool()).toHaveText('Все инструменты')
  await expect(timeline()).toHaveCount(2)

  // The records of the weeks before, also one over midnight.
  await app.quit()
  await app.quitted
  const now = new Date()
  const monday = now.getDate() - ((now.getDay() + 6) % 7) - 7
  const at = (day, hours, minutes) =>
    new Date(now.getFullYear(), now.getMonth(), monday + day, hours, minutes).getTime()
  addResults(join(scratch, 'profile', 'guest', 'tasks.sqlite'), [
    { startedAt: at(0, 10, 0), seconds: 3000, title: 'Старая задача' },
    { startedAt: at(1, 23, 50), seconds: 1200 },
    { startedAt: at(2, 9, 0), seconds: 4500, title: 'Старая задача' },
  ])
  await open()
  // At the place of before.
  await expect(tab('День')).toBeChecked()
  await expect(timeline()).toHaveCount(2)
  await tab('День').press('ArrowRight')
  await expect(tab('Неделя')).toBeChecked()
  const thisWeek = await range().textContent()
  await expect(button('Сегодня')).toBeDisabled()
  await button('Предыдущий период').press('Enter')
  await expect(range()).not.toHaveText(thisWeek)
  await expect(timeline()).toHaveCount(3)
  await expect(timeline().nth(1)).toContainText('Без задачи')
  await expect(timeline().nth(1)).toContainText(/23:50 — .*00:10/)
  await tab('Хронология').press('ArrowLeft')
  await expect(tab('Сводка')).toBeChecked()
  await expect(total()).toContainText('2 ч 25 мин')
  await expect(summary()).toHaveText([
    'Старая задача2 ч 5 минСекундомер 2 ч 5 мин',
    'Без задачи20 минСекундомер 20 мин',
  ])

  // The past week is there after a restart too.
  const lastWeek = await range().textContent()
  await app.quit()
  await app.quitted
  await open()
  await expect(range()).toHaveText(lastWeek)
  await expect(summary()).toHaveCount(2)
  await button('Предыдущий период').click()
  await expect(main()).toContainText('За этот период записей нет')
  await button('Сегодня').press('Enter')
  await expect(range()).toHaveText(thisWeek)
  await expect(button('Сегодня')).toBeFocused()
  await expect(summary()).toHaveCount(1)
  await expect(summary()).toContainText(letter)

  // Projects, labels and subtasks (#187, #188), in the first hour of this week: it is of it on every day.
  const made = await page.evaluate(async () => {
    const { steady } = window
    const { scope } = await steady.getAccountContext()
    const [studio, home] = [
      await steady.createProject(scope, 'Студия'),
      await steady.createProject(scope, 'Дом'),
    ]
    const [study, morning] = [
      await steady.createLabel(scope, 'учёба'),
      await steady.createLabel(scope, 'утро'),
    ]
    const add = (title, project, labels) =>
      steady.createTask(scope, { title, day: null, project: project.id, labels })
    const layout = await add('Макет', studio, [study.id, morning.id])
    const draft = await steady.addChild(scope, layout.taskId, 'Черновик')
    const cleaning = await add('Уборка', home, [study.id])
    return { layout: layout.taskId, draft: draft.taskId, cleaning: cleaning.taskId }
  })
  await app.quit()
  await app.quitted
  addResults(join(scratch, 'profile', 'guest', 'tasks.sqlite'), [
    { startedAt: at(7, 0, 1), seconds: 600, task: made.layout },
    { startedAt: at(7, 0, 15), seconds: 900, task: made.draft },
    { startedAt: at(7, 0, 35), seconds: 1200, task: made.cleaning },
  ])
  await open()
  await expect(rail('Отчёт')).toHaveAttribute('aria-current', 'page')
  await expect(summary().filter({ hasText: 'Макет' })).toHaveText(
    /^Макет25 минСекундомер 25 минЧерновик15 минСекундомер 15 мин$/,
  )
  await tab('Задачи').press('ArrowRight')
  await expect(tab('Проекты')).toBeChecked()
  const ofProjects = list('Сводка по проектам')
  await expect(ofProjects.filter({ hasText: 'Студия' })).toHaveText('Студия25 минСекундомер 25 мин')
  await expect(ofProjects.filter({ hasText: /^Дом/ })).toHaveText('Дом20 минСекундомер 20 мин')
  await tab('Инструменты').check({ force: true })
  await expect(list('Сводка по инструментам')).toHaveText([/^Секундомер45 мин$/])

  // The labels count a task with both of them once; the subtask has none of its own.
  const choose = (name) => page.getByRole('menuitemcheckbox', { name, exact: true }).click()
  await labels().click()
  await choose('#учёба')
  await choose('#утро')
  await page.keyboard.press('Escape')
  await expect(total()).toContainText('30 мин')
  await tab('Все').check({ force: true })
  await expect(total()).toContainText('10 мин')
  // The whole place is there after a restart, and a task moved meanwhile takes its history along.
  await app.quit()
  await app.quitted
  await open()
  await expect(tab('Все')).toBeChecked()
  await expect(tab('Инструменты')).toBeChecked()
  await expect(total()).toContainText('10 мин')
  await labels().click()
  await choose('#учёба')
  await choose('#утро')
  await page.keyboard.press('Escape')
  await project().press('Enter')
  await page.getByRole('menuitemradio', { name: 'Студия', exact: true }).press('Enter')
  await expect(total()).toContainText('25 мин')
  await page.evaluate(async (task) => {
    const { steady } = window
    const { scope } = await steady.getAccountContext()
    const projects = await new Promise((resolve) => {
      const stop = steady.watchProjects(scope, (read) => {
        if (!read) return
        queueMicrotask(() => stop())
        resolve(read)
      })
    })
    await steady.setTaskProject(scope, task, projects.find(({ name }) => name === 'Дом').id)
  }, made.layout)
  await expect(main()).toContainText('Нет записей по выбранным фильтрам')

  // The week over the list of a project, and the way to its report and back.
  const openList = (name) =>
    page.getByRole('complementary').getByRole('button', { name, exact: true }).click()
  await openList('Студия')
  await expect(main()).toContainText('За неделю записей нет')
  await openList('Дом')
  await expect(main()).toContainText('За неделю: 45 мин')
  await button('Открыть в отчёте').click()
  await expect(project()).toHaveText('Дом')
  await expect(tab('Задачи')).toBeChecked()
  await expect(total()).toContainText('45 мин')
  await openList('Дом')
  await expect(main().getByRole('heading', { name: 'Дом', level: 1 })).toBeVisible()
  await rail('Отчёт').click()

  await page.setViewportSize({ width: 480, height: 560 })
  await expect(tab('Месяц')).toBeVisible()
  expect(await fitsWidth(main())).toBe(true)
  console.log(
    'Packaged Steady.app: the guest came from «Фокус» to the timeline of the day with a session and a mark, told the empty reports apart, went over the weeks before with the arrows and the keyboard, found the report at the same place after a restart, narrowed it by a project and labels, summed it by tasks with their subtasks, projects and tools, and opened the week of a project from its list',
  )
} catch (error) {
  await page?.screenshot({ path: join(tmpdir(), 'steady-report-failure.png') }).catch(() => {})
  throw error
} finally {
  await app?.close()
  services.close()
  await rm(scratch, { recursive: true, force: true })
}
