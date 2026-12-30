import { fileURLToPath } from 'node:url'
import { createConfig } from '@o-feod/oxlint-structure-plugin/configs'
import { defineConfig } from 'oxlint'

import { childModuleRules, directories, privateFiles } from './tooling/module-boundaries.mjs'

const rootDir = fileURLToPath(new URL('.', import.meta.url))
const clients = ['apps/mobile/src']
const appRoots = [...clients, 'apps/desktop/src']
const packages = [
  'packages/ui-dom',
  'packages/native-session',
  'packages/stores',
  'packages/assistant-client',
]

// Relative paths must stay inside the app or package. Workspace consumers use package exports.
const confine = [...appRoots, ...packages].map((root) => ({
  name: root,
  targets: [root + '/**'],
  allowedIn: [root + '/**'],
}))

const platforms = [
  ...['electron', 'electron/**', 'node:*', 'node:*/**', '@powersync/**', '@op-engineering/**'],
  ...['react-native', 'react-native/**', 'react-native-*', 'react-native-*/**', '@react-native/**'],
  ...['expo', 'expo/**', 'expo-*', 'expo-*/**', '@expo/**'],
]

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
    allowedIn: ['apps/desktop/**', 'packages/ui-dom/**'],
  },
  {
    // Electron main and the phone run the same code; what differs they hand to it.
    name: 'platforms in the shared Assistant',
    imports: platforms,
    allowedIn: ['apps/**', 'packages/!(assistant-client)/**', '**/*.test.ts'],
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
