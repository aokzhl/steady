// What the checks of the guest in the packaged app share.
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

export const newTitle = (page) =>
  page
    .getByRole('complementary', { name: 'Новая задача' })
    .getByRole('textbox', { name: 'Название' })
export const unsaved = (page) => page.getByRole('dialog', { name: 'Ввод не сохранён' })

/** Types a draft that the locked file does not take. */
export async function typeUnsavedDraft(page, title) {
  await page.keyboard.press('Meta+n')
  await newTitle(page).fill(title)
  await expect(page.getByRole('alert')).toHaveText('Не сохранено')
}

/** Whether the content of `locator` fits its width, as long titles must. */
export function fitsWidth(locator) {
  return locator.evaluate((element) => element.scrollWidth <= element.clientWidth)
}
