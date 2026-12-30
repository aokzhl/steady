// A guest who signs in moves into the account (#192, #193) in the packaged app on the stand. Run by
// `task-sync-smoke.mjs`.
import { expect } from '@playwright/test'
import { guestImport, leaveGuestData } from './guest-fixtures.mjs'
import { completion, createTask, focusSql } from './sync-stand.mjs'

const main = (page) => page.getByRole('main')
const shelf = (page) => page.getByRole('region', { name: 'Активная сессия фокуса' })
const inShelf = (page, name) => shelf(page).getByRole('button', { name, exact: true })
const rail = (page, name) =>
  page.getByRole('navigation', { name: 'Разделы Steady' }).getByRole('button', { name })
const lines = (page) => guestImport(page).getByRole('listitem')
const eventually = (read) => expect.poll(read, { timeout: 60_000 })

async function start(page, title) {
  await main(page)
    .getByRole('button', { name: 'Инструменты времени: ' + title })
    .click()
  await page.getByRole('menuitem', { name: 'Секундомер', exact: true }).click()
  await expect(shelf(page)).toContainText(title)
  await expect(shelf(page).getByRole('timer')).not.toHaveText('00:00')
}

/** Runs with `openToday`, `signOut` and `accountA` of `task-sync-smoke.mjs`; ends signed in to A. */
export async function checkGuestImport({ openToday, signOut, accountA }) {
  const letter = 'Гостевое письмо'
  const reading = 'Гостевое чтение'
  let page = await openToday('online')
  await signOut(page)
  /** Signs in as a guest does and leaves the offer open. */
  async function signIn() {
    await page.getByRole('button', { name: 'Войти' }).click()
    const form = page.getByRole('dialog', { name: 'Вход в Steady' })
    await form.getByLabel('Email').fill(accountA.email)
    await form.getByLabel('Пароль').fill(accountA.password)
    await form.getByRole('button', { name: 'Войти' }).click()
    await expect(guestImport(page)).toContainText(accountA.email)
  }

  // A task with time, a series done today, and a session that is still on.
  await createTask(page, letter)
  await start(page, letter)
  await inShelf(page, 'Стоп').click()
  await expect(shelf(page)).toHaveCount(0)
  await main(page).getByRole('button', { name: 'Новая задача', exact: true }).click()
  const form = page.getByRole('complementary', { name: 'Новая задача' })
  await form.getByLabel('Название', { exact: true }).fill(reading)
  await form.getByRole('button', { name: /^Расписание: / }).click()
  const schedule = page.getByRole('dialog', { name: 'Расписание' })
  await schedule.getByRole('button', { name: /^Повтор / }).click()
  await schedule.getByRole('button', { name: /^Правило повторения: / }).click()
  await page.getByRole('menuitemradio', { name: 'Каждый день', exact: true }).click()
  await schedule.getByRole('button', { name: 'Готово', exact: true }).click()
  await form.getByRole('button', { name: 'Создать задачу' }).click()
  await completion(page, reading).click()
  await expect(completion(page, reading)).toBeChecked()
  await start(page, letter)

  // Left with the guest nothing goes anywhere, and the next sign-in offers it again.
  await signIn()
  await expect(lines(page).filter({ hasText: 'Результаты' })).toHaveText('Результаты 1 результат')
  await leaveGuestData(page)
  await expect(completion(page, letter)).toHaveCount(0)
  expect(focusSql(`SELECT count(*) FROM tasks WHERE title LIKE 'Гостевое%'`)).toBe('0')
  await signOut(page)
  await expect(completion(page, letter)).toBeVisible()
  // The file of the guest was closed and opened again: the mark is saved, not only shown.
  await expect(completion(page, reading)).toBeChecked()
  await signIn()
  await guestImport(page).getByRole('button', { name: 'Перенести', exact: true }).click()
  await expect(guestImport(page)).toHaveCount(0, { timeout: 30_000 })
  // Another list would show the next day of the series, which is not done.
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Сегодня')
  await expect(completion(page, letter)).not.toBeChecked()
  await expect(completion(page, reading)).toBeChecked()
  // The session stays with the guest.
  await expect(shelf(page)).toHaveCount(0)
  await eventually(() =>
    focusSql(`SELECT string_agg(t.title || ' ' || o.completed, ', ' ORDER BY t.title)
      FROM tasks t JOIN task_occurrences o ON o.task_id = t.id
      WHERE t.title LIKE 'Гостевое%' AND t.owner_id = '${accountA.id}' AND o.owner_id = t.owner_id`),
  ).toBe(`${letter} false, ${reading} true`)
  await eventually(() =>
    focusSql(`SELECT count(*) FROM time_tool_results r JOIN tasks t ON t.id = r.task_id
      WHERE t.title = '${letter}' AND r.owner_id = '${accountA.id}'`),
  ).toBe('1')
  await eventually(() => page.evaluate(() => window.steady.readUnsentTaskChanges())).toBe(0)

  // The guest has nothing of it any more but the session, whose time is of no task now.
  await signOut(page)
  await expect(completion(page, letter)).toHaveCount(0)
  await expect(completion(page, reading)).toHaveCount(0)
  await expect(shelf(page)).toContainText(letter)
  await inShelf(page, 'Стоп').click()
  await expect(shelf(page)).toHaveCount(0)
  await rail(page, 'Фокус').click()
  await expect(
    main(page).getByRole('region', { name: 'Последние записи' }).getByRole('listitem'),
  ).toHaveText([new RegExp('^' + letter)])
  await rail(page, 'Задачи').click()
  await signIn()
  await expect(lines(page)).toHaveText(['Результаты 1 результат'])
  await leaveGuestData(page)
  // The account has everything after a restart too.
  page = await openToday('offline')
  await expect(completion(page, letter)).not.toBeChecked()
  await expect(completion(page, reading)).toBeChecked()
}
