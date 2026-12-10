// Run through `bash tooling/task-sync-smoke.sh` with the packaged app: real sso, Focus and PowerSync.
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect } from '@playwright/test'
import { openPackagedApp } from './packaged-app.mjs'

const env = (name) => {
  const value = process.env[name]
  if (!value) throw new Error(`Set ${name}`)
  return value
}
const accountA = { id: env('STEADY_TEST_ACCOUNT_ID'), email: env('STEADY_TEST_EMAIL') }
const accountB = { id: env('STEADY_TEST_ACCOUNT_ID_B') }
const now = new Date()
const today = [now.getFullYear(), now.getMonth() + 1, now.getDate()]
  .map((part) => String(part).padStart(2, '0'))
  .join('-')

function addTask(owner, title) {
  const task = randomUUID()
  execFileSync('docker', [
    'exec',
    env('STEADY_POSTGRES_CONTAINER'),
    'psql',
    '-X',
    '-q',
    '-v',
    'ON_ERROR_STOP=1',
    '-U',
    'focus',
    '-d',
    'focus',
    '-c',
    `INSERT INTO tasks (id, owner_id, title) VALUES ('${task}', '${owner}', '${title}');
     INSERT INTO task_occurrences (id, task_id, owner_id, scheduled_on)
     VALUES ('${randomUUID()}', '${task}', '${owner}', '${today}');`,
  ])
}

const scratch = await mkdtemp(join(tmpdir(), 'steady-task-sync-'))
let app
try {
  addTask(accountA.id, 'Задача A с Focus')
  addTask(accountB.id, 'Задача B с Focus')
  app = await openPackagedApp(scratch, { ...process.env })
  let page = app.window
  page.setDefaultTimeout(30_000)
  await page.getByRole('link', { name: 'Сегодня' }).click()
  await page.getByRole('button', { name: 'Войти' }).click()
  const form = page.getByRole('dialog')
  await form.getByLabel('Email').fill(accountA.email)
  await form.getByLabel('Пароль').fill(env('STEADY_TEST_PASSWORD'))
  await form.getByRole('button', { name: 'Войти' }).click()
  await expect(form).toBeHidden()
  const list = page.getByRole('region', { name: 'Задачи аккаунта на сегодня' })
  await expect(list.getByText('Задача A с Focus')).toBeVisible()

  addTask(accountA.id, 'Вторая задача A')
  await expect(list.getByText('Вторая задача A')).toBeVisible()
  await expect(page.getByText('Задача B с Focus')).toHaveCount(0)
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
  app = await openPackagedApp(scratch, {
    ...process.env,
    STEADY_SSO_ORIGIN: offline,
    STEADY_FOCUS_ORIGIN: offline,
    STEADY_SYNC_ORIGIN: offline,
  })
  page = app.window
  page.setDefaultTimeout(30_000)
  await page.getByRole('link', { name: 'Сегодня' }).click()
  const reopened = page.getByRole('region', { name: 'Задачи аккаунта на сегодня' })
  await expect(reopened.getByText('Задача A с Focus')).toBeVisible()
  await expect(reopened.getByText('Вторая задача A')).toBeVisible()
  console.log('The packaged app received account tasks live, kept them per account and offline.')
} finally {
  await app?.close()
  await rm(scratch, { recursive: true, force: true })
}
