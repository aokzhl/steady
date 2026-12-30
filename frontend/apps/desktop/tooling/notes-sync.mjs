// The search of the notes (#341) in the packaged app on the stand: a note goes from Steady.app over PowerSync and
// Focus to the index of the Assistant, is found by its meaning and only by its account. Run by `task-sync-smoke.mjs`.
import { expect } from '@playwright/test'
import { env, replyTime, signInToday } from './sync-stand.mjs'

const question = 'Где я писал про страховку машины?'
const title = 'Документы'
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
/** Asks once more in a chat of its own. */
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
  await page.evaluate(async (title) => {
    const { scope } = await window.steady.getAccountContext()
    const { taskId } = await window.steady.createTask(scope, { title, day: null })
    await window.steady.setTaskNote(scope, taskId, 'Купить масло\nПолис ОСАГО до 12 декабря')
  }, title)
  // It goes over Focus, and the index takes a moment.
  await expect(async () => {
    await ask(page)
    await expect(answer(page)).toHaveText('Про страховку есть заметка.', { timeout: 1000 })
    // Its card comes after the last word. To ask again before that would only begin the wait anew.
    await expect(found(page)).toBeVisible({ timeout: replyTime })
    await expect(found(page)).toContainText('Полис ОСАГО до 12 декабря')
  }).toPass({ timeout: 60_000 })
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
