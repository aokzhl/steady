// Run through `bash tooling/task-sync-smoke.sh` with the packaged app: real sso, Focus and PowerSync.
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect } from '@playwright/test'
import { openPackagedApp } from './packaged-app.mjs'
import {
  completedInFocus,
  completion,
  createTask,
  env,
  focusSql,
  signInToday,
  today,
} from './sync-stand.mjs'
const accountA = { id: env('STEADY_TEST_ACCOUNT_ID'), email: env('STEADY_TEST_EMAIL') }
const accountB = { id: env('STEADY_TEST_ACCOUNT_ID_B') }

const scratch = await mkdtemp(join(tmpdir(), 'steady-task-sync-'))
let app

function addTask(owner, title) {
  const task = randomUUID()
  focusSql(`INSERT INTO tasks (id, owner_id, title) VALUES ('${task}', '${owner}', '${title}');
    INSERT INTO task_occurrences (id, task_id, owner_id, scheduled_on)
    VALUES ('${randomUUID()}', '${task}', '${owner}', '${today}');`)
}

// The owner and day Focus stored for a task created on the Mac.
const storedInFocus = (title) =>
  focusSql(`SELECT t.owner_id || ' ' || o.scheduled_on FROM tasks t
    JOIN task_occurrences o ON o.task_id = t.id WHERE t.title = '${title}'`)

/** Unmarks the titled task through Focus with the session of A, as a second device would. */
async function unmarkFromAnotherDevice(title) {
  const signIn = await fetch(env('STEADY_SSO_ORIGIN') + '/sessions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: accountA.email, password: env('STEADY_TEST_PASSWORD') }),
  })
  const { access_token: access } = await signIn.json()
  const [occurrence, revision] = focusSql(`SELECT o.id || ' ' || o.completed_revision
    FROM tasks t JOIN task_occurrences o ON o.task_id = t.id WHERE t.title = '${title}'`).split(' ')
  const operation = {
    id: randomUUID(),
    table: 'task_occurrences',
    op: 'patch',
    row_id: occurrence,
    data: { completed: false },
    expected: { completed: Number(revision) },
  }
  const response = await fetch(env('STEADY_FOCUS_ORIGIN') + '/task-changes', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + access, 'content-type': 'application/json' },
    body: JSON.stringify({ operations: [operation] }),
  })
  expect((await response.json()).outcomes).toMatchObject([{ status: 'applied' }])
}

async function openToday(env) {
  app = await openPackagedApp(scratch, env)
  const page = app.window
  page.setDefaultTimeout(30_000)
  await page.getByRole('link', { name: 'Сегодня' }).click()
  return page
}

try {
  addTask(accountA.id, 'Задача A с Focus')
  addTask(accountB.id, 'Задача B с Focus')
  let page = await openToday({ ...process.env })
  const list = await signInToday(page, accountA.email, env('STEADY_TEST_PASSWORD'))
  await expect(list.getByText('Задача A с Focus')).toBeVisible()

  addTask(accountA.id, 'Вторая задача A')
  await expect(list.getByText('Вторая задача A')).toBeVisible()
  await expect(page.getByText('Задача B с Focus')).toHaveCount(0)

  await createTask(page, 'Создано на Mac')
  await expect(list.getByText('Создано на Mac')).toBeVisible()
  await expect
    .poll(() => storedInFocus('Создано на Mac'), { timeout: 30_000 })
    .toBe(`${accountA.id} ${today}`)
  // The checkpoint with the accepted write replaces the local row; the task stays listed.
  await page.waitForTimeout(3000)
  await expect(list.getByText('Создано на Mac')).toBeVisible()

  // A mark on the Mac reaches Focus; an unmark from another device reaches the open list.
  await completion(page, 'Создано на Mac').check()
  await expect.poll(() => completedInFocus('Создано на Mac'), { timeout: 30_000 }).toBe('t')
  await unmarkFromAnotherDevice('Создано на Mac')
  await expect(completion(page, 'Создано на Mac')).not.toBeChecked({ timeout: 30_000 })
  await app.close()

  const file = new DatabaseSync(join(scratch, 'profile/accounts', accountA.id, 'tasks.sqlite'), {
    readOnly: true,
  })
  const owners = file
    .prepare(
      `SELECT json_extract(data, '$.owner_id') AS owner FROM ps_data__tasks
       UNION ALL SELECT json_extract(data, '$.owner_id') FROM ps_data__task_occurrences`,
    )
    .all()
    .map((row) => row.owner)
  file.close()
  if (owners.length < 4 || owners.some((owner) => owner !== accountA.id))
    throw new Error('The file of A holds foreign rows: ' + JSON.stringify(owners))

  // No service answers now: the confirmed account keeps its tasks from the local copy.
  const offline = 'https://127.0.0.1:9'
  const offlineEnv = {
    ...process.env,
    STEADY_SSO_ORIGIN: offline,
    STEADY_FOCUS_ORIGIN: offline,
    STEADY_SYNC_ORIGIN: offline,
  }
  page = await openToday(offlineEnv)
  const reopened = page.getByRole('region', { name: 'Задачи аккаунта на сегодня' })
  await expect(reopened.getByText('Задача A с Focus')).toBeVisible()
  await expect(reopened.getByText('Вторая задача A')).toBeVisible()
  await expect(reopened.getByText('Создано на Mac')).toBeVisible()
  await createTask(page, 'Создано без сети')
  await expect(reopened.getByText('Создано без сети')).toBeVisible()
  await app.close()

  page = await openToday(offlineEnv)
  await expect(page.getByText('Создано без сети')).toBeVisible()
  await app.close()
  expect(storedInFocus('Создано без сети')).toBe('')

  // Back online, the queued task reaches Focus and stays listed.
  page = await openToday({ ...process.env })
  await expect
    .poll(() => storedInFocus('Создано без сети'), { timeout: 30_000 })
    .toBe(`${accountA.id} ${today}`)
  await page.waitForTimeout(3000)
  await expect(page.getByText('Создано без сети')).toBeVisible()
  console.log(
    'The packaged app received account tasks and marks live, kept them per account and offline, and delivered tasks and marks to Focus.',
  )
} finally {
  await app?.close()
  await rm(scratch, { recursive: true, force: true })
}
