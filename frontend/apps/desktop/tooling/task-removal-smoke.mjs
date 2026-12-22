// «Отменить» after a task is created (#153), and deleting and restoring a task (#155) of the guest
// in the packaged app. Run by `run-smoke.mjs`.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { unavailableServices, whileLocked } from './guest-fixtures.mjs'
import { openPackagedApp } from './packaged-app.mjs'

const scratch = await mkdtemp(join(tmpdir(), 'steady-task-removal-'))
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
  await expect(page.getByRole('main').getByRole('button', { name: 'Новая задача' })).toBeVisible()
}

const main = () => page.getByRole('main')
const row = (title) => main().getByRole('button', { name: title, exact: true })
const link = (list) =>
  page
    .getByRole('complementary', { name: 'Списки и проекты' })
    .getByRole('button', { name: list, exact: true })
const heading = () => page.getByRole('heading', { level: 1 })
const line = () => page.getByRole('textbox', { name: 'Новая задача' })
const details = () => page.getByRole('complementary', { name: 'Детали задачи' })
const form = () => page.getByRole('complementary', { name: 'Новая задача' })
const choose = () => page.getByRole('heading', { name: 'Выберите задачу' })
const status = () => page.getByRole('status')
const notice = () => page.getByRole('group', { name: 'Уведомление' })
const undo = () => notice().getByRole('button', { name: 'Отменить' })
const lists = [
  'Все задачи',
  'Сегодня',
  'Завтра',
  'Следующие 7 дней',
  'Входящие',
  'Выполненные',
  'Удалённые',
]
const alert = () => page.getByRole('alert')
const region = (name) => main().getByRole('region', { name, exact: true })
const trash = () => details().getByRole('button', { name: 'Удалить задачу' })
const titleField = () => details().getByRole('textbox', { name: 'Название задачи' })
const restoreRow = (title) =>
  main().getByRole('button', { name: 'Восстановить: ' + title, exact: true })
const restoreButton = () => details().getByRole('button', { name: 'Восстановить', exact: true })
const chip = () => details().getByRole('button', { name: /^Расписание: / })
const count = (list) => link(list).locator('small')

/** Runs a command of the space on the task `title`, as another window or device would. */
const command = (name, title, ...args) =>
  page.evaluate(
    async ([name, title, args]) => {
      const { scope } = await window.steady.getAccountContext()
      const all = async (list) =>
        new Promise((resolve) => {
          const stop = window.steady.watchTaskList(scope, list, '2026-01-01', (tasks) => {
            stop()
            resolve(tasks)
          })
        })
      const task = [
        ...(await all('all')),
        ...(await all('completed')),
        ...(await all('deleted')),
      ].find((listed) => listed.title === title)
      const ofTask = ['renameTask', 'setTaskPriority', 'deleteTask', 'restoreTask']
      const id = ofTask.includes(name) ? task.taskId : task.id
      return window.steady[name](scope, id, ...args)
    },
    [name, title, args],
  )

async function quickAdd(title) {
  await line().fill(title)
  await line().press('Enter')
  await expect(line()).toHaveValue('')
}

/** The task `title` is in none of `names`. */
async function inNone(names, title) {
  for (const list of names) {
    await link(list).click()
    await expect(heading()).toHaveText(list)
    await expect(main().getByRole('region').first()).toBeVisible()
    await expect(row(title)).toHaveCount(0)
  }
}

try {
  await open()
  // A screen reader tells what changes in a status it knows: it is one from the start and stays,
  // also when the notice moves next to the details.
  const announced = await status().elementHandle()
  const announces = (text) =>
    expect.poll(() => announced.evaluate((node) => node.isConnected && node.textContent)).toBe(text)
  await announces('')
  // The line says where the task goes: its day is the one the task gets.
  for (const [list, context, day] of [
    ['Сегодня', 'Входящие · Сегодня', 'Сегодня'],
    ['Завтра', 'Входящие · Завтра', 'Завтра'],
    ['Следующие 7 дней', 'Входящие · Без даты', 'Без даты'],
    ['Все задачи', 'Входящие · Без даты', 'Без даты'],
    ['Входящие', 'Входящие · Без даты', 'Без даты'],
  ]) {
    await link(list).click()
    await expect(main().getByText(context, { exact: true })).toBeVisible()
    await quickAdd('Проверить подпись')
    // The new task is selected, and the line keeps the focus.
    await expect(details().getByRole('button', { name: 'Расписание: ' + day })).toBeVisible()
    await expect(line()).toBeFocused()
    await expect(notice()).toHaveText('Задача созданаОтменить')
    await undo().click()
    await expect(row('Проверить подпись')).toHaveCount(0)
    await expect(status()).toBeEmpty()
    await expect(line()).toBeFocused()
  }

  // The keyboard: Tab goes from the line to «Отменить», which stays while it has the focus.
  await link('Сегодня').click()
  await quickAdd('Купить хлеб')
  await expect(undo()).toBeVisible()
  // The notice goes away by itself, and the task stays.
  await expect(status()).toBeEmpty({ timeout: 7000 })
  await quickAdd('Позвонить в банк')
  await page.keyboard.press('Tab')
  await expect(undo()).toBeFocused()
  await page.waitForTimeout(6000)
  await expect(undo()).toBeFocused()
  // Without a write the notice tells it, and the task stays for another try.
  await whileLocked(guestFile, async () => {
    await page.keyboard.press('Enter')
    await expect(notice()).toHaveText('Не удалось отменить добавление.Повторить')
    await announces('Не удалось отменить добавление.')
    await expect(row('Позвонить в банк')).toBeVisible()
  })
  await notice().getByRole('button', { name: 'Повторить' }).press('Enter')
  await expect(row('Позвонить в банк')).toHaveCount(0)
  await expect(choose()).toBeVisible()
  await expect(row('Купить хлеб')).toBeVisible()
  await expect(line()).toBeFocused()

  // A new task takes the notice over: it undoes the last one only, also after it was changed and
  // from another list.
  await quickAdd('Первая')
  await quickAdd('Вторая')
  await row('Вторая').click()
  const title = details().getByRole('textbox', { name: 'Название задачи' })
  await title.fill('Вторая, но позже')
  await title.press('Enter')
  await expect(row('Вторая, но позже')).toBeVisible()
  await details().getByRole('button', { name: 'Выполнить' }).click()
  await link('Выполненные').click()
  await expect(row('Вторая, но позже')).toBeVisible()
  await expect(line()).toHaveCount(0)
  await undo().click()
  await expect(row('Вторая, но позже')).toHaveCount(0)
  await link('Сегодня').click()
  await expect(row('Первая')).toBeVisible()

  // The form tells the same, also in a narrow window, where the details take the place of the
  // list. The undo leaves nothing: neither the task nor its draft.
  await page.setViewportSize({ width: 900, height: 800 })
  await page.keyboard.press('Meta+n')
  const formTitle = form().getByRole('textbox', { name: 'Название' })
  await formTitle.fill('Из формы')
  await formTitle.press('Enter')
  await expect(details().getByRole('heading', { name: 'Из формы' })).toBeAttached()
  await expect(undo()).toBeVisible()
  await announces('Задача создана')
  await undo().click()
  await expect(details()).toBeHidden()
  await announces('')
  await expect(row('Из формы')).toHaveCount(0)
  await expect(page.getByRole('region', { name: 'Задачи на сегодня' })).toBeFocused()
  await page.keyboard.press('Meta+n')
  await expect(formTitle).toHaveValue('')
  await formTitle.press('Escape')
  await page.setViewportSize({ width: 1280, height: 820 })
  await inNone(lists, 'Из формы')
  await app.close()
  await open()
  await inNone(lists, 'Из формы')
  await inNone(lists, 'Позвонить в банк')
  await link('Сегодня').click()
  await expect(main().locator('.task-title')).toHaveText(['Купить хлеб', 'Первая'])

  // Deleted on another device while its title is being edited, the task keeps the typed text to be
  // copied. It holds the user until the edit is given up; another try is not offered.
  const typed = 'Первая, но длиннее'
  const gone = () => details().getByText('Задача удалена на другом устройстве.')
  const giveUp = () => details().getByRole('button', { name: 'Отменить правку' })
  async function deleteWhileTyping() {
    await row('Первая').click()
    await titleField().fill(typed)
    await command('deleteTask', 'Первая')
    await expect(gone()).toBeVisible()
    await expect(row('Первая')).toHaveCount(0)
    await expect(titleField()).toHaveValue(typed)
    await expect(titleField()).toBeEnabled()
    await expect(titleField()).toBeFocused()
    await expect(details().getByRole('button', { name: 'Повторить' })).toHaveCount(0)
  }
  await deleteWhileTyping()
  await page.keyboard.press('Meta+a')
  expect(
    await titleField().evaluate((field) =>
      field.value.slice(field.selectionStart, field.selectionEnd),
    ),
  ).toBe(typed)
  await row('Купить хлеб').click()
  await expect(titleField()).toHaveValue(typed)
  await expect(titleField()).toBeFocused()
  await giveUp().click()
  await expect(titleField()).toHaveValue('Купить хлеб')
  await row('Купить хлеб').click()
  await expect(chip()).toBeFocused()
  await command('restoreTask', 'Первая')
  // Restored, the task takes the typed title, and the user may leave it.
  await deleteWhileTyping()
  await restoreButton().click()
  await expect(row(typed)).toBeVisible()
  await expect(gone()).toHaveCount(0)
  await row('Купить хлеб').click()
  await expect(titleField()).toHaveValue('Купить хлеб')
  await command('renameTask', typed, 'Первая')
  await expect(row('Первая')).toBeVisible()

  // Deleting from the details with the keyboard: the task leaves every list and count, nothing is
  // selected, and the focus goes to the list, next to «Отменить».
  const late = 'Перенести старую папку'
  await page.evaluate(async (title) => {
    const { scope } = await window.steady.getAccountContext()
    const day = '2026-01-05'
    const task = await window.steady.createTask(scope, { title, day })
    await window.steady.setTaskSchedule(scope, task.id, { day, plannedTime: 540 })
    await window.steady.setTaskPriority(scope, task.taskId, 'high')
  }, late)
  const overdue = () => region('Задачи на сегодня').getByRole('region', { name: 'Просроченные' })
  await expect(overdue().getByRole('button', { name: late, exact: true })).toBeVisible()
  await expect(count('Все задачи')).toHaveText('3')
  await row(late).press('Enter')
  await expect(chip()).toBeFocused()
  const described = await row(late).evaluate((button) => button.innerText)
  // An unfinished edit of the title is not lost with its task.
  await titleField().fill('  ')
  await trash().click()
  await expect(alert()).toHaveText('Введите название задачи.')
  await titleField().press('Escape')
  await whileLocked(guestFile, async () => {
    await trash().press('Enter')
    await expect(alert()).toHaveText('Не удалось удалить задачу. Повторите попытку.')
    await expect(row(late)).toBeVisible()
    await expect(titleField()).toHaveValue(late)
  })
  await trash().press('Enter')
  await expect(notice()).toHaveText('Задача перемещена в «Удалённые»Отменить')
  await expect(row(late)).toHaveCount(0)
  await expect(choose()).toBeVisible()
  await expect(main().locator('[aria-current]')).toHaveCount(0)
  await expect(region('Задачи на сегодня')).toBeFocused()
  await expect(count('Все задачи')).toHaveText('2')
  await expect(count('Сегодня')).toHaveText('2')
  await page.keyboard.press('Shift+Tab')
  await expect(undo()).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(overdue().getByRole('button', { name: late, exact: true })).toBeVisible()
  await expect(region('Задачи на сегодня')).toBeFocused()
  expect(await row(late).evaluate((button) => button.innerText)).toBe(described)

  // «Удалённые» goes by the moment of the deletion, the last first, without a count and a quick
  // add; its rows have «Восстановить» only.
  await link('Удалённые').click()
  await expect(page.getByRole('heading', { name: 'Удалённых задач нет' })).toBeVisible()
  await expect(line()).toHaveCount(0)
  await link('Сегодня').click()
  for (const title of [late, 'Купить хлеб']) {
    await row(title).click()
    await trash().click()
    await expect(row(title)).toHaveCount(0)
  }
  await inNone(lists.slice(0, -1), late)
  await link('Удалённые').click()
  await expect(main().locator('.task-title')).toHaveText(['Купить хлеб', late])
  await expect(link('Удалённые')).toHaveAccessibleDescription('')
  await expect(main().getByRole('checkbox')).toHaveCount(0)
  await expect(main().getByRole('button', { name: /^Инструменты времени/ })).toHaveCount(0)
  await expect(main().locator('[data-overdue]')).toHaveCount(0)
  for (const change of [
    ['setTaskCompleted', true],
    ['setTaskSchedule', { day: '2026-01-05', plannedTime: 600 }],
    ['renameTask', 'Другое'],
    ['setTaskPriority', null],
  ]) {
    const [name, value] = change
    await expect(command(name, late, value)).rejects.toThrow('Задача удалена.')
  }

  // The details of a deleted task can only be read and restored, also after a restart.
  await app.close()
  await open()
  await expect(heading()).toHaveText('Удалённые')
  await expect(main().locator('.task-title')).toHaveText(['Купить хлеб', late])
  await row(late).press('Enter')
  await expect(restoreButton()).toBeFocused()
  await expect(titleField()).toBeDisabled()
  await expect(titleField()).toHaveValue(late)
  await expect(chip()).toHaveCount(0)
  await expect(trash()).toHaveCount(0)
  await expect(details().getByRole('button', { name: 'Выполнить' })).toHaveCount(0)
  await whileLocked(guestFile, async () => {
    await restoreButton().press('Enter')
    await expect(alert()).toHaveText('Не удалось восстановить задачу. Повторите попытку.')
  })
  // Restored there, the task stays open with its fields, which follow its changes.
  await restoreButton().press('Enter')
  await expect(row(late)).toHaveCount(0)
  await expect(chip()).toBeFocused()
  await expect(titleField()).toHaveValue(late)
  const flag = () => details().getByRole('button', { name: /^Приоритет: / })
  await expect(flag()).toHaveAccessibleName('Приоритет: Высокий')
  await flag().press('Enter')
  await page.getByRole('menuitemradio', { name: 'Низкий', exact: true }).press('Enter')
  await expect(flag()).toHaveAccessibleName('Приоритет: Низкий')
  await command('setTaskPriority', late, 'high')
  await expect(flag()).toHaveAccessibleName('Приоритет: Высокий')
  // From the row by the keyboard; the empty list keeps the focus.
  await restoreRow('Купить хлеб').press('Enter')
  await expect(page.getByRole('heading', { name: 'Удалённых задач нет' })).toBeVisible()
  await expect(region('Удалённые задачи')).toBeFocused()
  await app.close()
  await open()
  await link('Сегодня').click()
  await expect(overdue().getByRole('button', { name: late, exact: true })).toBeVisible()
  expect(await row(late).evaluate((button) => button.innerText)).toBe(described)
  await expect(row('Купить хлеб')).toBeVisible()

  // A completed task returns to «Выполненные»; in a narrow window the deletion shows the list.
  await main().getByRole('checkbox', { name: 'Выполнено: Купить хлеб' }).click()
  await link('Выполненные').click()
  await page.setViewportSize({ width: 900, height: 800 })
  await row('Купить хлеб').press('Enter')
  await expect(main()).toBeHidden()
  await trash().press('Enter')
  await expect(details()).toBeHidden()
  await expect(region('Выполненные задачи')).toBeFocused()
  await expect(page.getByRole('heading', { name: 'Нет выполненных задач' })).toBeVisible()
  await expect(undo()).toBeVisible()
  await link('Удалённые').click()
  await restoreRow('Купить хлеб').click()
  await link('Выполненные').click()
  await expect(main().getByRole('checkbox', { name: 'Выполнено: Купить хлеб' })).toBeChecked()
  // With every task deleted the storage reads as an empty one.
  await page.setViewportSize({ width: 1280, height: 820 })
  await row('Купить хлеб').click()
  await trash().click()
  await link('Сегодня').click()
  for (const title of [late, 'Первая']) {
    await row(title).click()
    await trash().click()
    await expect(row(title)).toHaveCount(0)
  }
  await expect(page.getByRole('heading', { name: 'Задач пока нет' })).toBeVisible()
  console.log('Packaged Steady.app undid the creation of guest tasks, deleted and restored them.')
} catch (error) {
  await page
    ?.screenshot({ path: join(tmpdir(), 'steady-task-removal-failure.png') })
    .catch(() => {})
  throw error
} finally {
  await app?.close()
  services.close()
  await rm(scratch, { recursive: true, force: true })
}
