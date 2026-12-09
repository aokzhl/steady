# Shared code and UI kits

**Shared** holds technical capabilities that product modules can use through a stable interface. A **UI kit** supplies reusable controls and their interaction contracts. For a checkout button, the kit owns keyboard activation, the disabled state and the appearance. Checkout owns the rule that determines whether the customer may place the order.

## Choose the scope

| Need | Usual home | Example |
| --- | --- | --- |
| Reusable interaction or layout | `shared/ui/` or the platform UI kit | Button, dialog, date input, two-column layout |
| Technical access to an external system | `shared/api/` | Session-bound transport, generated client, wire-format validation |
| Independent library used by several callers | A named directory in `shared/lib/` | Formatting a calendar date |
| Application configuration or locale support | `shared/config/`, `shared/i18n/` | Service URL, locale and number formatting |
| Code used only by several children of one module | Their parent's `commons/` | A clock contract for the two timer modes |

Shared segments can use each other when the dependency is one-way. An API adapter may read a service URL from configuration. If a helper uses an order's eligibility rules, its owner is still the orders module.

## What does a button publish?

```text
shared/ui/button/
  index.ts      Public entry
  button.tsx    Interaction and rendering
  styles.ts     Private styling for each variant
```

```ts
// shared/ui/button/index.ts
export { Button } from './button'
export type { ButtonProps } from './button'

// shared/ui/button/button.tsx
import { buttonStyles } from './styles'

// shared/ui/dialog/dialog.tsx
import { Button, type ButtonProps } from '@/shared/ui/button'
```

The dialog can ask for a public `variant` such as `quiet`. Importing `@/shared/ui/button/styles` or `../button/button` from the dialog bypasses the entry. Even another component in Shared is an external caller of the button. If both controls need the same focus color, publish the color as a semantic token. The class names in `styles.ts` can then change independently.

## Sharing across platforms

Two browser clients using the same rendering technology may share a component implementation. Desktop and native mobile clients can share token meanings, command types and domain calculations while using controls appropriate to each platform. Keep keyboard behavior, touch handling and platform APIs with the implementation that supports them.

When shipping a package, give each consumer a declared entry such as `@example/ui-dom/button`. Inspect everything reachable from that entry. Suppose mobile needs the duration calculation in a desktop package whose root also exports a file reader. Publish a `/minutes` entry that leads directly to the calculation. Existing desktop callers can keep their root import. Build the mobile client against the packed library and check that its graph contains only the calculation and its portable dependencies.

## Further reading

- [Add a mobile entry to a desktop package](../examples/package-entry-points.md)
