// The search of the notes (#341) in the packaged app on the stand: a note goes from Steady.app over PowerSync and
// Focus to the index of the Assistant, is found by its meaning and only by its account. Run by `task-sync-smoke.mjs`.
import { expect } from '@playwright/test'
import { assistantSql, env, replyTime, signInToday } from './sync-stand.mjs'

const question = 'Где я писал про страховку машины?'
const title = 'Документы'
const note = 'Купить масло\nПолис ОСАГО до 12 декабря'
const panel = (page) => page.getByRole('complementary', { name: 'Ассистент' })
const found = (page) => panel(page).getByRole('region', { name: 'Найденные заметки' })
const answer = (page) => panel(page).locator('.assistant-text').last()
const openAssistant = (page) =>
  page.getByRole('button', { name: 'Ассистент', exact: true }).first().click()

/** Consents if the account has not yet. */
async function allow(page) {
  await openAssistant(page)
  const field = panel(page).getByRole('textbox', { name: 'Сообщение Ассистенту' })
  const consent = panel(page).getByRole('button', { name: 'Разрешить' })
  await expect(field.or(consent)).toBeVisible()
  if (await consent.isVisible()) await consent.click()
  await expect(field).toBeEnabled()
}
/** How many parts of the note the index can compare by their meaning. */
const indexed = () =>
  assistantSql(`SELECT count(*) FROM text_parts JOIN indexed_texts USING (index_id, task_id)
    WHERE title = '${title}' AND text = '${note}' AND vector IS NOT NULL`)
/** Asks in a chat of its own. */
async function ask(page) {
  await panel(page).getByRole('button', { name: 'Новый чат' }).click()
  const field = panel(page).getByRole('textbox', { name: 'Сообщение Ассистенту' })
  await field.fill(question)
  await field.press('Enter')
  await expect(answer(page)).toHaveText(
    /^(Про страховку есть заметка|Такой заметки не нашёл)\.\s*$/,
    { timeout: replyTime },
  )
  await expect(field).toBeEnabled()
}

export async function checkNotes({ openToday, signOut, signIn }) {
  const page = await openToday('online')
  await allow(page)
  await page.evaluate(
    async ([title, note]) => {
      const { scope } = await window.steady.getAccountContext()
      const { taskId } = await window.steady.createTask(scope, { title, day: null })
      await window.steady.setTaskNote(scope, taskId, note)
    },
    [title, note],
  )
  // It goes over Focus. Asked before, the Assistant finds another note about a policy, and each reply takes long.
  await expect.poll(indexed, { timeout: 60_000 }).toBe('1')
  await ask(page)
  await expect(answer(page)).toHaveText('Про страховку есть заметка.')
  // Its card comes after the last word.
  await expect(found(page)).toContainText('Полис ОСАГО до 12 декабря', { timeout: replyTime })
  await expect(found(page).locator('mark')).toHaveText('Полис ОСАГО')
  await found(page)
    .getByRole('button', { name: `Заметка задачи «${title}»` })
    .click()
  const details = page.getByRole('complementary', { name: 'Детали задачи' })
  await expect(details.getByRole('textbox', { name: 'Название' })).toHaveValue(title)

  await signOut(page)
  await signInToday(page, env('STEADY_TEST_EMAIL_B'), env('STEADY_TEST_PASSWORD_B'))
  await allow(page)
  await ask(page)
  await expect(answer(page)).toHaveText('Такой заметки не нашёл.')
  await expect(found(page)).toHaveCount(0)
  await signOut(page)
  await signIn(page)
  // Opening the note took the account to «Все задачи», and a sign-in returns there. The scenarios after this
  // one look for their tasks in Today: in «Все задачи» a series done today shows its next day.
  await page
    .getByRole('complementary', { name: 'Списки и проекты' })
    .getByRole('button', { name: 'Сегодня', exact: true })
    .click()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Сегодня')
  return page
}
