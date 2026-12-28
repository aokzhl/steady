import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

export function directories(rootDir, path) {
  const absolute = join(rootDir, path)
  if (!existsSync(absolute)) return []
  return readdirSync(absolute, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => `${path}/${entry.name}`)
}

export function privateFiles(directory, allowedIn) {
  return {
    name: `${directory} public entry`,
    targets: [`${directory}/!(index.ts)`, `${directory}/*/**`],
    allowedIn,
  }
}

// FeOD discovers children in a nested modules directory. Steady uses direct children.
const moduleSegments = new Set([
  'api',
  'commons',
  'domain',
  'lib',
  'model',
  'modules',
  'pages',
  'service',
  'ui',
])
const directoryName = (directory) => directory.split('/').at(-1)
export function childModuleRules(rootDir, source) {
  const rules = []
  for (const parent of directories(rootDir, `${source}/modules`)) {
    const children = directories(rootDir, parent).filter(
      (child) =>
        !moduleSegments.has(directoryName(child)) && existsSync(join(rootDir, child, 'index.ts')),
    )
    if (!children.length) continue

    const compositionFiles = (excluded) => [
      `${parent}/*`,
      `${parent}/!(${['commons', ...excluded.map(directoryName)].join('|')})/**`,
    ]
    rules.push({
      name: `${parent} composition`,
      targets: [`${parent}/index.ts`],
      allowedIn: [
        ...compositionFiles(children),
        `${source}/{app,pages}/**`,
        `${source}/modules/!(${directoryName(parent)})/**`,
      ],
    })
    // What binds the children together is not theirs to know: they name what they need of it by a type.
    rules.push({
      name: `${parent} composition files`,
      targets: [...moduleSegments]
        .filter((segment) => segment !== 'commons')
        .map((segment) => `${parent}/${segment}/**`),
      allowedIn: compositionFiles(children),
    })
    for (const child of children) {
      rules.push(privateFiles(child, [`${child}/**`]), {
        name: `${child} owner`,
        targets: [`${child}/index.ts`],
        allowedIn: compositionFiles(children.filter((other) => other !== child)),
      })
    }
  }

  return rules
}
