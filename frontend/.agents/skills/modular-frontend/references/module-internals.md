# Inside a module

A module owns a product capability such as editing a cart. Its public entry tells other modules what they can use. Its internal organization helps the people changing that capability find its rules, state and effects.

## A complete two-file module

The shop header and the cart screen both display the number of units in the cart. For two mugs and one book, both must display three. The cart can publish a single calculation.

```ts
// modules/cart/item-count.ts
export function itemCount(lines: readonly { quantity: number }[]): number {
  return lines.reduce((count, line) => count + line.quantity, 0)
}

// modules/cart/index.ts
export { itemCount } from './item-count'
```

Both callers import `itemCount` from `@/modules/cart`. This function can operate on any cart passed to it. For a cart with changing state, create the model when its owner opens. Give the header and the cart screen the same signed-in cart instance so editing a quantity updates both counts.

## Choose folders by responsibility

Here is how the same cart might look once it supports editing, storage and two views.

```text
modules/cart/
  index.ts                     public cart operations and views
  domain/quantity.ts           allowed quantities
  api/write-quantity.ts        the store's wire format
  service/change-quantity.ts   validate and submit a change
  model/cart-line.ts           the last confirmed quantity
  ui/quantity-field.ts         draft text and feedback
```

| Folder | When it earns a place | In a cart |
| --- | --- | --- |
| `domain/` | A product rule or calculation can be expressed with values and tested independently of the UI, storage and network. | Decide which quantities are valid. Calculate the total. |
| `api/` | An external system speaks a different protocol or uses different names from the module. | Map the store's `stock_exceeded` reply to `out-of-stock`. Use an existing client directly when it already speaks the module's language. |
| `service/` | One user operation coordinates a rule with a write or several effects. | Validate the quantity before asking the store to save it. |
| `model/` | Consumers must observe the same changing value, or transitions require coordination. | Keep the latest confirmed revision of a cart line for both panels. |
| `ui/` | Someone needs to see the capability and interact with it. | Own the field's text while the shopper edits it and explain a stock refusal. |

Use the internal dependencies the work requires. A summary view can call the pure total function directly. A field can use the same quantity rule as the command. Other modules use the public entry, such as `@/modules/cart`. The module's `api/` directory is its private integration code.

## Follow one edit

A cart contains two mugs. The shopper types “3”, then clears the field. The draft is now empty, but the mini-cart should still show two. On submission, the command validates the requested number, the adapter obtains the store's result, and the model publishes a confirmed quantity to both panels. Each form owns its draft until its own submission is confirmed.

Keep a simple panel filter local, too. A panel with several controls can give them one view model that holds the filter and derives visible rows from the shared line data. Closing that panel releases its subscriptions.

## Further reading

- [Editing cart quantity in two panels](../examples/cart-quantity.md)
- [Choosing an instance's lifetime](composition-and-lifecycle.md)
- [Public APIs and submodules](module-boundaries.md)
