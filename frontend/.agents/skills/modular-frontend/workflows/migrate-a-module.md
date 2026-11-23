# Move behavior to a new module

Use this workflow when an existing capability changes owners. The migration is complete when the intended callers work through the new contract and users opening older entry points still get the behavior they were promised.

## 1. Capture the current contract

Find imports by symbol and path, including deep imports, re-exports, test doubles and clients outside the repository. Record arguments, units, return type, errors and side effects. Pick a real consumer that would expose a behavioral change.

**Running example.** A store used to calculate shipping inside its cart. Customers can now open a saved order by URL with an empty cart. Shipping costs 490 cents below a discounted subtotal of 5,000 cents and is free from 5,000 cents. Cart and order both need that rule. A separate shipping module can accept the subtotal without reconstructing a cart.

## 2. Introduce the new entry and preserve the old paths

```ts
// modules/shipping/delivery-fee.ts
export function deliveryFee(discountedSubtotalCents: number): number {
  return discountedSubtotalCents >= 5_000 ? 0 : 490
}

// modules/shipping/index.ts
export { deliveryFee } from './delivery-fee'

// modules/cart/calculate-shipping.ts — compatibility for existing direct callers
export { deliveryFee } from '@/modules/shipping'

// modules/cart/index.ts — the original public name
export { deliveryFee } from './calculate-shipping'
```

There is one formula throughout the migration. The temporary dependency goes from cart to shipping. The new module can calculate a fee with only the saved order's subtotal.

## 3. Migrate one real caller

Switch the order page to `import { deliveryFee } from '@/modules/shipping'`. Pass its saved, discounted subtotal in cents. Open the order by URL with an empty cart. An import test or a type check alone would miss a caller passing today's cart subtotal or an amount in whole currency units.

| Input | Expected through each supported entry |
| --- | --- |
| Discounted subtotal of 4,999 cents | 490 cents |
| Discounted subtotal of 5,000 cents | 0 cents |
| Subtotal of 5,100 before discount and 4,900 after | Cart and saved order both show 490 cents |

## 4. Retire the bridge

Migrate the remaining callers, rerun the same cases, and search for both obsolete paths again. Remove the bridge when internal consumers have moved and external compatibility obligations allow it. If the cart ships as a package, install the packed release into a client that still imports the old shipping calculation. A discounted subtotal of 4,999 cents should still cost that client 490 cents for as long as its import is supported.

## Further reading

- [Preserving an existing desktop package entry while adding a mobile one](../examples/package-entry-points.md)
