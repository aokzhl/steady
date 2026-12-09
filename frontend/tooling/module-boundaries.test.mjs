import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

const frontend = fileURLToPath(new URL('../', import.meta.url))

test('client layers and workspace packages enforce public imports, including type re-exports', () => {
  const fixture = mkdtempSync(join(tmpdir(), 'steady-frontend-boundaries-'))
  const files = {
    'apps/mobile/src/modules/account/index.ts': "export type { Account } from './private'",
    // Roles may have an index without becoming separate child modules.
    'apps/mobile/src/modules/account/service/index.ts': "export { restore } from './restore'",
    'apps/mobile/src/modules/account/service/restore.ts':
      "import '../domain/owner'; export const restore = () => {}",
    'apps/mobile/src/modules/account/domain/index.ts': "export { owner } from './owner'",
    'apps/mobile/src/modules/account/domain/owner.ts': 'export const owner = 1',
    'apps/mobile/src/modules/account/ui/account.ts': "import '../service/restore'",
    'apps/mobile/src/modules/tasks/ui/leak.ts': "import '@/modules/account/service/restore'",
    'apps/mobile/src/modules/account/private.ts': 'export type Account = string',
    'apps/mobile/src/app/account.ts': "export type { Account } from '@/modules/account'",
    'apps/mobile/src/app/leak.ts': "export type { Account } from '@/modules/account/private'",
    'apps/mobile/src/shared/ui/button.ts': "import '@/modules/account'",
    'apps/mobile/src/modules/tasks/index.ts': "import '@steady/ui-dom/button'",
    'apps/web/src/app/main.ts': "import '@/pages/status'",
    'apps/web/src/pages/status.ts': "import '@/modules/service-health'",
    'apps/web/src/pages/catalog.ts': "import '@/pages/status'",
    'apps/web/src/modules/service-health/index.ts': "import '@steady/ui-dom/button'",
    'apps/web/src/modules/service-health/leak.ts': "import '../../../../../packages/ui-dom/button'",
    'packages/ui-dom/button.ts': "import '../../apps/mobile/src/modules/account'",
    'packages/native-session/index.ts': 'export type Session = string',
    'apps/desktop/src/main/modules/account/index.ts': "export { read } from './vault'",
    'apps/desktop/src/main/modules/account/vault.ts': 'export const read = () => null',
    'apps/desktop/src/main/index.ts': "import './modules/account/vault'",
  }
  try {
    mkdirSync(join(fixture, 'tooling'))
    for (const file of ['oxlint.boundaries.config.mjs', 'tooling/module-boundaries.mjs']) {
      copyFileSync(join(frontend, file), join(fixture, file))
    }
    symlinkSync(join(frontend, 'node_modules'), join(fixture, 'node_modules'), 'dir')
    for (const [file, contents] of Object.entries(files)) {
      mkdirSync(dirname(join(fixture, file)), { recursive: true })
      writeFileSync(join(fixture, file), contents)
    }
    const lint = spawnSync(
      join(frontend, 'node_modules/.bin/oxlint'),
      ['--config', 'oxlint.boundaries.config.mjs', '--format', 'json', 'apps', 'packages'],
      { cwd: fixture, encoding: 'utf8' },
    )
    assert.equal(lint.status, 1, lint.stderr || lint.stdout)
    const { diagnostics } = JSON.parse(lint.stdout)
    const violations = [...new Set(diagnostics.map(({ filename }) => filename))].sort()
    assert.deepEqual(
      violations,
      [
        'apps/desktop/src/main/index.ts',
        'apps/mobile/src/app/leak.ts',
        'apps/mobile/src/modules/tasks/index.ts',
        'apps/mobile/src/modules/tasks/ui/leak.ts',
        'apps/mobile/src/shared/ui/button.ts',
        'apps/web/src/modules/service-health/leak.ts',
        'apps/web/src/pages/catalog.ts',
        'packages/ui-dom/button.ts',
      ],
      lint.stdout,
    )
  } finally {
    rmSync(fixture, { recursive: true, force: true })
  }
})
