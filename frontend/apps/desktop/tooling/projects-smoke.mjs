// Projects of the guest in the packaged app: creating one, giving it tasks, its list and groups
// (#157), its name, colour, archive and restoration (#158). Run by `run-smoke.mjs`.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { fitsWidth, unavailableServices, whileLocked } from './guest-fixtures.mjs'
import { openPackagedApp } from './packaged-app.mjs'

const scratch = await mkdtemp(join(tmpdir(), 'steady-projects-'))
const guestFile = join(scratch, 'profile', 'guest', 'tasks.sqlite')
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
const projects = () => sidebar().getByRole('region', { name: 'Проекты' })
const link = (name) => sidebar().getByRole('button', { name, exact: true })
const count = (name) => link(name).locator('small')
const heading = () => page.getByRole('heading', { level: 1 })
const row = (title) => main().getByRole('button', { name: title, exact: true })
const rowOf = (title) => main().locator('[data-task-id]').filter({ hasText: title })
const group = (name) => main().getByRole('region', { name, exact: true })
const line = () => page.getByRole('textbox', { name: 'Новая задача' })
const details = () => page.getByRole('complementary', { name: 'Детали задачи' })
const form = () => page.getByRole('complementary', { name: 'Новая задача' })
const picker = (place) => place.getByRole('button', { name: /^Проект / })
const offered = (name) => page.getByRole('menuitemradio', { name, exact: true })
const item = (name) => page.getByRole('menuitem', { name, exact: true })
const newName = () => sidebar().getByRole('textbox', { name: 'Название нового проекта' })
const nameField = (place) => place.getByRole('textbox', { name: 'Название проекта' })
const add = () => sidebar().getByRole('button', { name: 'Новый проект' })
const menu = (name, place = sidebar()) =>
  place.getByRole('button', { name: 'Меню проекта ' + name, exact: true })
const archive = () => sidebar().getByRole('button', { name: 'Архив проектов' })
const colorOf = (locator) =>
  locator.locator('.project-dot').evaluate((dot) => getComputedStyle(dot).backgroundColor)

async function createProject(name) {
  await add().click()
  await newName().fill(name)
  await newName().press('Enter')
  await expect(link(name)).toBeVisible()
  await expect(add()).toBeFocused()
}
async function quickAdd(title) {
  await line().fill(title)
  await line().press('Enter')
  await expect(line()).toHaveValue('')
}

try {
  await open()
  // A name is needed, and one that could not be written stays in the field.
  await add().click()
  await expect(newName()).toBeFocused()
  await newName().press('Enter')
  await expect(projects().getByRole('alert')).toHaveText('Введите название проекта.')
  await newName().fill('Черновик')
  // Another app takes the focus from the window: half a name is not saved.
  await newName().evaluate((field) => {
    const { hasFocus } = document
    document.hasFocus = () => false
    field.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    document.hasFocus = hasFocus
  })
  await expect(newName()).toHaveValue('Черновик')
  await newName().press('Escape')
  await expect(add()).toBeFocused()
  await expect(link('Черновик')).toHaveCount(0)
  await add().press('Enter')
  await whileLocked(guestFile, async () => {
    await newName().fill('Студия')
    await newName().press('Enter')
    await expect(projects().getByRole('alert')).toHaveText(
      'Не удалось сохранить название. Повторите попытку.',
      { timeout: 45_000 },
    )
    await expect(newName()).toHaveValue('Студия')
  })
  await newName().press('Enter')
  await expect(link('Студия')).toBeVisible()
  await createProject('Личное')

  // The app refuses what is not a project, a name or a colour before the storage.
  const accepted = await page.evaluate(async () => {
    const { steady } = window
    const { scope } = await steady.getAccountContext()
    const id = crypto.randomUUID()
    const calls = {
      createProject: () => steady.createProject(scope, 7),
      renameProject: () => steady.renameProject(scope, 'Студия', 'Имя'),
      renameRevision: () => steady.renameProject(scope, id, 'Имя', 0.5),
      setProjectColor: () => steady.setProjectColor(scope, id, '#ff0000'),
      archiveProject: () => steady.archiveProject(scope, 'Студия'),
      restoreProject: () => steady.restoreProject(scope, null),
      setTaskProject: () => steady.setTaskProject(scope, id, 'Студия'),
      createTask: () => steady.createTask(scope, { title: 'Имя', day: null, project: 'Студия' }),
      saveViewState: () => steady.saveViewState(scope, { list: { project: 'Студия' } }),
    }
    const accepted = []
    for (const [name, call] of Object.entries(calls))
      await call().then(
        () => accepted.push(name),
        ({ message }) => /invalid/i.test(message) || accepted.push(name + ': ' + message),
      )
    return accepted
  })
  expect(accepted).toEqual([])

  // The list of a project gives its tasks the project, and does not repeat it in the rows.
  await link('Студия').click()
  await expect(heading()).toHaveText('Студия')
  await expect(link('Студия')).toHaveAttribute('aria-current', 'page')
  await expect(main().getByText('Проект', { exact: true })).toBeVisible()
  await expect(main().getByText('Студия · Без даты', { exact: true })).toBeVisible()
  await expect(
    main().getByText('Здесь пока пусто').or(main().getByText('Задач пока нет')),
  ).toBeVisible()
  await quickAdd('Собрать макет')
  await expect(count('Студия')).toHaveText('1')
  await expect(rowOf('Собрать макет')).not.toContainText('Студия')
  await expect(picker(details())).toHaveText('Студия')

  // The form takes the project of the list, and another one can be chosen before saving.
  await page.keyboard.press('Meta+n')
  await expect(picker(form())).toHaveText('Студия')
  await form().getByRole('textbox', { name: 'Название' }).fill('Записаться на осмотр')
  await picker(form()).click()
  await expect(page.getByRole('menuitemradio')).toHaveText(['Входящие', 'Студия', 'Личное'])
  await offered('Личное').click()
  await form().getByRole('button', { name: 'Создать задачу' }).click()
  await expect(heading()).toHaveText('Личное')
  await expect(row('Записаться на осмотр')).toBeVisible()
  await expect(count('Личное')).toHaveText('1')

  // «Без проекта» puts a task into «Входящие».
  await link('Завтра').click()
  await quickAdd('Разобрать почту')
  await quickAdd('Провести ревью')
  await expect(picker(details())).toHaveText('Входящие')
  await picker(details()).focus()
  await page.keyboard.press('Enter')
  await offered('Студия').focus()
  await page.keyboard.press('Enter')
  await expect(picker(details())).toHaveText('Студия')
  await expect(picker(details())).toBeFocused()
  await expect(rowOf('Провести ревью')).toContainText('Студия')
  await expect(rowOf('Разобрать почту')).not.toContainText('Входящие')
  await expect(count('Входящие')).toHaveText('1')
  await expect(count('Студия')).toHaveText('2')

  // «Все задачи» groups them, «Входящие» last.
  await link('Все задачи').click()
  await expect(main().getByRole('heading', { level: 2 })).toHaveText([
    'Студия',
    'Личное',
    'Входящие',
  ])
  await expect(group('Студия').locator('[data-task-id]')).toHaveCount(2)
  await expect(group('Входящие')).toContainText('Разобрать почту')
  await expect(rowOf('Провести ревью')).not.toContainText('Студия')

  // A task moved out of the open project leaves its list, not the details.
  await link('Личное').click()
  await row('Записаться на осмотр').click()
  await picker(details()).click()
  await offered('Входящие').click()
  await expect(row('Записаться на осмотр')).toHaveCount(0)
  await expect(details().getByRole('textbox', { name: 'Название задачи' })).toHaveValue(
    'Записаться на осмотр',
  )
  await picker(details()).click()
  await offered('Личное').click()
  await expect(row('Записаться на осмотр')).toBeVisible()

  // Everything stays after a restart, the open project too.
  await reopen()
  await expect(heading()).toHaveText('Личное')
  await expect(row('Записаться на осмотр')).toBeVisible()
  await expect(count('Студия')).toHaveText('2')

  // The narrow window has the projects in its menu.
  await page.setViewportSize({ width: 700, height: 820 })
  await page.getByRole('button', { name: 'Списки и проекты: Личное' }).click()
  await item('Студия').click()
  await expect(heading()).toHaveText('Студия')
  await page.setViewportSize({ width: 1280, height: 820 })

  // #158. A name is changed in place from the keyboard, and shows everywhere.
  await menu('Студия').focus()
  await page.keyboard.press('Enter')
  await expect(item('Переименовать')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(nameField(sidebar())).toBeFocused()
  await nameField(sidebar()).fill('Не то')
  await page.keyboard.press('Escape')
  await expect(link('Студия')).toBeFocused()
  await link('Студия').click({ button: 'right' })
  await item('Переименовать').click()
  await nameField(sidebar()).fill('Студия дизайна')
  await page.keyboard.press('Enter')
  await expect(link('Студия дизайна')).toBeFocused()
  await expect(heading()).toHaveText('Студия дизайна')
  await expect(main().getByText('Студия дизайна · Без даты', { exact: true })).toBeVisible()
  await row('Собрать макет').click()
  await expect(picker(details())).toHaveText('Студия дизайна')
  await page.setViewportSize({ width: 700, height: 820 })
  await page.getByRole('button', { name: 'Назад' }).click()
  await page.getByRole('button', { name: 'Списки и проекты: Студия дизайна' }).click()
  await expect(item('Студия дизайна')).toBeVisible()
  await page.keyboard.press('Escape')
  await page.setViewportSize({ width: 1280, height: 820 })

  // Leaving the field saves it; a name that cannot be written stays there.
  await menu('Студия дизайна', main()).click()
  await item('Переименовать').click()
  await expect(nameField(main())).toHaveValue('Студия дизайна')
  await whileLocked(guestFile, async () => {
    await nameField(main()).fill('Мастерская')
    await line().focus()
    await expect(main().getByRole('alert')).toContainText('Не удалось сохранить название', {
      timeout: 45_000,
    })
  })
  // The field waits also when its list is left.
  await link('Личное').click()
  await expect(heading()).toHaveText('Личное')
  await link('Студия дизайна').click()
  await expect(nameField(main())).toHaveValue('Мастерская')
  await nameField(main()).press('Enter')
  await expect(heading()).toHaveText('Мастерская')
  await expect(menu('Мастерская', main())).toBeFocused()

  // The colour is optional, and the menu gives the focus back.
  const neutral = 'rgba(0, 0, 0, 0)'
  expect(await colorOf(link('Мастерская'))).toBe(neutral)
  await menu('Мастерская').focus()
  await page.keyboard.press('Enter')
  await expect(item('Переименовать')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(item('Цвет')).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(offered('Синий')).toBeFocused()
  await expect(offered('Без цвета')).toBeChecked()
  await page.keyboard.press('Enter')
  await expect(menu('Мастерская')).toBeFocused()
  await expect.poll(() => colorOf(link('Мастерская'))).not.toBe(neutral)

  // The archive takes the project and its tasks out of the shared lists, not out of itself.
  await main().getByRole('checkbox', { name: 'Выполнено: Собрать макет' }).click()
  await expect(row('Собрать макет')).toHaveCount(0)
  await quickAdd('Удалить черновики')
  await details().getByRole('button', { name: 'Удалить задачу' }).click()
  await expect(row('Удалить черновики')).toHaveCount(0)
  await menu('Мастерская', main()).focus()
  await page.keyboard.press('Enter')
  await item('В архив').focus()
  await page.keyboard.press('Enter')
  const restore = () => main().getByRole('button', { name: 'Восстановить', exact: true })
  await expect(restore()).toBeFocused()
  await expect(main().getByText('Проект · в архиве')).toBeVisible()
  await expect(link('Мастерская')).toHaveCount(0)
  await expect(line()).toHaveCount(0)
  await expect(main().getByRole('button', { name: 'Новая задача' })).toHaveCount(0)
  await expect(main().getByRole('checkbox', { name: 'Выполнено: Провести ревью' })).toBeDisabled()
  await row('Провести ревью').click()
  await expect(details().getByRole('textbox', { name: 'Название задачи' })).toBeDisabled()
  const readOnly = () => details().getByRole('region', { name: 'Только просмотр' })
  await expect(readOnly()).toContainText('Мастерская · в архиве')
  await expect(readOnly()).toBeFocused()
  await expect(details().getByRole('button', { name: /Выполнить|Удалить|Расписание/ })).toHaveCount(
    0,
  )
  // ⌘N over it makes a task without a project, which cannot choose the archived one.
  await page.keyboard.press('Meta+n')
  await expect(picker(form())).toHaveText('Входящие')
  await picker(form()).click()
  await expect(page.getByRole('menuitemradio')).toHaveText(['Входящие', 'Личное'])
  await page.keyboard.press('Escape')

  await reopen()
  await expect(heading()).toHaveText('Мастерская')
  for (const list of ['Все задачи', 'Завтра', 'Следующие 7 дней']) {
    await link(list).click()
    await expect(heading()).toHaveText(list)
    await expect(row('Разобрать почту')).toBeVisible()
    await expect(row('Провести ревью')).toHaveCount(0)
  }
  await link('Выполненные').click()
  await expect(rowOf('Собрать макет')).toContainText('Мастерская · в архиве')
  await expect(main().getByRole('checkbox', { name: 'Выполнено: Собрать макет' })).toBeDisabled()

  // A task restored from its details can only be read there, and keeps the focus.
  await link('Удалённые').click()
  await row('Удалить черновики').click()
  await details().getByRole('button', { name: 'Восстановить', exact: true }).focus()
  await page.keyboard.press('Enter')
  await expect(readOnly()).toBeFocused()

  // The archive is folded at the end of the projects; a restored one takes the focus.
  await expect(archive()).toHaveAttribute('aria-expanded', 'false')
  await archive().click()
  await link('Мастерская').click()
  await expect(row('Провести ревью')).toBeVisible()
  await sidebar().getByRole('button', { name: 'Восстановить: Мастерская' }).click()
  // Its archived row has the same name, so the focus is looked for once that row is gone.
  await expect(archive()).toHaveCount(0)
  await expect(link('Мастерская')).toBeFocused()
  await expect(line()).toBeVisible()
  await expect(main().getByRole('checkbox', { name: 'Выполнено: Провести ревью' })).toBeEnabled()
  await expect(count('Мастерская')).toHaveText('2')

  // A project archived after the form chose it keeps the text and asks for another one.
  await page.keyboard.press('Meta+n')
  await form().getByRole('textbox', { name: 'Название' }).fill('Согласовать правки')
  await menu('Мастерская').click()
  await item('В архив').click()
  await expect(archive()).toBeFocused()
  await expect(form().getByRole('alert')).toHaveText('Проект в архиве. Выберите другой.')
  await form().getByRole('button', { name: 'Создать задачу' }).click()
  await expect(form().getByRole('textbox', { name: 'Название' })).toHaveValue('Согласовать правки')
  await picker(form()).click()
  await offered('Личное').click()
  await form().getByRole('button', { name: 'Создать задачу' }).click()
  await expect(heading()).toHaveText('Личное')
  await expect(row('Согласовать правки')).toBeVisible()

  // A long name does not break the window.
  await createProject('Подготовка к переезду в новую квартиру с ремонтом и мебелью')
  expect(await fitsWidth(sidebar())).toBe(true)
  console.log('Projects of the guest: created, assigned, grouped, renamed, archived and restored')
} finally {
  await app?.close()
  services.close()
  await rm(scratch, { recursive: true, force: true })
}
