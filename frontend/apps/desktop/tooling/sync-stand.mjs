// Helpers for checks that run inside tooling/task-sync-smoke.sh against its stand.
import { execFileSync } from 'node:child_process'
import { expect } from '@playwright/test'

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

export function focusSql(sql) {
  return execFileSync('docker', [
    'exec',
    env('STEADY_POSTGRES_CONTAINER'),
    'psql',
    '-X',
    '-q',
    '-tA',
    '-v',
    'ON_ERROR_STOP=1',
    '-U',
    'focus',
    '-d',
    'focus',
    '-c',
    sql,
  ])
    .toString()
    .trim()
}

/** Whether Focus holds the occurrence of the titled task as completed: `true`, `false` or ''. */
export const completedInFocus = (title) =>
  focusSql(`SELECT o.completed FROM tasks t JOIN task_occurrences o ON o.task_id = t.id
    WHERE t.title = '${title}'`)

export async function signInToday(page, email, password) {
  await page.getByRole('button', { name: 'Войти' }).click()
  const form = page.getByRole('dialog')
  await form.getByLabel('Email').fill(email)
  await form.getByLabel('Пароль').fill(password)
  await form.getByRole('button', { name: 'Войти' }).click()
  await expect(form).toBeHidden()
  return page.getByRole('region', { name: 'Задачи аккаунта на сегодня' })
}

export async function createTask(page, title) {
  await page.getByLabel('Новая задача').fill(title)
  await page.getByRole('button', { name: 'Добавить' }).click()
  await expect(page.getByLabel('Новая задача')).toHaveValue('')
}

/** The completion checkbox of the titled task in the open Today. */
export const completion = (page, title) =>
  page.getByRole('checkbox', { name: 'Выполнено: ' + title })
