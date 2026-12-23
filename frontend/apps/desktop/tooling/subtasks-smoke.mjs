// Subtasks of the guest in the packaged app (#161): adding them in the details and in the form,
// marking, opening and deleting them, and what of them survives a restart. Run by `run-smoke.mjs`.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { fitsWidth, unavailableServices, whileLocked } from './guest-fixtures.mjs'
import { openPackagedApp } from './packaged-app.mjs'

const scratch = await mkdtemp(join(tmpdir(), 'steady-subtasks-'))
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
const link = (name) =>
  page
    .getByRole('complementary', { name: 'Списки и проекты' })
    .getByRole('button', { name, exact: true })
const count = (name) => link(name).locator('small')
const line = () => page.getByRole('textbox', { name: 'Новая задача' })
const row = (title) => main().getByRole('button', { name: title, exact: true })
const rowOf = (title) => main().locator('.task-row:not(.subtask-row)').filter({ hasText: title })
const check = (title, place = main()) =>
  place.getByRole('checkbox', { name: 'Выполнено: ' + title, exact: true })
const arrow = (title) => main().getByRole('button', { name: 'Подзадачи: ' + title, exact: true })
const under = (title) => main().getByRole('group', { name: 'Подзадачи: ' + title, exact: true })
/** The titles of the subtasks shown under a task. */
const shownUnder = (title) => under(title).locator('.task-title')
const details = () => page.getByRole('complementary', { name: 'Детали задачи' })
const childDetails = () => page.getByRole('complementary', { name: 'Детали подзадачи' })
const form = () => page.getByRole('complementary', { name: 'Новая задача' })
const section = (place = details()) => place.getByRole('region', { name: 'Подзадачи' })
const next = (place = details()) => place.getByRole('textbox', { name: 'Новая подзадача' })
const opener = (title) => details().getByRole('button', { name: 'Открыть подзадачу ' + title })
const path = () => childDetails().getByRole('navigation', { name: 'Путь подзадачи' })
const note = (place, name = 'Заметка') => place.getByRole('textbox', { name, exact: true })
const notice = () => page.getByRole('group', { name: 'Уведомление' })
const undo = () => notice().getByRole('button', { name: 'Отменить' })
const alert = (place) => place.getByRole('alert')

async function quickAdd(title) {
  await line().fill(title)
  await line().press('Enter')
  await expect(line()).toHaveValue('')
  await expect(row(title)).toBeVisible()
}
async function addSubtask(title, place) {
  await next(place).fill(title)
  await next(place).press('Enter')
  await expect(next(place)).toHaveValue('')
}
async function giveLabel(place, name) {
  await place.getByRole('button', { name: 'Метка', exact: true }).click()
  const search = page.getByRole('combobox', { name: 'Найти или создать метку' })
  await search.fill(name)
  await search.press('Enter')
  await expect(place.getByRole('button', { name: 'Убрать метку ' + name })).toBeVisible()
  await page.keyboard.press('Escape')
}
/** Runs a command on a task as another device would: the window sees only the result. */
const elsewhere = (command, title) =>
  page.evaluate(
    async ([command, title]) => {
      const { steady } = window
      const { scope } = await steady.getAccountContext()
      const items = await new Promise((resolve) => {
        const lists = ['all', 'deleted'].map(
          (list) =>
            new Promise((found) => {
              const stop = steady.watchTaskList(scope, list, '2026-12-23', (items) => {
                if (items === null) return
                setTimeout(() => stop())
                found(items)
              })
            }),
        )
        void Promise.all(lists).then((found) => resolve(found.flat()))
      })
      const { taskId } = items.find((item) => item.title === title)
      await steady[command](scope, taskId)
    },
    [command, title],
  )

try {
  await open()
  await link('Входящие').click()
  await quickAdd('Макет')
  // Enter adds a title and leaves the field for the next one, however fast it comes.
  await row('Макет').click()
  await next().focus()
  await page.keyboard.type('Черновик')
  await page.keyboard.press('Enter')
  await page.keyboard.type('Ревью')
  await page.keyboard.press('Enter')
  await expect(opener('Ревью')).toBeVisible()
  await expect(opener('Черновик')).toBeVisible()
  await expect(next()).toBeFocused()
  await expect(next()).toHaveValue('')
  await expect(section()).toContainText('0/2')
  await expect(rowOf('Макет')).toContainText('0/2')
  // Only the task counts.
  await expect(count('Входящие')).toHaveText('1')

  // The arrow shows them, by the keyboard too; each is marked apart from its task.
  await expect(under('Макет')).toHaveCount(0)
  await arrow('Макет').focus()
  await page.keyboard.press('Enter')
  await expect(arrow('Макет')).toHaveAttribute('aria-expanded', 'true')
  await expect(shownUnder('Макет')).toHaveText(['Черновик', 'Ревью'])
  await check('Черновик', under('Макет')).click()
  await expect(rowOf('Макет')).toContainText('1/2')
  await expect(section()).toContainText('1/2')
  await expect(check('Макет')).not.toBeChecked()

  // The opened task is written before the file is locked.
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const { scope } = await window.steady.getAccountContext()
        return (await window.steady.readViewState(scope)).expanded.length
      }),
    )
    .toBe(1)

  // A title that cannot be written stays with the reason, and leaving the field tries again.
  await whileLocked(guestFile, async () => {
    await next().fill('Отправить')
    await next().press('Enter')
    await expect(alert(section())).toHaveText('Не удалось добавить подзадачу. Повторите попытку.', {
      timeout: 40_000,
    })
    await expect(next()).toHaveValue('Отправить')
  })
  await line().focus()
  await expect(next()).toHaveValue('')
  await expect(shownUnder('Макет')).toHaveText(['Черновик', 'Ревью', 'Отправить'])

  // Its details: the path, what the task gives it, its own labels and note, and no priority.
  await opener('Ревью').click()
  await expect(path()).toHaveText('МакетРевью')
  const inherited = () => childDetails().getByRole('region', { name: 'Как у родителя' })
  await expect(inherited()).toBeFocused()
  await expect(inherited()).toContainText('Без даты')
  await expect(inherited()).toContainText('Входящие')
  for (const name of [/^Приоритет/, /^Расписание/, /^Проект/])
    await expect(childDetails().getByRole('button', { name })).toHaveCount(0)
  await expect(next(childDetails())).toHaveCount(0)
  await giveLabel(childDetails(), 'важное')
  await note(childDetails()).click()
  await page.keyboard.type('Позвать Анну')
  await expect(childDetails().getByText('Сохранено')).toBeVisible()
  const title = childDetails().getByRole('textbox', { name: 'Название подзадачи' })
  await title.fill('Ревью с командой')
  await title.press('Enter')
  await expect(shownUnder('Макет')).toHaveText(['Черновик', 'Ревью с командой', 'Отправить'])
  await expect(under('Макет').locator('.task-label')).toHaveText(['важное'])
  // Back to the task by the path: neither its labels nor its note changed.
  await path().getByRole('button', { name: 'Макет' }).click()
  await expect(note(details())).toHaveText('')
  await expect(details().getByRole('button', { name: /^Убрать метку/ })).toHaveCount(0)
  // Another day of the task is the one of its subtasks.
  await details()
    .getByRole('button', { name: /^Расписание: / })
    .click()
  await page.getByRole('button', { name: 'Сегодня', exact: true }).last().click()
  await page.getByRole('button', { name: 'Готово' }).click()
  await opener('Ревью с командой').click()
  await expect(inherited()).toContainText('Сегодня')

  // A restart keeps what is open, what is marked and what is written.
  await app.close()
  await open()
  await expect(path()).toHaveText('МакетРевью с командой')
  await expect(note(childDetails())).toHaveText('Позвать Анну')
  await expect(arrow('Макет')).toHaveAttribute('aria-expanded', 'true')
  await expect(check('Черновик', under('Макет'))).toBeChecked()

  // A filter that keeps the subtask alone shows its task as context, which takes no mark.
  await main()
    .getByRole('button', { name: /^Фильтр по меткам/ })
    .click()
  await page.getByRole('menuitemcheckbox', { name: '#важное' }).click()
  await page.keyboard.press('Escape')
  await expect(shownUnder('Макет')).toHaveText(['Ревью с командой'])
  await expect(check('Макет')).toBeDisabled()
  await expect(arrow('Макет')).toBeDisabled()
  await expect(rowOf('Макет')).toContainText('1/3')
  await expect(main().getByText('0 задач')).toBeVisible()
  await link('Входящие').click()

  // A done task stays while a subtask is open, and goes to «Выполненные» with the last one.
  await check('Макет').click()
  await expect(check('Макет')).toBeChecked()
  await expect(arrow('Макет')).toBeDisabled()
  await expect(count('Входящие')).toHaveText('1')
  await check('Ревью с командой', under('Макет')).click()
  await expect(rowOf('Макет')).toContainText('2/3')
  await check('Отправить', under('Макет')).click()
  await expect(rowOf('Макет')).toHaveCount(0)
  await link('Выполненные').click()
  await expect(rowOf('Макет')).toContainText('3/3')
  await check('Макет').click()
  await link('Входящие').click()
  await expect(check('Макет')).not.toBeChecked()

  // A deleted subtask goes to «Удалённые» with its path, and «Отменить» brings it back.
  await row('Макет').click()
  await opener('Отправить').click()
  await childDetails().getByRole('button', { name: 'Удалить подзадачу' }).click()
  await expect(notice()).toContainText('Подзадача перемещена в «Удалённые»')
  await expect(details()).toBeVisible()
  await expect(section()).toContainText('2/2')
  await undo().click()
  await expect(section()).toContainText('3/3')
  await opener('Отправить').click()
  await childDetails().getByRole('button', { name: 'Удалить подзадачу' }).click()
  await expect(section()).toContainText('2/2')
  // Its task takes the others along; without it the first one does not come back.
  await details().getByRole('button', { name: 'Удалить задачу' }).click()
  await expect(rowOf('Макет')).toHaveCount(0)
  await link('Удалённые').click()
  await expect(row('Макет')).toBeVisible()
  await expect(row('Макет › Отправить')).toBeVisible()
  const restore = (title) =>
    main().getByRole('button', { name: 'Восстановить: ' + title, exact: true })
  await expect(restore('Макет › Отправить')).toBeDisabled()
  await row('Макет › Отправить').click()
  await expect(
    childDetails().getByText('Сначала восстановите задачу «Макет».', { exact: true }),
  ).toBeVisible()
  await restore('Макет').click()
  await expect(row('Макет')).toHaveCount(0)
  await expect(restore('Макет › Отправить')).toBeEnabled()
  await link('Входящие').click()
  await expect(rowOf('Макет')).toContainText('2/2')

  // A title that a deletion on another device met stays to be read, and is added after the undo.
  await row('Макет').click()
  await next().focus()
  await page.keyboard.type('Поздний шаг')
  await elsewhere('deleteTask', 'Макет')
  await expect(next()).toHaveValue('Поздний шаг')
  await expect(alert(section())).toHaveText('Задача удалена на другом устройстве.')
  await elsewhere('restoreTask', 'Макет')
  await expect(alert(section())).toHaveCount(0)
  await next().press('Enter')
  await expect(opener('Поздний шаг')).toBeVisible()

  // The form: subtasks before the task exists, each with its labels and note. The draft with them
  // and with the title still typed outlives a restart.
  await page.keyboard.press('Meta+n')
  await form().getByLabel('Название', { exact: true }).fill('Релиз')
  await addSubtask('Список изменений', form())
  await addSubtask('Лишний шаг', form())
  await form().getByRole('button', { name: 'Убрать подзадачу Лишний шаг' }).click()
  await form().getByRole('button', { name: 'Список изменений', exact: true }).click()
  const step = () => form().getByRole('group', { name: 'Подзадача Список изменений' })
  await giveLabel(step(), 'важное')
  await note(step(), 'Заметка подзадачи').click()
  await page.keyboard.type('Для всех')
  await next(form()).fill('Письмо')
  await app.quit()
  await app.quitted
  await open()
  await page.keyboard.press('Meta+n')
  await expect(next(form())).toHaveValue('Письмо')
  await form().getByRole('button', { name: 'Список изменений', exact: true }).click()
  await expect(note(step(), 'Заметка подзадачи')).toHaveText('Для всех')
  await form().getByRole('button', { name: 'Создать задачу' }).click()
  await expect(section()).toContainText('0/2')
  await expect(opener('Письмо')).toBeVisible()
  // «Отменить» leaves nothing of them, nor of one added since with what is typed in its note.
  await addSubtask('Ещё шаг', details())
  await opener('Ещё шаг').click()
  await note(childDetails()).click()
  await page.keyboard.type('Не сохранять')
  await undo().click()
  await expect(rowOf('Релиз')).toHaveCount(0)
  await expect(childDetails()).toHaveCount(0)
  await expect(page.getByText('Не сохранено')).toHaveCount(0)
  await link('Удалённые').click()
  await expect(main().getByText('Релиз')).toHaveCount(0)

  // Long titles fit the row, the details and the path.
  await link('Входящие').click()
  await row('Макет').click()
  const long = 'Оченьдлинноеслово'.repeat(12)
  await addSubtask(long, details())
  await opener(long).click()
  await expect(shownUnder('Макет').last()).toHaveText(long)
  for (const place of [main(), path(), childDetails()]) expect(await fitsWidth(place)).toBe(true)
  await page.setViewportSize({ width: 760, height: 700 })
  await expect(path()).toBeVisible()
  for (const place of [path(), childDetails()]) expect(await fitsWidth(place)).toBe(true)
  await app.quit()
  await app.quitted
  console.log(
    'Steady.app added subtasks in the details and in the form, marked them apart from their task, kept what was typed for them, deleted and restored them with their task and without it, and left nothing of them after an undo.',
  )
} finally {
  await app?.close()
  services.close()
  await rm(scratch, { recursive: true, force: true })
}
