import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import { expect, test } from '@playwright/test'

test('sso becomes unavailable when PostgreSQL stops and recovers when it starts', async ({
  page,
}) => {
  const project = process.env.STEADY_SMOKE_PROJECT
  if (!project?.startsWith('steady-sso-smoke-')) {
    throw new Error('Run this test with mise run web:smoke')
  }

  const composeFile = fileURLToPath(new URL('../../../../infra/compose.yaml', import.meta.url))
  const compose = (...args: string[]) =>
    execFileSync('docker', ['compose', '-f', composeFile, '-p', project, ...args], {
      stdio: 'inherit',
      timeout: 45_000,
    })

  await page.goto('/')
  const status = page.getByRole('status', { name: 'Состояние sso' })
  await expect(status).toHaveText('Доступен')

  compose('stop', 'postgres')
  await expect(status).toHaveText('Недоступен', { timeout: 20_000 })

  compose('up', '-d', '--wait', 'postgres')
  await expect(status).toHaveText('Доступен', { timeout: 20_000 })
})
