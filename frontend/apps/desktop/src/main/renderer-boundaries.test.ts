import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

import { expect, test } from 'vitest'

const appRoot = fileURLToPath(new URL('../..', import.meta.url))

test.each([
  { source: "import '@/shared/ui/badge'", code: null },
  { source: "import '@/shared/ui/badge/badge'", code: 'feod-structure(confine)' },
  { source: "import 'electron'", code: 'no-restricted-imports' },
  { source: "import 'node:fs/promises'", code: 'no-restricted-imports' },
  { source: "import 'fs/promises'", code: 'no-restricted-imports' },
])('renderer import $source', ({ source, code }) => {
  const fixture = mkdtempSync(join(appRoot, 'src/renderer/src/pages/feod-probe-'))
  try {
    const file = join(fixture, 'probe.ts')
    writeFileSync(file, source)
    expectLint(file, code)
  } finally {
    rmSync(fixture, { recursive: true })
  }
})

test('only the parent can import the public entry of a direct child module', () => {
  const fixture = mkdtempSync(join(appRoot, 'src/renderer/src/modules/feod-probe-'))
  try {
    const fixtures = {
      'index.ts': "import './pomodoro'",
      'pomodoro/index.ts': "import '../commons/local'",
      'pomodoro/private.ts': 'export const value = 1',
      'stopwatch/index.ts': "import '../pomodoro'",
      'stopwatch/parent.ts': "import '../index'",
      'commons/local.ts': 'export const key = 1',
      'commons/child.ts': "import '../pomodoro'",
      'private.ts': "import './pomodoro/private'",
    }
    for (const [path, content] of Object.entries(fixtures)) {
      const file = join(fixture, path)
      mkdirSync(dirname(file), { recursive: true })
      writeFileSync(file, content)
    }
    expectLint(join(fixture, 'index.ts'), null)
    expectLint(join(fixture, 'pomodoro/index.ts'), null)
    for (const path of [
      'stopwatch/index.ts',
      'stopwatch/parent.ts',
      'commons/child.ts',
      'private.ts',
    ]) {
      expectLint(join(fixture, path), 'feod-structure(confine)')
    }
  } finally {
    rmSync(fixture, { recursive: true })
  }
})

function expectLint(file: string, code: string | null) {
  const result = spawnSync(
    'pnpm',
    [
      'exec',
      'oxlint',
      '--config',
      'oxlint.renderer.config.mjs',
      '--format',
      'json',
      relative(appRoot, file),
    ],
    { cwd: appRoot, encoding: 'utf8' },
  )
  expect(result.error).toBeUndefined()
  expect(result.status, result.stdout + result.stderr).toBe(code ? 1 : 0)
  if (code) expect(result.stdout).toContain(code)
}
