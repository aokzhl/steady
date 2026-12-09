# Add a mobile entry to a desktop package

**Situation.** A desktop client reads a saved work plan and displays its duration. A mobile client needs the same calculation. Four intervals of 25 minutes should give 100 minutes on either device. Only the desktop process reads a local file.

## Why the existing entry breaks the mobile build

```ts
// packages/focus-plan/index.ts
export { plannedWorkMinutes } from './planned-work-minutes.js'
export { readPlanFile } from './read-plan-file.js' // imports node:fs
```

A mobile bundler can reach the file adapter when it resolves the root module, even when the mobile screen imports just the calculation. Removing the file reader from the root would break released desktop callers. There are two contracts to preserve.

## Publish explicit entry points

Leave both root exports in place. Add a direct entry for the calculation and a dedicated Node entry for the file adapter. Both desktop entries can reuse the existing implementation.

```json
{
  "type": "module",
  "exports": {
    ".": "./dist/index.js",
    "./minutes": "./dist/planned-work-minutes.js",
    "./node": "./dist/read-plan-file.js"
  }
}
```

This ESM package previously supported only its root. When adopting an exports map in a real package, retain previously supported paths and loading conditions. Ship each target file and its declarations. In this example each JavaScript file has a matching adjacent `.d.ts`.

## Check the release from its consumers

Pack the library and install the same archive into three consumers. Use each client's normal type checker and resolver. A workspace alias directly to the source skips the published entry and can hide a missing file.

| Consumer | Import | Observable result |
| --- | --- | --- |
| Existing desktop | Both functions from `@example/focus-plan` | The original caller reads the fixture file and calculates 100 minutes. |
| Migrated desktop | File reader from `@example/focus-plan/node`, calculation from `@example/focus-plan/minutes` | The new caller reads the same file and gets the same result. |
| Native mobile | Calculation from `@example/focus-plan/minutes` | Both target builds resolve the entry, the graph excludes the file adapter and the plan totals 100 minutes. |

Retire a formerly supported export after migrating known callers and satisfying the package's published compatibility policy.

## Further reading

- [Node.js package entry points](https://nodejs.org/api/packages.html#package-entry-points)
- [Shared code and UI kits](../references/shared-and-ui.md)
- [Moving behavior to a new module](../workflows/migrate-a-module.md)
