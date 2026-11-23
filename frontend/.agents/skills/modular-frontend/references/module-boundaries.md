# Public APIs and submodules

A **public entry** names the operations, views and types another owner may use. A **submodule** is a capability inside a larger one, with an entry for its immediate parent. Its entry can be public to the parent and private to the rest of the application.

## Independent modules

Checkout needs a snapshot of the cart. Define what it may read at the cart's entry.

```ts
// modules/cart/index.ts
export { readCart } from './service/read-cart'
export type { CartSnapshot } from './model/cart-snapshot'

// modules/checkout/prepare-order.ts
import { readCart, type CartSnapshot } from '@/modules/cart'
```

An external import of `@/modules/cart/model/cart-snapshot` assumes the cart will keep a private filename. Inside `cart/service/read-cart.ts`, a relative import from `../model/cart-snapshot` is appropriate. Importing through its own public entry can send a module back through a file that imports it.

Publish what a caller needs. An explicit command such as `addItem` can enforce a quantity limit. Exporting a mutable store would let callers bypass that rule. A wildcard re-export can accidentally publish new private helpers on the next change.

## A segment, a child or a sibling?

| Relationship | Shape | Example |
| --- | --- | --- |
| Files have the same technical role inside one capability | Internal segment | Cart form views in `cart/ui/` |
| One capability coordinates narrower capabilities | Direct child directories with entries for the parent | `time-tools/pomodoro/` and `time-tools/stopwatch/` |
| A private detail is useful to several children | `commons/` in their nearest parent | Both time tools depend on the same clock contract |
| Several independent capabilities need a rule with its own lifecycle | Independent module with a public entry | An interval log that supports both timer results and manual corrections |

```text
modules/time-tools/
  index.ts
  create-time-tools.ts
  commons/clock.ts
  pomodoro/index.ts
  stopwatch/index.ts
```

| Caller | Import that fits | Boundary violation to look for |
| --- | --- | --- |
| Report page | `@/modules/time-tools` | `@/modules/time-tools/stopwatch` reaches past the parent |
| Parent implementation | `./pomodoro` | `./pomodoro/start-pomodoro` skips the child's entry |
| Pomodoro implementation | `../commons/clock` | `../stopwatch` couples siblings. `..` reaches back into the parent's facade |
| Clock in `commons/` | Its own minimal clock interface | Importing from `../stopwatch` or `../create-time-tools` makes the shared detail depend on its consumers |

Apply the same boundary to type imports and re-exports. If a report needs completed intervals, expose a read operation from `@/modules/time-tools`. Route both modes' start requests through the parent as well. When the stopwatch is active, starting a Pomodoro through the parent returns `already-active` and the stopwatch keeps its session.

## Resolving a cycle

Suppose `reports` needs completed intervals from `time-tools`. The timer screen also imports `reports` to open the report. Both imports can use public entries and still form a cycle. Keep the data dependency from reports to time tools. Move navigation to the composing page and pass an `onOpenReport` action to the timer screen. A report should now open with the timer screen closed.

A second case involves payment. Checkout reads a cart, and the cart imports a checkout result to remove paid items. Give the cart an operation that consumes its reservation for a specific order ID. Checkout calls it on payment confirmation. In a shop that reserves order quantities, test what happens when a second mug is added after payment starts and confirmation arrives twice. Only the reserved mug should be removed. Preserve the shop's own reservation policy when choosing the operation.

Extract a third module when it owns an independently useful rule. A journal that supports manual corrections is one such owner. Time tools can record completed intervals there, and reports can read the corrected intervals from its entry. The journal can accept both kinds of update independently of its callers.

## Further reading

- [Start focus from a task and control it from another panel](../examples/focus-session.md)
- [Composition and lifetime](composition-and-lifecycle.md)
