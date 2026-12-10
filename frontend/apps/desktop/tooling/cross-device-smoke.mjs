// Run by tooling/mobile-task-sync-smoke.sh: the packaged Steady.app and Steady on the iOS
// simulator share one stand and account A. Each device sees the other's mark in its open
// Today without a restart.
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { openPackagedApp } from './packaged-app.mjs'
import { completedInFocus, completion, createTask, env, signInToday } from './sync-stand.mjs'

const title = 'Создано на Mac для iPhone'
const scratch = await mkdtemp(join(tmpdir(), 'steady-cross-device-'))
let app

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
      join(env('STEADY_MAESTRO_FLOWS'), flow + '.yaml'),
    ],
    { stdio: 'inherit' },
  )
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
  console.log(
    'A task created on the Mac was marked on the iPhone and unmarked on the Mac; each open Today followed live.',
  )
} finally {
  await app?.close()
  await rm(scratch, { recursive: true, force: true })
}
