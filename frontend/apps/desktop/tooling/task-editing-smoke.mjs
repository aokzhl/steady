// The title and the priority in the details (#151) and «Новая задача» with its draft (#152) of
// the guest in the packaged app. Run by `run-smoke.mjs`.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { fitsWidth, unavailableServices, whileLocked } from './guest-fixtures.mjs'
import { clickToQuit, openPackagedApp } from './packaged-app.mjs'
import { localToday, storedItems } from './stored-space.mjs'

const scratch = await mkdtemp(join(tmpdir(), 'steady-task-editing-'))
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
  // The window takes ⌘N once the place the user left is restored.
  await expect(addButton()).toBeVisible()
}

const row = (title) => page.getByRole('button', { name: title, exact: true })
/** Selects the task and waits for its details: until then the title field is of the last one. */
async function openDetails(title) {
  await row(title).click()
  await expect(titleField()).toHaveValue(title)
}
const link = (list) =>
  page.getByRole('navigation', { name: 'Списки' }).getByRole('button', { name: list, exact: true })
const heading = () => page.getByRole('heading', { level: 1 })
const alert = () => page.getByRole('alert')
const details = () => page.getByRole('complementary', { name: 'Детали задачи' })
const titleField = () => details().getByRole('textbox', { name: 'Название задачи' })
const flag = () => page.getByRole('button', { name: /^Приоритет: / })
const chip = () => page.getByRole('button', { name: /^Расписание: / })
const form = () => page.getByRole('complementary', { name: 'Новая задача' })
const newTitle = () => form().getByRole('textbox', { name: 'Название' })
const create = () => form().getByRole('button', { name: 'Создать задачу' })
const question = () => page.getByRole('dialog', { name: 'Удалить черновик?' })
const addButton = () => page.getByRole('main').getByRole('button', { name: 'Новая задача' })
const newTask = () => page.keyboard.press('Meta+n')

/** The items of a list as the package gives them, by what editing must not change too. */
const listed = (list) => storedItems(page, list, localToday())
const savedDraft = () =>
  page.evaluate(async () => {
    const { scope } = await window.steady.getAccountContext()
    return window.steady.readDraft(scope)
  })
async function quickAdd(title) {
  const line = page.getByRole('textbox', { name: 'Новая задача' })
  await line.fill(title)
  await line.press('Enter')
  await expect(line).toHaveValue('')
}

try {
  await open()
  const first = 'Позвонить врачу'
  const second = 'Купить хлеб'
  await quickAdd(first)
  await quickAdd(second)
  const [before] = await listed('today')
  expect(before).toMatchObject({ title: first, priority: null })

  // The keyboard goes from the row to the chip, the flag and the title of the details.
  await row(first).press('Enter')
  await expect(chip()).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(flag()).toBeFocused()
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Shift+Tab')
  await expect(titleField()).toBeFocused()
  await expect(titleField()).toHaveValue(first)

  // Escape gives an edit up, Enter and leaving the field save it.
  await titleField().fill('Не то название')
  await titleField().press('Escape')
  await expect(titleField()).toHaveValue(first)
  await expect(titleField()).toBeFocused()
  await titleField().fill('  Позвонить врачу утром ')
  await titleField().press('Enter')
  await expect(row('Позвонить врачу утром')).toBeVisible()
  await expect(titleField()).toHaveValue('Позвонить врачу утром')
  await titleField().fill('Позвонить врачу вечером')
  await page.keyboard.press('Tab')
  await expect(row('Позвонить врачу вечером')).toBeVisible()

  // A title that is not valid stays in the field with the reason, and the user with it.
  await titleField().fill('   ')
  await titleField().press('Enter')
  await expect(alert()).toHaveText('Введите название задачи.')
  await expect(titleField()).toHaveValue('   ')
  await row(second).click()
  await expect(titleField()).toBeFocused()
  await expect(titleField()).toHaveValue('   ')
  await link('Завтра').click()
  await newTask()
  await expect(titleField()).toBeFocused()
  await expect(heading()).toHaveText('Сегодня')
  await titleField().fill('я'.repeat(501))
  await titleField().press('Enter')
  await expect(alert()).toHaveText('Сократите название до 500 символов. Сейчас 501.')
  await page.getByRole('button', { name: 'Отменить правку' }).click()
  await expect(titleField()).toHaveValue('Позвонить врачу вечером')
  await expect(alert()).toHaveCount(0)

  // A failed write keeps the text for a retry.
  const evening = 'Позвонить врачу в 18:00'
  await whileLocked(guestFile, async () => {
    await titleField().fill(evening)
    await titleField().press('Enter')
    await expect(alert()).toHaveText('Не удалось сохранить название. Повторите попытку.')
    await expect(row('Позвонить врачу вечером')).toBeVisible()
  })
  await page.getByRole('button', { name: 'Повторить' }).click()
  await expect(row(evening)).toBeVisible()
  await expect(alert()).toHaveCount(0)
  // Choosing another task saves the edit first.
  await titleField().fill('Позвонить врачу')
  await row(second).click()
  await expect(titleField()).toHaveValue(second)
  await expect(row(first)).toBeVisible()

  // What is typed on while Enter saves is not lost with the choice of another task.
  await openDetails(first)
  await titleField().fill('Позвонить врачу по')
  await titleField().press('End')
  await titleField().evaluate((field, next) => {
    const type = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set
    // In one go, before the first write can end.
    field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    type.call(field, 'Позвонить врачу позже')
    field.dispatchEvent(new Event('input', { bubbles: true }))
    const rows = [...document.querySelectorAll('.task-open')]
    rows.find((row) => row.querySelector('.task-title').textContent === next).click()
  }, second)
  await expect(titleField()).toHaveValue(second)
  await expect(row('Позвонить врачу позже')).toBeVisible()
  await openDetails('Позвонить врачу позже')
  await titleField().fill(first)
  await titleField().press('Enter')
  await expect(row(first)).toBeVisible()

  // The menu of the six priorities: arrows and Escape, and the focus back on the flag.
  await row(first).click()
  await expect(titleField()).toHaveValue(first)
  await expect(flag()).toHaveAccessibleName('Приоритет: Без приоритета')
  await flag().press('Enter')
  const priorities = page.getByRole('menuitemradio')
  await expect(priorities).toHaveText([
    'Без приоритета',
    'Самый высокий',
    'Высокий',
    'Средний',
    'Низкий',
    'Самый низкий',
  ])
  await expect(priorities.first()).toBeChecked()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toBeHidden()
  await expect(flag()).toBeFocused()
  await expect(details()).toBeVisible()
  await flag().press('Enter')
  await expect(priorities.first()).toBeFocused()
  await page.keyboard.press('ArrowDown')
  await expect(priorities.nth(1)).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(flag()).toHaveAccessibleName('Приоритет: Самый высокий')
  await expect(flag()).toBeFocused()
  await expect(row(first)).toHaveAccessibleDescription('Сегодня Приоритет: Самый высокий')
  await expect(row(second)).toHaveAccessibleDescription('Сегодня')
  await whileLocked(guestFile, async () => {
    await flag().press('Enter')
    await page.getByRole('menuitemradio', { name: 'Самый низкий' }).press('Enter')
    await expect(alert()).toHaveText('Не удалось сохранить приоритет. Повторите попытку.')
    await expect(flag()).toHaveAccessibleName('Приоритет: Самый высокий')
  })
  for (const priority of ['Самый низкий', 'Самый высокий']) {
    await flag().press('Enter')
    await page.getByRole('menuitemradio', { name: priority }).press('Enter')
    await expect(flag()).toHaveAccessibleName('Приоритет: ' + priority)
    await expect(alert()).toHaveCount(0)
  }
  await expect(page.locator('.task-title')).toHaveText([first, second])

  // The longest title keeps its row and details in place.
  const long = 'Очень длинное название '.repeat(25).slice(0, 499) + 'я'
  await openDetails(second)
  await titleField().fill(long)
  await titleField().press('Enter')
  await expect(row(long)).toBeVisible()
  expect(await fitsWidth(page.getByRole('region', { name: 'Задачи на сегодня' }))).toBe(true)
  expect(await fitsWidth(details())).toBe(true)
  await titleField().fill(second)
  await titleField().press('Enter')
  await expect(row(second)).toBeVisible()

  // In a narrow window the details replace the list and return to the same row.
  await page.setViewportSize({ width: 900, height: 800 })
  if (await details().isVisible()) await details().getByRole('button', { name: 'Назад' }).click()
  await row(first).press('Enter')
  await expect(row(second)).toBeHidden()
  await titleField().fill('')
  await details().getByRole('button', { name: 'Назад' }).click()
  await expect(titleField()).toBeFocused()
  await expect(alert()).toHaveText('Введите название задачи.')
  await titleField().press('Escape')
  await titleField().press('Escape')
  await expect(row(first)).toBeFocused()
  await page.setViewportSize({ width: 1280, height: 820 })

  // An edit is not lost with its task: marked elsewhere, it leaves «Входящие» only after it.
  await link('Входящие').click()
  await openDetails(first)
  await titleField().fill('')
  await page.evaluate(async (id) => {
    const { scope } = await window.steady.getAccountContext()
    await window.steady.setTaskCompleted(scope, id, true)
  }, before.id)
  await expect(row(first)).toHaveCount(0)
  await expect(titleField()).toHaveValue('')
  await titleField().fill(first + '!')
  await titleField().press('Enter')
  await expect(titleField()).toHaveValue(second)
  await page.evaluate(async (id) => {
    const { scope } = await window.steady.getAccountContext()
    await window.steady.setTaskCompleted(scope, id, false)
  }, before.id)
  await link('Сегодня').click()

  // A restart keeps the title and the priority, and nothing else of the task changed.
  await app.close()
  await open()
  await expect(row(first + '!')).toHaveAccessibleDescription('Сегодня Приоритет: Самый высокий')
  await expect
    .poll(async () => (await listed('today'))[0])
    .toEqual({ ...before, title: first + '!', priority: 'highest' })

  // ⌘N opens the form with the focus in the title. An untouched one keeps no draft.
  await newTask()
  await expect(newTitle()).toBeFocused()
  await expect(create()).toBeDisabled()
  await expect(form().getByRole('button', { name: 'Удалить черновик' })).toBeDisabled()
  await expect(chip()).toHaveAccessibleName('Расписание: Сегодня')
  // Until something is entered, ⌘N gives the open form the day of the list the user is in now.
  for (const list of ['Завтра', 'Сегодня']) {
    await link(list).click()
    await expect(heading()).toHaveText(list)
    await newTask()
    await expect(chip()).toHaveAccessibleName('Расписание: ' + list)
    await expect(newTitle()).toBeFocused()
  }
  await newTitle().press('Escape')
  await expect(form()).toBeHidden()
  await expect(details()).toBeVisible()
  await expect(page.locator('.task-open[aria-current=true]')).toBeFocused()
  await expect.poll(() => savedDraft()).toBeNull()

  // The draft survives closing, choosing a task and a restart, which does not open the form.
  await link('Завтра').click()
  await expect(heading()).toHaveText('Завтра')
  await addButton().click()
  await expect(newTitle()).toBeFocused()
  await expect(chip()).toHaveAccessibleName('Расписание: Завтра')
  await newTitle().fill('Купить подарок')
  await flag().press('Enter')
  await page.getByRole('menuitemradio', { name: 'Высокий', exact: true }).press('Enter')
  await chip().click()
  await page.getByRole('button', { name: /^Время/ }).click()
  await page.getByLabel('Плановое время').fill('09:30')
  await page.getByRole('button', { name: 'Готово' }).click()
  await expect(chip()).toHaveAccessibleName('Расписание: Завтра · 09:30')
  // ⌘N in the open form only moves the focus, also from the Russian layout.
  await page.evaluate(() =>
    document.activeElement.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'т', code: 'KeyN', metaKey: true, bubbles: true }),
    ),
  )
  await expect(newTitle()).toBeFocused()
  // What is entered keeps its day, whatever list ⌘N is pressed in.
  await link('Сегодня').click()
  await newTask()
  await expect(newTitle()).toBeFocused()
  await expect(newTitle()).toHaveValue('Купить подарок')
  await expect(chip()).toHaveAccessibleName('Расписание: Завтра · 09:30')
  await link('Завтра').click()
  await form().getByRole('button', { name: 'Закрыть', exact: true }).click()
  await expect(form()).toBeHidden()
  await expect(heading()).toHaveText('Завтра')
  await expect.poll(() => listed('tomorrow')).toEqual([])
  await link('Сегодня').click()
  await newTask()
  // The draft keeps its own day in another list.
  await expect(chip()).toHaveAccessibleName('Расписание: Завтра · 09:30')
  await row(second).click()
  await expect(form()).toBeHidden()
  await expect(titleField()).toHaveValue(second)
  await app.close()
  await open()
  await expect(row(second)).toBeVisible()
  await expect(form()).toHaveCount(0)
  await newTask()
  await expect(newTitle()).toHaveValue('Купить подарок')
  await expect(flag()).toHaveAccessibleName('Приоритет: Высокий')
  await expect(chip()).toHaveAccessibleName('Расписание: Завтра · 09:30')

  // An open dialog keeps ⌘N to itself. Deleting the draft asks, and a refusal keeps the input.
  await form().getByRole('button', { name: 'Удалить черновик' }).click()
  await newTask()
  await expect(question()).toBeVisible()
  await question().getByRole('button', { name: 'Оставить' }).click()
  await expect(newTitle()).toHaveValue('Купить подарок')
  await expect.poll(() => savedDraft()).toMatchObject({ title: 'Купить подарок', priority: 'high' })

  // Without a write the draft stays, also after the form is closed, and leaving the app asks.
  await whileLocked(guestFile, async () => {
    await newTitle().fill('Купить подарок маме')
    await expect(alert()).toHaveText('Не сохранено')
    await create().click()
    await expect(alert()).toHaveText('Не сохранено')
    await form().getByRole('button', { name: 'Закрыть', exact: true }).click()
    await newTask()
    await expect(newTitle()).toHaveValue('Купить подарок маме')
    app.quit()
    const leave = page.getByRole('dialog', { name: 'Ввод не сохранён' })
    await expect(leave).toBeVisible()
    await leave.getByRole('button', { name: 'Повторить' }).click()
    await expect(leave.getByRole('button', { name: 'Повторить' })).toBeEnabled()
    await leave.getByRole('button', { name: 'Остаться' }).click()
    await expect(leave).toBeHidden()
    await expect(newTitle()).toHaveValue('Купить подарок маме')
  })
  await form().getByRole('button', { name: 'Повторить' }).click()
  await expect(alert()).toHaveCount(0)
  expect((await savedDraft()).title).toBe('Купить подарок маме')
  // Electron takes one quit signal of a run, so the next quit gets a run of its own.
  await app.close()
  await open()
  await newTask()
  await whileLocked(guestFile, async () => {
    await newTitle().fill('Не сохранится')
    await expect(alert()).toHaveText('Не сохранено')
    // The page hangs for a while: the system asks in its place, until it can ask by itself.
    await page.evaluate(
      () =>
        void setTimeout(() => {
          const until = Date.now() + 7000
          while (Date.now() < until);
        }),
    )
    await new Promise((resolve) => setTimeout(resolve, 200))
    app.quit()
    await expect
      .poll(() => app.log.some((line) => line.includes('Steady asks in place of its page')), {
        timeout: 15_000,
      })
      .toBe(true)
    await clickToQuit(page.getByRole('dialog').getByRole('button', { name: 'Не сохранять' }))
    await app.quitted
  })
  await app.close()
  await open()
  await newTask()
  await expect(newTitle()).toHaveValue('Купить подарок маме')
  // Input that can be saved when the user quits is saved without a question.
  await newTitle().fill('Купить подарок папе')
  app.quit()
  await app.quitted
  await app.close()
  await open()
  await newTask()
  await expect(newTitle()).toHaveValue('Купить подарок папе')

  // A draft that cannot be read says so and opens once the file can be read again.
  await app.close()
  await whileLocked(guestFile, async () => {
    await open()
    await addButton().click()
    await expect(form().getByRole('alert')).toHaveText('Не удалось открыть черновик')
    await expect(newTitle()).toHaveCount(0)
  })
  await page.getByRole('main').getByRole('button', { name: 'Повторить' }).click()
  await expect(page.getByRole('main').getByRole('alert')).toHaveCount(0)
  await form().getByRole('button', { name: 'Повторить' }).click()
  await expect(newTitle()).toHaveValue('Купить подарок папе')
  await expect(newTitle()).toBeFocused()

  // A failure to create keeps the draft; Enter again creates exactly one task and opens it.
  await whileLocked(guestFile, async () => {
    await newTitle().press('Enter')
    await expect(alert()).toHaveText('Не удалось создать задачу. Повторите попытку.')
    await expect(newTitle()).toHaveValue('Купить подарок папе')
  })
  await newTitle().press('Enter')
  await expect(form()).toBeHidden()
  // Today does not show a task of tomorrow, so «Входящие» opens with it.
  await expect(heading()).toHaveText('Входящие')
  await expect(titleField()).toHaveValue('Купить подарок папе')
  await expect(row('Купить подарок папе')).toHaveAttribute('aria-current', 'true')
  await expect(row('Купить подарок папе')).toHaveAccessibleDescription(
    'Завтра, 09:30 Приоритет: Высокий',
  )
  await expect.poll(() => listed('tomorrow')).toHaveLength(1)
  await expect.poll(() => savedDraft()).toBeNull()

  // The next form is empty and takes the day of its list; deleting its draft clears it.
  await newTask()
  await expect(newTitle()).toHaveValue('')
  await expect(chip()).toHaveAccessibleName('Расписание: Без даты')
  await newTitle().fill('Передумал')
  await form().getByRole('button', { name: 'Удалить черновик' }).click()
  await question().getByRole('button', { name: 'Удалить' }).click()
  await expect(newTitle()).toHaveValue('')
  await expect(newTitle()).toBeFocused()
  await expect.poll(savedDraft).toBeNull()

  // In a narrow window the form replaces the list; «Назад» returns to the row selected before it.
  await page.setViewportSize({ width: 900, height: 800 })
  await expect(newTitle()).toBeVisible()
  await expect(row(second)).toBeHidden()
  await newTitle().fill('Разобрать полку')
  await form().getByRole('button', { name: 'Назад' }).click()
  await expect(form()).toBeHidden()
  await expect(row('Купить подарок папе')).toBeFocused()
  await link('Сегодня').click()
  await newTask()
  await expect(newTitle()).toHaveValue('Разобрать полку')
  await create().click()
  await expect(titleField()).toHaveValue('Разобрать полку')
  await expect(heading()).toBeHidden()
  await expect(chip()).toBeFocused()
  await details().getByRole('button', { name: 'Назад' }).click()
  await expect(heading()).toHaveText('Входящие')
  await expect(row('Разобрать полку')).toBeFocused()
  await page.setViewportSize({ width: 1280, height: 820 })

  // The flag keeps its column when the task is completed and has no ▶ anymore.
  await link('Сегодня').click()
  await openDetails(second)
  await flag().press('Enter')
  await page.getByRole('menuitemradio', { name: 'Средний' }).press('Enter')
  const mark = page.locator('.task-row', { has: row(second) }).locator('.task-flag')
  await expect(mark).toBeVisible()
  const { x } = await mark.boundingBox()
  await page.getByRole('checkbox', { name: 'Выполнено: ' + second }).check()
  await expect(page.locator('.task-row', { has: row(second) }).getByRole('button')).toHaveCount(1)
  expect((await mark.boundingBox()).x).toBe(x)

  // The quick add line counts a title as Focus does, 500 characters whatever they are.
  const line = page.getByRole('textbox', { name: 'Новая задача' })
  await line.fill('😀'.repeat(501))
  await line.press('Enter')
  await expect(alert()).toHaveText('Сократите название до 500 символов. Сейчас 501.')
  await line.fill('😀'.repeat(500))
  await expect(alert()).toHaveCount(0)
  await line.press('Enter')
  await expect(line).toHaveValue('')
  await expect(row('😀'.repeat(500))).toBeVisible()
  // The guest has nothing to send.
  expect(await page.evaluate(() => window.steady.readUnsentTaskChanges())).toBe(0)
  // The next title counts from the moment the line clears, before the window renders again: typed
  // and entered right then, it is added as well.
  const [third, fourth] = ['Полить цветы', 'Вынести мусор']
  await line.evaluate(
    (input, [title, next]) => {
      const { set } = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')
      const enter = (text) => {
        set.call(input, text)
        input.dispatchEvent(new Event('input', { bubbles: true }))
        input.form.requestSubmit()
      }
      return new Promise((resolve) => {
        input.form.addEventListener('reset', () => queueMicrotask(() => resolve(enter(next))), {
          once: true,
        })
        enter(title)
      })
    },
    [third, fourth],
  )
  await expect(row(third)).toBeVisible()
  await expect(row(fourth)).toBeVisible()
  await expect(line).toHaveValue('')
  await expect(alert()).toHaveCount(0)
  console.log(
    'Packaged Steady.app edited the title and the priority of a guest task and created tasks from the draft of «Новая задача».',
  )
} finally {
  await app?.close()
  services.close()
  await rm(scratch, { recursive: true, force: true })
}
