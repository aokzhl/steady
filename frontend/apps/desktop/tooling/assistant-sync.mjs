// The Assistant of an account (#334) in the packaged app on the stand: real sso, Focus and the service, which
// answers with its scripted model. Run by `task-sync-smoke.mjs`.
import { expect } from '@playwright/test'
import { focusSql, today } from './sync-stand.mjs'

const phrase =
  'Завтра врач в 10, к среде собрать документы: паспорт и справка, по понедельникам зал'
const panel = (page) => page.getByRole('complementary', { name: 'Ассистент' })
/** The button waits for the account; ⌘J would do nothing before it is open. */
const openAssistant = (page) =>
  page.getByRole('button', { name: 'Ассистент', exact: true }).first().click()
const card = (page) => panel(page).getByRole('region', { name: 'Новые задачи' })

const dayAfter = (count) =>
  new Date(Date.parse(today + 'T00:00:00Z') + count * 86_400_000).toISOString().slice(0, 10)
/** What Focus holds for the task `title` that nobody has deleted: its day, its time and its repeat. */
const inFocus = (title) =>
  focusSql(`SELECT concat_ws(' ', t.owner_id, o.scheduled_on, o.planned_time, t.recurrence)
    FROM tasks t LEFT JOIN task_occurrences o ON o.task_id = t.id WHERE t.title = '${title}'`)
const eventually = (read) => expect.poll(read, { timeout: 30_000 })

/** `openToday('online')` opens the app signed in to A after closing the one before. */
export async function checkAssistant({ openToday, accountA }) {
  let page = await openToday('online')
  await openAssistant(page)
  // The stand has let the account into the beta, and the consent is asked of everybody (#335).
  await panel(page).getByRole('button', { name: 'Разрешить' }).click()
  // The first example of the empty chat.
  await panel(page).getByRole('button', { name: phrase }).click()
  // The first reply of the service writes its words one after another and proposes the tasks after the last
  // one: on a slow machine in CI it was two words short of that after 5 seconds.
  await expect(card(page).getByRole('button', { name: 'Добавить 3' })).toBeEnabled({
    timeout: 30_000,
  })
  await expect(card(page)).toContainText('Завтра, 10:00')
  expect(inFocus('Терапевт')).toBe('')
  await card(page).getByRole('textbox', { name: 'Название' }).first().fill('Терапевт')
  await card(page).getByRole('button', { name: 'Добавить 3' }).click()
  await expect(card(page)).toContainText('Добавлено: 3')
  // The service goes on once it has the decision.
  await expect(panel(page).locator('.assistant-text').last()).toHaveText('Готово.')
  await eventually(() => inFocus('Терапевт')).toBe(`${accountA.id} ${dayAfter(1)} 600`)
  await eventually(() => inFocus('Зал')).toContain('"kind":"days","days":[1]')
  await eventually(() => inFocus('Паспорт')).toContain(accountA.id)

  // The chat and the decision are there after a restart, and so is «Отменить», also for Focus.
  page = await openToday('online')
  await openAssistant(page)
  await expect(card(page)).toContainText('Добавлено: 3')
  await card(page).getByRole('button', { name: 'Отменить' }).click()
  await expect(card(page).getByRole('button', { name: 'Добавить 3' })).toBeEnabled()
  for (const title of ['Терапевт', 'Собрать документы', 'Паспорт', 'Зал'])
    await eventually(() => inFocus(title)).toBe('')
  return page
}
