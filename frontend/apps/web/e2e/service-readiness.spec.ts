import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import { expect, test } from '@playwright/test'

test('shows independent service failures and a shared PostgreSQL outage', async ({ page }) => {
  const project = process.env.STEADY_SMOKE_PROJECT
  if (!project?.startsWith('steady-web-smoke-')) {
    throw new Error('Run this test with mise run web:smoke')
  }

  const composeFile = fileURLToPath(new URL('../../../../infra/compose.yaml', import.meta.url))
  const compose = (...args: string[]) =>
    execFileSync('docker', ['compose', '-f', composeFile, '-p', project, ...args], {
      stdio: 'inherit',
      timeout: 45_000,
    })

  const runSql = (...statements: string[]) =>
    compose(
      'exec',
      '-T',
      'postgres',
      'psql',
      '-X',
      '-U',
      'postgres',
      '-d',
      'postgres',
      '-v',
      'ON_ERROR_STOP=1',
      ...statements.flatMap((statement) => ['-c', statement]),
    )

  await page.goto('/')
  const sso = page.getByRole('status', { name: 'Состояние sso' })
  const focus = page.getByRole('status', { name: 'Состояние Focus' })
  await expect(sso).toHaveText('Доступен')
  await expect(focus).toHaveText('Доступен')

  compose('stop', 'focus')
  await expect(focus).toHaveText('Недоступен', { timeout: 20_000 })
  await expect(sso).toHaveText('Доступен')

  compose('up', '-d', '--wait', 'focus')
  await expect(focus).toHaveText('Доступен', { timeout: 20_000 })

  runSql(
    'ALTER DATABASE focus ALLOW_CONNECTIONS false',
    "SELECT pg_terminate_backend(pid, 3000) FROM pg_stat_activity WHERE datname = 'focus'",
  )
  await expect(focus).toHaveText('Недоступен', { timeout: 20_000 })
  await expect(sso).toHaveText('Доступен')

  runSql('ALTER DATABASE focus ALLOW_CONNECTIONS true')
  await expect(focus).toHaveText('Доступен', { timeout: 20_000 })

  compose('stop', 'postgres')
  await expect(sso).toHaveText('Недоступен', { timeout: 20_000 })
  await expect(focus).toHaveText('Недоступен', { timeout: 20_000 })

  compose('up', '-d', '--wait', 'postgres')
  await expect(sso).toHaveText('Доступен', { timeout: 20_000 })
  await expect(focus).toHaveText('Доступен', { timeout: 20_000 })
})
