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
    // A module in parts: they see `commons`, not each other or what binds them.
    'apps/mobile/src/modules/list/index.ts': "export { screen } from './ui/screen'",
    'apps/mobile/src/modules/list/ui/screen.ts':
      "import '../rows'; import '../details'; import '../commons/model/marks'; export const screen = 1",
    'apps/mobile/src/modules/list/commons/model/marks.ts': 'export const marks = 1',
    'apps/mobile/src/modules/list/rows/index.ts': "export { row } from './ui/row'",
    'apps/mobile/src/modules/list/rows/ui/row.ts':
      "import '../../commons/model/marks'; export const row = 1",
    'apps/mobile/src/modules/list/details/index.ts': 'export const details = 1',
    'apps/mobile/src/modules/list/details/ui/neighbour.ts': "import '../../rows'",
    'apps/mobile/src/modules/list/details/ui/parent.ts': "import '../../ui/screen'",
    'apps/mobile/src/modules/list/ui/private.ts': "import '../rows/ui/row'",
    'apps/mobile/src/modules/tasks/ui/child.ts': "import '@/modules/list/rows'",
    'apps/mobile/src/pages/today.ts': "import '@/modules/account'",
    'apps/mobile/src/pages/account.ts': "import '@/pages/today'",
    'apps/mobile/src/modules/account/session.ts': "import '../../../../../packages/native-session'",
    'apps/desktop/src/renderer/src/app/main.ts': "import '@steady/ui-dom/button'",
    'packages/ui-dom/button.ts': "import '../../apps/mobile/src/modules/account'",
    'packages/native-session/index.ts': 'export type Session = string',
    // The shared code of the Assistant is of no platform; its tests run in Node.
    'packages/assistant-client/service/electron.ts': "import 'electron'",
    'packages/assistant-client/service/node.ts': "import type { Stats } from 'node:fs'",
    'packages/assistant-client/service/promises.ts': "import 'node:fs/promises'",
    'packages/assistant-client/service/phone.ts': "import 'react-native'",
    'packages/assistant-client/service/expo.ts': "import 'expo/fetch'",
    'packages/assistant-client/service/crypto.ts': "import 'expo-crypto'",
    'packages/assistant-client/service/app.ts':
      "import '../../../apps/desktop/src/main/modules/account'",
    'packages/assistant-client/service/shared.ts': "import '@steady/task-sync'; import 'zod'",
    'packages/assistant-client/service/shared.test.ts': "import 'node:fs'",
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
        'apps/mobile/src/modules/account/session.ts',
        'apps/mobile/src/modules/list/details/ui/neighbour.ts',
        'apps/mobile/src/modules/list/details/ui/parent.ts',
        'apps/mobile/src/modules/list/ui/private.ts',
        'apps/mobile/src/modules/tasks/index.ts',
        'apps/mobile/src/modules/tasks/ui/child.ts',
        'apps/mobile/src/modules/tasks/ui/leak.ts',
        'apps/mobile/src/pages/account.ts',
        'apps/mobile/src/shared/ui/button.ts',
        'packages/assistant-client/service/app.ts',
        'packages/assistant-client/service/crypto.ts',
        'packages/assistant-client/service/electron.ts',
        'packages/assistant-client/service/expo.ts',
        'packages/assistant-client/service/node.ts',
        'packages/assistant-client/service/phone.ts',
        'packages/assistant-client/service/promises.ts',
        'packages/ui-dom/button.ts',
      ],
      lint.stdout,
    )
  } finally {
    rmSync(fixture, { recursive: true, force: true })
  }
})
