// What the checks of the guest in the packaged app share.
import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { DatabaseSync } from 'node:sqlite'
import { expect } from '@playwright/test'

// The guest works without sso and Focus; a running local backend stays out of the check.
export async function unavailableServices() {
  const server = createServer((_request, response) => response.writeHead(503).end())
  await new Promise((resolveListen, rejectListen) => {
    server.once('error', rejectListen)
    server.listen(0, '127.0.0.1', resolveListen)
  })

  return {
    origin: `http://127.0.0.1:${server.address().port}`,
    close: () => server.close(),
  }
}

/** Holds the write lock of the SQLite file at `path` while `action` runs, as another process would. */
export async function whileLocked(path, action) {
  // The app may be writing at this moment: without the timeout the lock would fail at once.
  const blocker = new DatabaseSync(path, { timeout: 5000 })
  try {
    blocker.exec('BEGIN IMMEDIATE')
    await action()
  } finally {
    blocker.close()
  }
}

/**
 * Leaves `ms` of the stage of the pomodoro in the SQLite file at `path`, which no app has open: a check
 * does not wait for 25 minutes.
 */
export function leaveOfStage(path, ms) {
  const file = new DatabaseSync(path)
  try {
    const { id, data } = file.prepare('SELECT id, data FROM ps_data_local__time_session').get()
    const row = JSON.parse(data)
    const session = JSON.parse(row.state)
    const [work] = session.parts
    // What was worked and what is left stay together.
    work.startedAt -= session.pomodoro.leftMs - ms
    session.startedAt = work.startedAt
    session.pomodoro.leftMs = ms
    const changed = JSON.stringify({ ...row, state: JSON.stringify(session) })
    file.prepare('UPDATE ps_data_local__time_session SET data = ? WHERE id = ?').run(changed, id)
  } finally {
    file.close()
  }
}

/**
 * Adds finished sessions of the stopwatch to the SQLite file of the guest at `path`, which no app has open: the
 * app itself makes only the ones of now. `startedAt` is a moment, `seconds` the time of work and `task` the id of
 * the task, if it has one. The file of an account has them as if another device had sent them.
 */
export function addResults(path, results, { account = null } = {}) {
  const file = new DatabaseSync(path)
  try {
    const table = account === null ? 'ps_data_local' : 'ps_data'
    const add = file.prepare(`INSERT INTO ${table}__time_tool_results (id, data) VALUES (?, ?)`)
    for (const { startedAt, seconds, title = null, task = null } of results) {
      const id = randomUUID()
      const started_at = new Date(startedAt).toISOString()
      const ended_at = new Date(startedAt + seconds * 1000).toISOString()
      const row = {
        ...{ session_id: id, tool: 'stopwatch', started_at, ended_at },
        ...{ owner_id: account, task_title: title, task_id: task },
        time_zone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        ...{ active_seconds: seconds, full_pomodoros: 0, end_reason: 'stopped' },
        segments: JSON.stringify([{ kind: 'work', started_at, ended_at }]),
      }
      add.run(id, JSON.stringify(row))
    }
  } finally {
    file.close()
  }
}

/**
 * Adds one-off tasks that were done to the SQLite file of the guest at `path`, which no app has open: a
 * history of years. Each has a `title` and the moment `doneAt` it was marked at.
 */
export function addDone(path, tasks) {
  const file = new DatabaseSync(path)
  try {
    const insert = (table) =>
      file.prepare(`INSERT INTO ps_data_local__${table} (id, data) VALUES (?, ?)`)
    const [addTask, addOccurrence] = [insert('tasks'), insert('task_occurrences')]
    file.exec('BEGIN')
    for (const { title, doneAt } of tasks) {
      const [task, moment] = [randomUUID(), new Date(doneAt).toISOString()]
      addTask.run(task, JSON.stringify({ title, created_at: moment }))
      const occurrence = { task_id: task, scheduled_on: moment.slice(0, 10) }
      addOccurrence.run(
        randomUUID(),
        JSON.stringify({ ...occurrence, completed: 1, completed_at: moment }),
      )
    }
    file.exec('COMMIT')
  } finally {
    file.close()
  }
}

export const newTitle = (page) =>
  page
    .getByRole('complementary', { name: 'Новая задача' })
    .getByRole('textbox', { name: 'Название' })
export const unsaved = (page) => page.getByRole('dialog', { name: 'Ввод не сохранён' })

/** Types a draft that the locked file does not take. */
export async function typeUnsavedDraft(page, title) {
  await page.keyboard.press('Meta+n')
  await newTitle(page).fill(title)
  // A session that runs cannot be written either, and tells so beside it.
  await expect(page.getByRole('alert').filter({ hasText: 'Не сохранено' })).toBeVisible()
}

export const guestImport = (page) =>
  page.getByRole('dialog', { name: 'Перенести гостевые данные в аккаунт?' })

/** «Оставить в гостевом режиме», once the guest who has signed in is offered to move. */
export async function leaveGuestData(page) {
  await guestImport(page).getByRole('button', { name: 'Оставить в гостевом режиме' }).click()
  await expect(guestImport(page)).toHaveCount(0)
}

/** Whether the content of `locator` fits its width, as long titles must. */
export function fitsWidth(locator) {
  return locator.evaluate((element) => element.scrollWidth <= element.clientWidth)
}
