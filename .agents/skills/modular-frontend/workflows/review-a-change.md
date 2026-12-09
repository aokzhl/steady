# Review a modular frontend change

A useful architecture finding names a consumer, a promise and a way that promise can break. A reviewer should be able to follow the path and reproduce the consequence.

## Trace one user action

1. Read the target client's accepted conventions. Identify the action, its caller and the module that decides the outcome.
2. Follow imports and re-exports to their implementations. Check that the caller uses a published entry, dependencies run in one direction, and a nested module is reached through its parent.
3. Identify the owner of confirmed data and of each draft or selection. If an action waits, check who can still update a view after it closes or the account changes.
4. Exercise the smallest boundary that includes the suspected defect. Record the observed result and the smallest change that would restore the promise.

## Does the public operation protect its rule?

Imagine removing the cart's quantity command. Which facts would each caller have to learn? If the catalog and saved list both check the quantity limit and decide how to handle a refusal, the command has left its callers responsible for the rule. Put the decision inside the command and call it directly with an excessive quantity. Both views should receive the same refusal. They can still present it differently.

## Pick the check that can catch the defect

| Suspected defect | Check |
| --- | --- |
| A paused timer keeps accumulating time | Advance a controlled clock inside the timer and read the paused value. |
| Two modes each allow themselves to start | Call the parent's public start operation twice and verify one active session. |
| Clicking the second task starts the first | Click the real second row and inspect the session's task ID. A fake click handler would skip the wiring under review. |
| Two windows each claim the timer | Start in both clients concurrently. Close the winning window and pause the same session from the other. Exercise the real process or storage boundary. |
| A private change breaks a public package | Install the built artifact into its consumer and compile the supported import. |

## Write the finding

**Example.** “Opening a saved order from its URL reads the active cart's subtotal. With an empty cart it charges 490 cents for an order that qualifies for free shipping. Pass the saved order's discounted subtotal to the public shipping calculation and test the direct URL.”

A deep import can also justify a precise finding. For example, checkout imports `CartSnapshot` from `@/modules/cart/model/cart-snapshot`. Moving that private file would break checkout's build. Change the import to `import type { CartSnapshot } from '@/modules/cart'`, where the cart already exports the same type. Additional internal folders earn their place when they solve an observed ownership problem.

## Further reading

- [Public APIs and submodules](../references/module-boundaries.md)
- [Moving the shipping calculation into its own module](migrate-a-module.md)
