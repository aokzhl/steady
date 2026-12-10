// Run by tooling/mobile-task-sync-smoke.sh: the packaged Steady.app and Steady on the iOS
// simulator share one stand and account A. Each device sees the other's mark in its open
// Today without a restart. The iPhone reaches the stand through tooling/device-link.mjs, so
// it alone can lose its network or meet a session that sso has closed. Finally the iPhone
// switches A → B → A while the Mac stays in A: a mark of A waits for A and leaves after it,
// also when the iPhone signs in to B from the form of the closed session of A after a warning.
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { openPackagedApp } from './packaged-app.mjs'
import {
  completedInFocus,
  completion,
  createTask,
  env,
  focusSql,
  signInToday,
} from './sync-stand.mjs'

const title = 'Создано на Mac для iPhone'
const scratch = await mkdtemp(join(tmpdir(), 'steady-cross-device-'))
let app

/** Switches the iPhone's link to the stand: see tooling/device-link.mjs. */
async function iphoneLink(signal) {
  process.kill(Number(env('STEADY_IPHONE_LINK')), signal)
  await new Promise((resolve) => setTimeout(resolve, 200))
}

/** Runs a Maestro flow on the simulator where Steady is open on Today of A. */
function onIphone(flow) {
  const results = env('STEADY_MAESTRO_OUTPUT')
  execFileSync(
    'maestro',
    [
      '--device',
      env('STEADY_SIMULATOR'),
      'test',
      '--format',
      'junit',
      '--output',
      join(results, flow + '.xml'),
      '--test-output-dir',
      join(results, flow),
      '-e',
      'TITLE=' + title,
      '-e',
      'EMAIL=' + env('STEADY_TEST_EMAIL'),
      '-e',
      'PASSWORD=' + env('STEADY_TEST_PASSWORD'),
      '-e',
      'EMAIL_B=' + env('STEADY_TEST_EMAIL_B'),
      '-e',
      'PASSWORD_B=' + env('STEADY_TEST_PASSWORD_B'),
      join(env('STEADY_MAESTRO_FLOWS'), flow + '.yaml'),
    ],
    { stdio: 'inherit' },
  )
}

/** What Focus answers B that marks the occurrence of A, whose id and revision B knows. */
async function markAsB(occurrenceTitle) {
  const signIn = await fetch(env('STEADY_SSO_ORIGIN') + '/sessions', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      email: env('STEADY_TEST_EMAIL_B'),
      password: env('STEADY_TEST_PASSWORD_B'),
    }),
  })
  const { access_token: access } = await signIn.json()
  const [occurrence, revision] = focusSql(`SELECT o.id || ' ' || o.completed_revision
    FROM tasks t JOIN task_occurrences o ON o.task_id = t.id
    WHERE t.title = '${occurrenceTitle}'`).split(' ')
  const response = await fetch(env('STEADY_FOCUS_ORIGIN') + '/task-changes', {
    method: 'POST',
    headers: { authorization: 'Bearer ' + access, 'content-type': 'application/json' },
    body: JSON.stringify({
      operations: [
        {
          id: randomUUID(),
          table: 'task_occurrences',
          op: 'patch',
          row_id: occurrence,
          data: { completed: true },
          expected: { completed: Number(revision) },
        },
      ],
    }),
  })
  return (await response.json()).outcomes
}

try {
  app = await openPackagedApp(scratch, { ...process.env })
  const page = app.window
  page.setDefaultTimeout(30_000)
  await page.getByRole('link', { name: 'Сегодня' }).click()
  await signInToday(page, env('STEADY_TEST_EMAIL'), env('STEADY_TEST_PASSWORD'))
  await createTask(page, title)
  await expect.poll(() => completedInFocus(title), { timeout: 30_000 }).toBe('f')

  onIphone('task-sync-mark')
  await expect(completion(page, title)).toBeChecked()
  await expect.poll(() => completedInFocus(title)).toBe('t')

  await completion(page, title).uncheck()
  await expect.poll(() => completedInFocus(title), { timeout: 30_000 }).toBe('f')
  onIphone('task-sync-unmarked')

  // Without a network the iPhone keeps its mark, also after a restart, and sends it later.
  await iphoneLink('SIGUSR1')
  onIphone('task-sync-offline-mark')
  expect(completedInFocus(title)).toBe('f')
  await expect(completion(page, title)).not.toBeChecked()
  await iphoneLink('SIGUSR2')
  onIphone('task-sync-delivered')
  await expect.poll(() => completedInFocus(title)).toBe('t')
  await expect(completion(page, title)).toBeChecked({ timeout: 30_000 })

  // sso has closed the iPhone session: its unmark waits for a sign-in to A.
  await iphoneLink('SIGHUP')
  onIphone('task-sync-sign-in-required')
  expect(completedInFocus(title)).toBe('t')
  await iphoneLink('SIGUSR2')
  onIphone('task-sync-sign-in-again')
  await expect.poll(() => completedInFocus(title)).toBe('f')
  await expect(completion(page, title)).not.toBeChecked({ timeout: 30_000 })
  // The iPhone signs out of A with a mark that waits to be sent and signs in to B; the Mac
  // stays in A. The mark of A stays hidden in B and is not sent until the iPhone is in A again.
  await iphoneLink('SIGUSR1')
  onIphone('task-sync-switch-out')
  await iphoneLink('SIGUSR2')
  onIphone('task-sync-sign-in-b')
  await page.waitForTimeout(5000)
  expect(completedInFocus(title)).toBe('f')
  await expect(page.getByRole('button', { name: 'Аккаунт' })).toBeVisible()
  await expect(completion(page, title)).not.toBeChecked()
  // Focus refuses B a change of the task of A even with its id.
  expect(await markAsB(title)).toMatchObject([{ status: 'rejected' }])
  expect(completedInFocus(title)).toBe('f')
  onIphone('task-sync-back-to-a')
  await expect.poll(() => completedInFocus(title)).toBe('t')
  await expect(completion(page, title)).toBeChecked({ timeout: 30_000 })
  // sso closes the iPhone session of A again while its unmark waits. Signing in to B from the
  // form of the closed session warns first: cancel keeps A, confirming signs in to B. The unmark
  // of A is not sent as B and reaches the Mac after the return to A.
  await iphoneLink('SIGHUP')
  onIphone('task-sync-sign-in-required')
  await iphoneLink('SIGUSR2')
  onIphone('task-sync-sign-in-b-from-closed')
  await page.waitForTimeout(5000)
  expect(completedInFocus(title)).toBe('t')
  await expect(completion(page, title)).toBeChecked()
  onIphone('task-sync-leave-b')
  onIphone('task-sync-sign-in-again')
  await expect.poll(() => completedInFocus(title)).toBe('f')
  await expect(completion(page, title)).not.toBeChecked({ timeout: 30_000 })
  console.log(
    'A task created on the Mac was marked on the iPhone and unmarked on the Mac; each open Today followed live. An offline mark and an unmark waiting for a sign-in reached the Mac once delivered. The iPhone switched A → B → A while the Mac stayed in A: the mark of A was hidden and unsent in B, and reached the Mac after the return. Signing in to B from the closed session of A warned first, and the unmark of A waited for A.',
  )
} finally {
  await app?.close()
  await rm(scratch, { recursive: true, force: true })
}
