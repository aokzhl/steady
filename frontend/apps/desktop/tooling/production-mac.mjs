// A Mac with the packaged Steady.app, signed in to production, or to a stand, with the test account, for the checks of the Assistant
// there: assistant-production.mjs on two of them, and apps/mobile/tooling/assistant-phone.mjs on one and an iPhone.
// Without that account nothing starts: docs/assistant-production.md.
import { readFile, mkdtemp, rm } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { productionOrigins } from '../../../packages/native-session/model/production-origins.ts'
import { openPackagedApp } from './packaged-app.mjs'
import { localToday, storedItems } from './stored-space.mjs'

export { expect }

// The only one it ever signs in to: it deletes all tasks of the account.
export const email = 'assistant-check@steady.test'
const passwordFile = process.env.STEADY_CHECK_PASSWORD_FILE ?? join(homedir(), '.steady-check')
const origins = ['SSO', 'FOCUS', 'SYNC', 'ASSISTANT'].map((name) => `STEADY_${name}_ORIGIN`)
export const isStand = origins.some((name) => process.env[name])
const missing = origins.filter((name) => isStand && !process.env[name])
if (missing.length > 0) throw new Error('A stand needs ' + missing.join(', ') + ' too')
/** Where the service of the Assistant is. */
export const assistantOrigin = isStand
  ? process.env.STEADY_ASSISTANT_ORIGIN
  : productionOrigins.assistant
export const password = (await readFile(passwordFile, 'utf8')).trim()

export const today = localToday()
export const dayAfter = (count) =>
  new Date(Date.parse(today + 'T00:00:00Z') + count * 86_400_000).toISOString().slice(0, 10)
/** The model takes seconds, and so does a change on its way to the other device. */
export const slow = { timeout: 60_000 }
/** The app of each Mac by the folder with its files, in the order they were opened. */
export const macs = new Map()
export const say = (text) => console.log(new Date().toLocaleTimeString('ru') + '  ' + text)

/** Opens the app on the Mac whose files are in `scratch`. */
export async function startMac(scratch) {
  const app = await openPackagedApp(scratch, isStand ? process.env : {}, { production: !isStand })
  macs.set(scratch, app)
  const page = app.window
  page.setDefaultTimeout(20_000)
  await page.setViewportSize({ width: 1280, height: 820 })
  return page
}
/** A Mac with nothing on it, signed in to the account. */
export async function openMac() {
  const scratch = await mkdtemp(join(tmpdir(), 'steady-assistant-production-'))
  const page = await startMac(scratch)
  await page.getByRole('button', { name: 'Войти' }).click()
  const form = page.getByRole('dialog', { name: 'Вход в Steady' })
  await form.getByLabel('Email').fill(email)
  await form.getByLabel('Пароль').fill(password)
  await form.getByRole('button', { name: 'Войти' }).click()
  await expect(form).toBeHidden(slow)
  // Before that the account looks as if it had no tasks.
  await page.evaluate(async () => {
    const { scope } = await window.steady.getAccountContext()
    await new Promise((resolve) => {
      const stop = window.steady.watchFirstLoad(scope, (load) => {
        if (load !== 'loaded') return
        // It may tell at once, before `stop` is there.
        setTimeout(() => stop())
        resolve()
      })
    })
  })
  return page
}

export const panel = (page) => page.getByRole('complementary', { name: 'Ассистент' })
export const inPanel = (page, name) => panel(page).getByRole('button', { name, exact: true })
export const field = (page) => panel(page).getByRole('textbox', { name: 'Сообщение Ассистенту' })
export const card = (page, name) => panel(page).getByRole('region', { name, exact: true }).last()
export const openAssistant = (page) =>
  page.locator('.titlebar').getByRole('button', { name: 'Ассистент' }).click()
/** Calls the window's own bridge, as a change by hand would. */
export const bridge = (page, name, ...args) =>
  page.evaluate(
    async ([name, args]) => {
      const { scope } = await window.steady.getAccountContext()
      return window.steady[name](scope, ...args)
    },
    [name, args],
  )
/** The tasks that are not deleted, each with its day, its time and its title. */
export const tasks = (page) => storedItems(page, 'all', today)
export const dayOf = async (page, title) =>
  (await tasks(page)).find((task) => task.title === title)?.scheduledOn

/** Whether `locator` shows within five seconds. */
const comes = (locator) =>
  locator.waitFor({ timeout: 5000 }).then(
    () => true,
    () => false,
  )
/**
 * Asks in a chat of its own until the card `name` comes. The model may answer otherwise or break off, so it is
 * asked up to `times`; an answer of its own is printed.
 */
export async function askFor(page, text, name, { times = 2, pause = 0 } = {}) {
  for (let left = times; ; left--) {
    await inPanel(page, 'Новый чат').click()
    await field(page).fill(text)
    await field(page).press('Enter')
    const answered = panel(page).locator('.assistant-text').last()
    await expect(card(page, name).or(answered).first()).toBeVisible(slow)
    await expect(inPanel(page, 'Остановить')).toHaveCount(0, slow)
    // The card opens a moment after the words before it.
    if (await comes(card(page, name))) return card(page, name)
    say(`Без карточки «${name}»: ${(await answered.textContent()).slice(0, 200)}`)
    if (left <= 1) throw new Error(`No card «${name}» for «${text}»`)
    await page.waitForTimeout(pause)
  }
}
/** Waits for the words after a decision: the next message would close the reply. */
export const settled = (page) => expect(inPanel(page, 'Остановить')).toHaveCount(0, slow)

/** Writes a task without a day that has a note. */
export async function writeNote(page, { title, note }) {
  const { taskId } = await bridge(page, 'createTask', { title, day: null })
  await bridge(page, 'setTaskNote', taskId, note)
}

export async function deleteTasks(page) {
  for (const { taskId } of await tasks(page)) await bridge(page, 'deleteTask', taskId, false)
}

/** «Отключить…» with the chats, in the settings; the panel is open. */
export async function turnOff(page) {
  await page.getByRole('button', { name: 'Аккаунт', exact: true }).click()
  await page.getByRole('dialog').getByRole('button', { name: 'Настройки…' }).click()
  const settings = page.getByRole('dialog', { name: 'Настройки' })
  const section = settings.getByRole('region', { name: 'Ассистент' })
  await expect(section).toContainText('Включён')
  await section.getByRole('button', { name: 'Отключить…' }).click()
  const dialog = page.getByRole('dialog', { name: 'Отключить Ассистента?' })
  await dialog.getByText('Удалить историю чатов').click()
  await dialog.getByRole('button', { name: 'Отключить и удалить' }).click()
  await expect(dialog).toBeHidden(slow)
  await expect(section).toContainText('Отключён')
  await expect(section).toContainText('Ваши данные никуда не отправляются')
  await settings.getByRole('button', { name: 'Отмена' }).click()
  await expect(inPanel(page, 'Разрешить')).toBeVisible()
  await expect(field(page)).toHaveCount(0)
  say('Отключён, чаты удалены, снова нужно согласие')
}

/** Closes every Mac and removes its files. */
export async function closeMacs() {
  const closed = await Promise.allSettled([...macs.values()].map((app) => app.close()))
  for (const { reason } of closed) if (reason) console.error(reason)
  for (const scratch of macs.keys()) await rm(scratch, { recursive: true, force: true })
}
