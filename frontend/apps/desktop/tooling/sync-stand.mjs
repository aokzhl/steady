// Helpers for checks that run on the stand of tooling/stand.sh.
import { execFileSync, spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { expect } from '@playwright/test'
import { leaveGuestData } from './guest-fixtures.mjs'

export const env = (name) => {
  const value = process.env[name]
  if (!value) throw new Error(`Set ${name}`)
  return value
}

const now = new Date()
/** The local calendar day that Today of the app shows. */
export const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
  .map((part) => String(part).padStart(2, '0'))
  .join('-')

/** The code of the last letter with `subject` to `email`, which Mailpit has caught. */
export async function codeFor(email, subject) {
  const read = async (path) => (await fetch(env('STEADY_MAIL_ORIGIN') + '/api/v1/' + path)).json()
  let letter
  await expect
    .poll(
      async () => {
        const { messages } = await read('search?query=' + encodeURIComponent(`to:"${email}"`))
        letter = messages.find((message) => message.Subject === subject)
        return letter !== undefined
      },
      { timeout: 15_000 },
    )
    .toBe(true)
  const { Text: text } = await read('message/' + letter.ID)
  return /^\d{6}$/m.exec(text.replaceAll('\r', ''))[0]
}

/** Asks the database of one service, whose role has the same name. */
function ask(service, sql) {
  const psql = ['psql', '-X', '-q', '-tA', '-v', 'ON_ERROR_STOP=1', '-U', service, '-d', service]
  return execFileSync('docker', ['exec', env('STEADY_POSTGRES_CONTAINER'), ...psql, '-c', sql])
    .toString()
    .trim()
}
export const focusSql = (sql) => ask('focus', sql)
export const assistantSql = (sql) => ask('assistant', sql)

/** Whether Focus holds the occurrence of the titled task as completed: `true`, `false` or ''. */
export const completedInFocus = (title) =>
  focusSql(`SELECT o.completed FROM tasks t JOIN task_occurrences o ON o.task_id = t.id
    WHERE t.title = '${title}'`)

/** Signs in and leaves what a guest has with them. */
export async function signInToday(page, email, password) {
  const contextOf = () => page.evaluate(() => window.steady.getAccountContext())
  const { kind } = await contextOf()
  await page.getByRole('button', { name: 'Войти' }).click()
  const form = page.getByRole('dialog', { name: 'Вход в Steady' })
  await form.getByLabel('Email').fill(email)
  await form.getByLabel('Пароль').fill(password)
  await form.getByRole('button', { name: 'Войти' }).click()
  await expect(form).toBeHidden()
  const { scope } = await contextOf()
  const read = (scope) => window.steady.readGuestImport(scope)
  const guest = kind === 'guest' && (await page.evaluate(read, scope))
  if (guest && guest.offer) await leaveGuestData(page)
  return page.getByRole('region', { name: 'Задачи на сегодня' })
}

/**
 * How long a reply of the Assistant may take: the service stores each piece of it in a transaction of its own
 * before it sends it, and in CI PostgreSQL runs in a virtual machine, where that took over 5 seconds.
 */
export const replyTime = 30_000

/** Adds the titled task for today from the quick add line, which saves it on Enter. */
export async function createTask(page, title) {
  const line = page.getByLabel('Новая задача')
  await line.fill(title)
  await line.press('Enter')
  await expect(line).toHaveValue('')
}

/** The completion checkbox of the titled task in the open Today. */
export const completion = (page, title) =>
  page.getByRole('checkbox', { name: 'Выполнено: ' + title })

/** The delivery note of the titled task in the open Today. */
export const deliveryNote = (page, title) =>
  page.locator('[data-task-id]').filter({ hasText: title }).locator('[data-delivery]')

/**
 * Starts tooling/device-link.mjs in front of the stand: the origins of one device that the
 * check can take offline, back online or to a session that sso has closed.
 */
export async function startDeviceLink() {
  const tool = fileURLToPath(new URL('../../../../tooling/device-link.mjs', import.meta.url))
  const link = spawn(
    process.execPath,
    [
      tool,
      env('STEADY_API_KEY_FILE'),
      env('STEADY_API_CA_FILE'),
      env('STEADY_SSO_ORIGIN'),
      env('STEADY_FOCUS_ORIGIN'),
      env('STEADY_SYNC_ORIGIN'),
    ],
    { stdio: ['ignore', 'pipe', 'inherit'] },
  )
  const lines = createInterface({ input: link.stdout })[Symbol.asyncIterator]()
  const [sso, focus, sync] = await Promise.all([lines.next(), lines.next(), lines.next()]).then(
    (read) => read.map(({ value }) => value),
  )
  // The tool switches on the signal; give it a moment before the next step relies on it.
  const signal = async (name) => {
    link.kill(name)
    await new Promise((resolve) => setTimeout(resolve, 200))
  }
  return {
    env: { STEADY_SSO_ORIGIN: sso, STEADY_FOCUS_ORIGIN: focus, STEADY_SYNC_ORIGIN: sync },
    pid: link.pid,
    offline: () => signal('SIGUSR1'),
    online: () => signal('SIGUSR2'),
    closeSession: () => signal('SIGHUP'),
    stop: () => link.kill(),
  }
}
