// Labels of the guest in the packaged app: creating them in the sidebar and while they are given to
// a task, the list of a label, its name, its deletion and the undo (#159). Run by `run-smoke.mjs`.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect as playwrightExpect } from '@playwright/test'
import { fitsWidth, unavailableServices, whileLocked } from './guest-fixtures.mjs'
import { openPackagedApp } from './packaged-app.mjs'

// CI machines are slow, and several checks may share one.
const expect = playwrightExpect.configure({ timeout: 15_000 })
const scratch = await mkdtemp(join(tmpdir(), 'steady-labels-'))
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
  await page.evaluate(() => {
    const { steady } = window
    const first = (watch) =>
      new Promise((resolve) => {
        const stop = watch((value) => {
          resolve(value)
          queueMicrotask(() => stop())
        })
      })
    /** The open task `title` and every label, as the storage has them now. */
    window.stored = async (title) => {
      const { scope } = await steady.getAccountContext()
      const tasks = await first((on) => steady.watchTaskList(scope, 'all', '2026-01-01', on))
      const labels = await first((on) => steady.watchLabels(scope, on))
      return { task: tasks.find((task) => task.title === title), labels }
    }
  })
}
async function reopen() {
  await app.close()
  await open()
}

const main = () => page.getByRole('main')
const sidebar = () => page.getByRole('complementary', { name: 'Списки и проекты' })
const labels = () => sidebar().getByRole('region', { name: 'Метки' })
const link = (name) => sidebar().getByRole('button', { name, exact: true })
const heading = () => page.getByRole('heading', { level: 1 })
const rowOf = (title) => main().locator('[data-task-id]').filter({ hasText: title })
const row = (title) => rowOf(title).locator('.task-open')
const line = () => page.getByRole('textbox', { name: 'Новая задача' })
const details = () => page.getByRole('complementary', { name: 'Детали задачи' })
const form = () => page.getByRole('complementary', { name: 'Новая задача' })
const item = (name) => page.getByRole('menuitem', { name, exact: true })
const add = () => sidebar().getByRole('button', { name: 'Новая метка' })
const newName = () => sidebar().getByRole('textbox', { name: 'Название новой метки' })
const nameField = () => sidebar().getByRole('textbox', { name: 'Название метки' })
const menu = (name) => sidebar().getByRole('button', { name: 'Меню метки ' + name, exact: true })
/** The labels given in the details or in the form. */
const given = (place) => place.getByRole('region', { name: 'Метки' }).locator('.label-chip')
const give = (place) => place.getByRole('button', { name: 'Метка', exact: true })
const search = () => page.getByRole('combobox', { name: 'Найти или создать метку' })
const options = () => page.getByRole('option')
const tags = (title) => rowOf(title).locator('.task-label')
const notice = () => page.getByRole('group', { name: 'Уведомление' })

async function quickAdd(title) {
  await line().fill(title)
  await line().press('Enter')
  await expect(line()).toHaveValue('')
}
/** Gives a task a label or takes it away as another device would: the window sees only the result. */
const elsewhere = (title, label, given) =>
  page.evaluate(
    async ([title, label, given]) => {
      const { steady } = window
      const { scope } = await steady.getAccountContext()
      const { task, labels } = await window.stored(title)
      const { id } = labels.find(({ name }) => name === label)
      await steady.setTaskLabel(scope, task.taskId, id, given)
    },
    [title, label, given],
  )
/** The labels of a task in the storage, whatever the window shows. */
const storedLabels = (title) =>
  page.evaluate(async (title) => {
    const { task } = await window.stored(title)
    return task.labels.map(({ name }) => name)
  }, title)
/** Presses Enter twice, the second time sooner than the first press can be written. */
const pressEnterTwice = () =>
  page.evaluate(async () => {
    const press = () =>
      document.activeElement.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
      )
    press()
    await Promise.resolve()
    press()
  })
/** Presses Enter and types `text` in place of the old one, sooner than the press can be written. */
const pressEnterAndType = (text) =>
  page.evaluate(async (text) => {
    const field = document.activeElement
    field.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
    )
    await Promise.resolve()
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, text)
    field.dispatchEvent(new InputEvent('input', { bubbles: true }))
  }, text)
/** Renames a label in the sidebar from its menu. */
async function rename(name, next) {
  await menu(name).focus()
  await page.keyboard.press('Enter')
  await expect(item('Переименовать')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(nameField()).toBeFocused()
  await nameField().fill(next)
  await page.keyboard.press('Enter')
}

try {
  await open()
  // A label by its name in the sidebar; the same name in another case shows the one that is there.
  await add().click()
  await expect(newName()).toBeFocused()
  await newName().press('Enter')
  await expect(labels().getByRole('alert')).toHaveText('Введите название метки.')
  await whileLocked(guestFile, async () => {
    await newName().fill('дизайн')
    await newName().press('Enter')
    await expect(labels().getByRole('alert')).toHaveText(
      'Не удалось сохранить название. Повторите попытку.',
      { timeout: 45_000 },
    )
  })
  await newName().press('Enter')
  await expect(link('дизайн')).toBeFocused()
  await add().click()
  await newName().fill('ДИЗАЙН')
  await newName().press('Enter')
  await expect(link('дизайн')).toBeFocused()
  await expect(labels().locator('.side-link')).toHaveCount(1)

  // The app refuses what is not a label or a filter before the storage.
  const accepted = await page.evaluate(async () => {
    const { steady } = window
    const { scope } = await steady.getAccountContext()
    const id = crypto.randomUUID()
    const filter = { period: 'all', labels: [], match: 'any' }
    const calls = {
      createLabel: () => steady.createLabel(scope, 7),
      renameLabel: () => steady.renameLabel(scope, 'дизайн', 'Имя'),
      deleteLabel: () => steady.deleteLabel(scope, 'дизайн'),
      undoDeleteLabel: () => steady.undoDeleteLabel(scope, { label: id, tasks: ['Имя'] }),
      setTaskLabel: () => steady.setTaskLabel(scope, id, 'дизайн', true),
      createTask: () => steady.createTask(scope, { title: 'Имя', day: null, labels: ['дизайн'] }),
      list: () => steady.saveViewState(scope, { list: { label: 'дизайн' } }),
      period: () => steady.saveViewState(scope, { filter: { ...filter, period: 'month' } }),
      match: () => steady.saveViewState(scope, { filter: { ...filter, match: 'none' } }),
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

  // The list of a label gives it to a task of the quick add, unless it is taken away there.
  await link('дизайн').click()
  await expect(heading()).toHaveText('#дизайн')
  await expect(link('дизайн')).toHaveAttribute('aria-current', 'page')
  await quickAdd('Собрать макет')
  await expect(tags('Собрать макет')).toHaveText(['дизайн'])
  await expect(line()).toBeFocused()
  // «Не ставить метку» of the line comes first, then the undo, before the filters.
  await expect(notice().getByRole('button', { name: 'Отменить' })).toBeVisible()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  await expect(notice().getByRole('button', { name: 'Отменить' })).toBeFocused()
  await main().getByRole('button', { name: 'Не ставить метку дизайн' }).click()
  await expect(line()).toBeFocused()
  await quickAdd('Разобрать почту')
  await expect(heading()).toHaveText('Входящие')
  await expect(tags('Разобрать почту')).toHaveCount(0)

  // The choice of labels from the keyboard: Enter creates or takes one, Escape closes it.
  await row('Собрать макет').click()
  await expect(given(details())).toHaveText(['дизайн'])
  await give(details()).focus()
  await page.keyboard.press('Enter')
  await expect(search()).toBeFocused()
  await search().fill('важное')
  await expect(options()).toHaveText(['Создать «важное»'])
  await page.keyboard.press('Enter')
  await expect(given(details())).toHaveText(['дизайн', 'важное'])
  await expect(search()).toHaveValue('')
  await search().fill('чтение')
  await page.keyboard.press('Enter')
  await expect(given(details())).toHaveText(['дизайн', 'важное', 'чтение'])
  await search().fill('Важн')
  await expect(options()).toHaveText(['важное', 'Создать «Важн»'])
  await expect(options().first()).toHaveAttribute('aria-selected', 'true')
  await search().fill('ВАЖНОЕ')
  await expect(options()).toHaveText(['важное'])
  await search().fill('')
  await expect(options()).toHaveText(['дизайн', 'важное', 'чтение'])
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('Enter')
  await expect(given(details())).toHaveText(['дизайн', 'важное'])
  await page.keyboard.press('Enter')
  await expect(given(details())).toHaveText(['дизайн', 'важное', 'чтение'])
  await page.keyboard.press('Escape')
  await expect(search()).toHaveCount(0)
  await expect(give(details())).toBeFocused()

  // A row shows two of them and «+1», and its name has every one.
  await expect(tags('Собрать макет')).toHaveText(['дизайн', 'важное', '+1'])
  await expect(row('Собрать макет')).toHaveAccessibleName(
    'Собрать макет Метки: дизайн, важное, чтение',
  )

  // The form takes the label of the list, and gives what was chosen there; Enter in the choice does
  // not send it.
  await link('важное').click()
  await page.keyboard.press('Meta+n')
  await expect(given(form())).toHaveText(['важное'])
  await form().getByRole('textbox', { name: 'Название' }).fill('Записаться на осмотр')
  await give(form()).click()
  await search().fill('дом')
  await page.keyboard.press('Enter')
  await expect(given(form())).toHaveText(['важное', 'дом'])
  await page.keyboard.press('Escape')
  await form().getByRole('button', { name: 'Убрать метку важное' }).click()
  await expect(given(form())).toHaveText(['дом'])
  await reopen()
  await page.keyboard.press('Meta+n')
  await expect(given(form())).toHaveText(['дом'])
  await form().getByRole('button', { name: 'Создать задачу' }).click()
  await expect(tags('Записаться на осмотр')).toHaveText(['дом'])

  // A task leaves the open list with its label, not the details.
  await link('дизайн').click()
  await row('Собрать макет').click()
  await details().getByRole('button', { name: 'Убрать метку дизайн' }).click()
  await expect(rowOf('Собрать макет')).toHaveCount(0)
  await expect(given(details())).toHaveText(['важное', 'чтение'])
  await expect(give(details())).toBeFocused()
  await give(details()).click()
  await options().filter({ hasText: 'дизайн' }).click()
  await expect(rowOf('Собрать макет')).toBeVisible()
  await page.keyboard.press('Escape')

  // Another device takes the task out of the open list while a label is being typed: the choice stays.
  await link('Входящие').click()
  await link('дизайн').click()
  await row('Собрать макет').click()
  await give(details()).click()
  await search().fill('недописанная')
  await elsewhere('Собрать макет', 'дизайн', false)
  await expect(rowOf('Собрать макет')).toHaveCount(0)
  await expect(search()).toHaveValue('недописанная')
  // The task is not of the list, and two quick presses still give a label and take it away.
  await search().fill('дизайн')
  await pressEnterTwice()
  // A later command waits for both to be written.
  await elsewhere('Собрать макет', 'важное', true)
  expect(await storedLabels('Собрать макет')).toEqual(['важное', 'чтение'])
  await expect(given(details())).toHaveText(['важное', 'чтение'])
  await page.keyboard.press('Enter')
  await expect(rowOf('Собрать макет')).toBeVisible()
  // The next name typed while a label is being created stays in the field.
  await search().fill('первая')
  await pressEnterAndType('вторая')
  await expect(given(details())).toHaveText(['дизайн', 'важное', 'чтение', 'первая'])
  await expect(search()).toHaveValue('вторая')
  await page.keyboard.press('Escape')
  await details().getByRole('button', { name: 'Убрать метку первая' }).click()
  await expect(given(details())).toHaveCount(3)

  // A name is changed in place and reads everywhere; the one of another label is refused.
  await rename('дизайн', 'ВАЖНОЕ')
  await expect(labels().getByRole('alert')).toHaveText('Метка «важное» уже есть.')
  await nameField().press('Escape')
  await expect(link('дизайн')).toBeFocused()
  await rename('дизайн', 'макеты')
  await expect(link('макеты')).toBeFocused()
  await expect(heading()).toHaveText('#макеты')
  await expect(tags('Собрать макет').first()).toHaveText('макеты')
  await expect(given(details()).first()).toHaveText('макеты')

  // Another device deletes the label whose name is being typed: the name stays with the reason.
  await add().click()
  await newName().fill('временная')
  await newName().press('Enter')
  await expect(link('временная')).toBeVisible()
  await menu('временная').click()
  await item('Переименовать').click()
  await nameField().fill('постоянная')
  await page.evaluate(async () => {
    const { steady } = window
    const { scope } = await steady.getAccountContext()
    const labels = await new Promise((resolve) => {
      const stop = steady.watchLabels(scope, (labels) => {
        resolve(labels)
        queueMicrotask(() => stop())
      })
    })
    await steady.deleteLabel(scope, labels.find(({ name }) => name === 'временная').id)
  })
  await expect(nameField()).toHaveCount(0)
  await expect(labels().getByRole('alert')).toHaveText(
    'Метка удалена на другом устройстве. Не сохранено: «постоянная»',
  )
  // It holds back no other name.
  await rename('чтение', 'книги')
  await expect(link('книги')).toBeFocused()
  await rename('книги', 'чтение')
  await labels().getByRole('button', { name: 'Закрыть' }).click()
  await expect(labels().getByRole('alert')).toHaveCount(0)

  // Its deletion takes it from the tasks, which stay; the undo is one Tab away.
  await menu('макеты').focus()
  await page.keyboard.press('Enter')
  await expect(item('Переименовать')).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(item('Удалить')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(add()).toBeFocused()
  const undo = () => notice().getByRole('button', { name: 'Отменить' })
  await expect(undo()).toBeVisible()
  await page.keyboard.press('Tab')
  // The notice stays while the focus is on it.
  await expect(undo()).toBeFocused()
  await expect(notice()).toContainText('Метка удалена')
  await expect(link('макеты')).toHaveCount(0)
  await expect(heading()).toHaveText('Все задачи')
  await expect(tags('Собрать макет')).toHaveText(['важное', 'чтение'])
  // An undo that could not be written says so and can be repeated.
  await whileLocked(guestFile, async () => {
    await page.keyboard.press('Enter')
    await expect(notice()).toHaveText('Не удалось вернуть метку.Повторить', { timeout: 60_000 })
  })
  await expect(notice().getByRole('button', { name: 'Повторить' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(link('макеты')).toBeVisible()
  await expect(add()).toBeFocused()
  await expect(notice()).toHaveCount(0)
  await expect(tags('Собрать макет')).toHaveText(['макеты', 'важное', '+1'])

  // The narrow window has the labels in its menu.
  await page.setViewportSize({ width: 700, height: 820 })
  const back = page.getByRole('button', { name: 'Назад' })
  if (await back.isVisible()) await back.click()
  await page.getByRole('button', { name: 'Списки и проекты: Все задачи' }).click()
  await item('макеты').click()
  await expect(heading()).toHaveText('#макеты')
  await expect(page.getByRole('button', { name: 'Списки и проекты: #макеты' })).toBeVisible()
  await page.setViewportSize({ width: 1280, height: 820 })

  // A long name breaks neither the sidebar nor a row.
  await add().click()
  await newName().fill('подготовка к переезду в новую квартиру с ремонтом и мебелью')
  await newName().press('Enter')
  await row('Собрать макет').click()
  await details().getByRole('button', { name: 'Убрать метку важное' }).click()
  await give(details()).click()
  await search().fill('переезд')
  await page.keyboard.press('Enter')
  await page.keyboard.press('Escape')
  await expect(given(details())).toHaveCount(3)
  for (const [name, place] of Object.entries({ sidebar, main, details }))
    expect(await fitsWidth(place()), name).toBe(true)

  // Everything stays after a restart.
  await reopen()
  await expect(heading()).toHaveText('#макеты')
  await expect(tags('Собрать макет')).toHaveText(['макеты', 'чтение', '+1'])
  console.log('Labels of the guest: created, given, renamed, deleted and brought back')
} finally {
  await app?.close()
  services.close()
  await rm(scratch, { recursive: true, force: true })
}
