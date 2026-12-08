import { existsSync, readdirSync } from 'node:fs'
import { builtinModules } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createConfig } from '@o-feod/oxlint-structure-plugin/configs'
import { defineConfig } from 'oxlint'

const rootDir = fileURLToPath(new URL('.', import.meta.url))
const renderer = 'src/renderer/src'

function directories(path) {
  const absolute = join(rootDir, path)
  if (!existsSync(absolute)) return []
  return readdirSync(absolute, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => `${path}/${entry.name}`)
}

function privateFiles(directory, allowedIn) {
  return {
    name: `${directory} public entry`,
    targets: [`${directory}/!(index.ts)`, `${directory}/*/**`],
    allowedIn,
  }
}

const shared = `${renderer}/shared`
const privateFilesRules = [
  privateFiles(`${shared}/api`, [`${shared}/api/**`]),
  ...directories(`${shared}/ui`).map((directory) => privateFiles(directory, [`${directory}/**`])),
  ...directories(`${shared}/lib`).map((directory) => privateFiles(directory, [`${shared}/**`])),
  {
    name: 'Shared segment entries',
    targets: [`${shared}/index.ts`, `${shared}/ui/!(index.ts)`, `${shared}/lib/!(index.ts)`],
    allowedIn: [`${shared}/**`],
  },
  {
    name: 'Electron process implementation',
    targets: ['src/{main,preload}/**'],
    allowedIn: [],
  },
]

// FeOD discovers children in a nested modules directory. Steady uses direct children.
const moduleSegments = new Set(['api', 'commons', 'lib', 'model', 'modules', 'pages', 'ui'])
const directoryName = (directory) => directory.split('/').at(-1)
for (const parent of directories(`${renderer}/modules`)) {
  const children = directories(parent).filter(
    (child) =>
      !moduleSegments.has(directoryName(child)) && existsSync(join(rootDir, child, 'index.ts')),
  )
  if (!children.length) continue

  const compositionFiles = (excluded) => [
    `${parent}/*`,
    `${parent}/!(${['commons', ...excluded.map(directoryName)].join('|')})/**`,
  ]
  privateFilesRules.push({
    name: `${parent} composition`,
    targets: [`${parent}/index.ts`],
    allowedIn: [
      ...compositionFiles(children),
      `${renderer}/{app,pages}/**`,
      `${renderer}/modules/!(${directoryName(parent)})/**`,
    ],
  })
  for (const child of children) {
    privateFilesRules.push(privateFiles(child, [`${child}/**`]), {
      name: `${child} owner`,
      targets: [`${child}/index.ts`],
      allowedIn: compositionFiles(children.filter((other) => other !== child)),
    })
  }
}

const feod = createConfig(
  {
    roots: { [renderer]: {} },
    rootDefault: {
      aliasPrefix: '@',
      aliasRoot: renderer,
      layers: {
        app: { role: 'app', imports: ['app', 'pages', 'modules', 'shared'] },
        pages: { role: 'pages', imports: ['modules', 'shared'] },
        modules: { role: 'modules', imports: ['modules', 'shared'] },
        shared: { imports: ['shared'] },
      },
      modules: { publicEntries: ['index.ts'], requirePublicEntry: true },
      modulePages: true,
      submodules: { visibility: 'parent-only', parentImports: 'public' },
      cycles: { modules: true, files: true, types: 'include' },
      extra: { confine: privateFilesRules },
    },
  },
  { rootDir, preset: 'recommended' },
)

export default defineConfig({
  ...feod,
  rules: {
    ...feod.rules,
    'no-restricted-imports': [
      'error',
      { paths: ['electron', ...builtinModules], patterns: ['electron/*', 'node:*', 'node:*/**'] },
    ],
  },
})
