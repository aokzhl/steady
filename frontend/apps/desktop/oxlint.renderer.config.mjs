import { builtinModules } from 'node:module'
import { fileURLToPath } from 'node:url'

import { createConfig } from '@o-feod/oxlint-structure-plugin/configs'
import { defineConfig } from 'oxlint'

import { childModuleRules, directories, privateFiles } from '../../tooling/module-boundaries.mjs'

const rootDir = fileURLToPath(new URL('.', import.meta.url))
const renderer = 'src/renderer/src'

const shared = `${renderer}/shared`
const privateFilesRules = [
  ...childModuleRules(rootDir, renderer),
  privateFiles(`${shared}/api`, [`${shared}/api/**`]),
  ...directories(rootDir, `${shared}/ui`).map((directory) =>
    privateFiles(directory, [`${directory}/**`]),
  ),
  ...directories(rootDir, `${shared}/lib`).map((directory) =>
    privateFiles(directory, [`${shared}/**`]),
  ),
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
