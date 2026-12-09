import { fileURLToPath } from 'node:url'
import { createConfig } from '@o-feod/oxlint-structure-plugin/configs'
import { defineConfig } from 'oxlint'

import { childModuleRules, directories, privateFiles } from './tooling/module-boundaries.mjs'

const rootDir = fileURLToPath(new URL('.', import.meta.url))
const clients = ['apps/web/src', 'apps/mobile/src']
const appRoots = [...clients, 'apps/desktop/src']
const packages = ['packages/ui-dom', 'packages/native-session']

// Relative paths must stay inside the app or package. Workspace consumers use package exports.
const confine = [...appRoots, ...packages].map((root) => ({
  name: root,
  targets: [root + '/**'],
  allowedIn: [root + '/**'],
}))

const mainModules = directories(rootDir, 'apps/desktop/src/main/modules')
confine.push(
  ...mainModules.map((module) => privateFiles(module, [module + '/**'])),
  ...clients.flatMap((source) => childModuleRules(rootDir, source)),
  ...clients.flatMap((source) =>
    directories(rootDir, source + '/shared/ui').map((component) =>
      privateFiles(component, [component + '/**']),
    ),
  ),
  {
    name: 'DOM components',
    imports: ['@steady/ui-dom', '@steady/ui-dom/**'],
    allowedIn: ['apps/{desktop,web}/**', 'packages/ui-dom/**'],
  },
)

const config = createConfig(
  {
    roots: Object.fromEntries(
      [...appRoots, ...packages].map((root) => [root, { aliasRoot: root }]),
    ),
    rootDefault: {
      aliasPrefix: '@',
      layers: {
        app: { role: 'app', imports: ['app', 'pages', 'modules', 'shared'] },
        pages: { role: 'pages', imports: ['modules', 'shared'] },
        modules: { role: 'modules', imports: ['modules', 'shared'] },
        shared: { imports: ['shared'] },
      },
      modules: { publicEntries: ['index.ts'], requirePublicEntry: true },
      submodules: { visibility: 'parent-only', parentImports: 'public' },
      cycles: { modules: true, files: true, types: 'include' },
      extra: { confine },
    },
  },
  { rootDir, preset: 'recommended' },
)

export default defineConfig({
  jsPlugins: config.jsPlugins,
  rules: { 'feod-structure/confine': config.rules['feod-structure/confine'] },
  overrides: [{ files: clients.map((root) => root + '/**'), rules: config.rules }],
})
