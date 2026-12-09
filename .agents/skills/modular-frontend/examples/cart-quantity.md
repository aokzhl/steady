# Worked example — editing cart quantity in two panels

A cart contains two mugs. A shopper opens the cart and a side panel, then types “3” in one and “4” in the other. Each form owns what the shopper typed. Both panels need the same confirmed quantity, even when the store replies out of order.

## Apply the quantity rule to every order

The store accepts 1–20 whole units per line, whether the shopper edits a field or repeats an order. The command and the field can both use this rule. A display constraint such as the width of the field belongs to the UI.

```ts
// modules/cart/domain/quantity.ts
export const quantityRange = { min: 1, max: 20 } as const

export function isOrderQuantity(value: number): boolean {
  return Number.isInteger(value) && value >= quantityRange.min && value <= quantityRange.max
}
```

## Translate the store's reply

The store assigns each committed change a strictly increasing revision for that line. The same revision always identifies the same quantity. In this example the injected client already validates the wire format. The adapter translates the store’s reply into a confirmed cart snapshot or an out-of-stock result.

```ts
// modules/cart/api/write-quantity.ts
type WireReply =
  | { status: 'updated', confirmed_quantity: number, revision: number }
  | { status: 'stock_exceeded' }

type SendQuantity = (itemId: string, quantity: number) => Promise<WireReply>

export type QuantitySnapshot = Readonly<{ quantity: number; revision: number }>
export class WriteOutcomeUnknown extends Error {}

export type WriteResult =
  | { kind: 'saved', snapshot: QuantitySnapshot }
  | { kind: 'out-of-stock' }

export function createQuantityWriter(send: SendQuantity) {
  return async (itemId: string, quantity: number): Promise<WriteResult> => {
    const reply = await send(itemId, quantity)
    if (reply.status === 'stock_exceeded') return { kind: 'out-of-stock' }
    return {
      kind: 'saved',
      snapshot: { quantity: reply.confirmed_quantity, revision: reply.revision },
    }
  }
}
```

The injected sender reports a documented loss of confirmation with `WriteOutcomeUnknown`. An unexpected client or decoding error keeps its type for diagnostics. When the client returns unvalidated data, check the status and the fields it requires before passing the result to this adapter. An `updated` reply missing its revision cannot safely update the confirmed line.

## Validate before writing

Calling the rule from the command covers every entry point, including a keyboard shortcut. The store checks its current limit and stock when committing the write, so an allowed quantity can still receive `out-of-stock`.

```ts
// modules/cart/service/change-quantity.ts
import { isOrderQuantity } from '../domain/quantity'
import type { WriteResult } from '../api/write-quantity'

type WriteQuantity = (itemId: string, quantity: number) => Promise<WriteResult>
type ChangeResult = WriteResult | { kind: 'invalid-quantity' }

export function createChangeQuantity(write: WriteQuantity) {
  return async (itemId: string, quantity: number): Promise<ChangeResult> => {
    if (!isOrderQuantity(quantity)) return { kind: 'invalid-quantity' }
    return write(itemId, quantity)
  }
}
```

## Share the confirmed value

The two forms submit 3 and 4. The store commits revisions 11 and 12, but the reply for revision 12 arrives first. All sources of confirmed data, including reads, writes and subscriptions, go through the same revision check. Other subscribers must still see a confirmed change if one panel fails to render.

```ts
// modules/cart/model/cart-line.ts
import type { QuantitySnapshot } from '../api/write-quantity'
import type { createChangeQuantity } from '../service/change-quantity'

export function createCartLine(
  itemId: string,
  initial: QuantitySnapshot,
  change: ReturnType<typeof createChangeQuantity>,
  reportListenerError: (error: unknown) => void = console.error,
) {
  let current = initial
  const changes = new EventTarget()

  function accept(snapshot: QuantitySnapshot) {
    if (snapshot.revision <= current.revision) return
    current = snapshot
    changes.dispatchEvent(new Event('change'))
  }

  function subscribe(listener: () => void) {
    function notify() {
      try {
        listener()
      } catch (error) {
        reportListenerError(error)
      }
    }
    changes.addEventListener('change', notify)
    return () => changes.removeEventListener('change', notify)
  }

  return {
    get current() { return current },
    subscribe,
    accept,
    async save(quantity: number) {
      const result = await change(itemId, quantity)
      if (result.kind === 'saved') accept(result.snapshot)
      return result
    },
  }
}
```

The cart owner creates one line per item ID per signed-in session. Each panel subscribes, registers its own cleanup, and reads the current snapshot on mount. Registering a listener alone would miss the initial value.

```ts
const renderQuantity = () => panel.showConfirmedQuantity(line.current.quantity)
panel.onClose(line.subscribe(renderQuantity))
renderQuantity()
```

Keep drafts in their forms when a newer snapshot arrives. A duplicate or older revision keeps the current snapshot's identity and emits no change. If the app already has a cache that owns the line, apply the same revision check to its entry and subscribe to that entry. Sign-out releases the old panels' subscriptions. The next session gets its own lines and transport.

In this store each accepted write sets an absolute quantity. If overwriting a concurrent edit would break a product rule, include the base revision with the write and have the store compare and update atomically. A form can detect staleness before submission, but another write can still arrive before the server commits.

## Keep the draft until its outcome is clear

On opening, initialize each form's text and base revision from the same `line.current` snapshot. The form can then represent an empty field while both panels still display the confirmed quantity. Disable editing during submission. Give each opening its own form object whose `isOpen()` becomes false when the form closes or the session ends.

```ts
// modules/cart/ui/quantity-field.ts
import { WriteOutcomeUnknown } from '../api/write-quantity'
import { quantityRange } from '../domain/quantity'
import type { createCartLine } from '../model/cart-line'

type QuantityForm = {
  draft: string
  baseRevision: number
  pending: boolean
  needsReview: boolean
  isOpen(): boolean
  showError(message: string): void
  close(): void
}

export async function submitField(
  line: ReturnType<typeof createCartLine>,
  form: QuantityForm,
  reportUnexpected: (error: unknown) => void,
) {
  if (form.pending || form.needsReview || !form.isOpen()) return
  if (form.baseRevision !== line.current.revision) {
    form.needsReview = true
    return form.showError(`The quantity changed. The current quantity is ${line.current.quantity}.`)
  }
  form.pending = true
  try {
    const value = form.draft.trim() === '' ? NaN : Number(form.draft)
    const result = await line.save(value)
    if (!form.isOpen()) return
    switch (result.kind) {
      case 'invalid-quantity':
        return form.showError(`Enter a whole number from ${quantityRange.min} to ${quantityRange.max}.`)
      case 'out-of-stock':
        return form.showError('There are too few in stock. Choose a smaller quantity.')
      case 'saved':
        if (result.snapshot.revision === line.current.revision) return form.close()
        form.needsReview = true
        return form.showError(`Another change was saved. The current quantity is ${line.current.quantity}.`)
    }
  } catch (error) {
    const uncertain = error instanceof WriteOutcomeUnknown
    if (!uncertain) reportUnexpected(error)
    if (form.isOpen()) {
      form.needsReview = true
      form.showError(uncertain
        ? 'The store has not confirmed the change. Check the cart before trying again.'
        : 'Something went wrong while saving. Check the cart before trying again.')
    }
  } finally {
    form.pending = false
  }
}
```

A stock refusal leaves the field editable. A stale draft or uncertain write leaves the form open for review. Compare the draft with a fresh snapshot and check the final command status if available. A read can finish before a pending write commits. Retry an uncertain write automatically only under the executor's idempotency guarantee, with the original operation key, parameters and account while the guarantee holds. Once the user has reconciled the result and chooses to submit a new write, update `baseRevision` and clear `needsReview`.

## Exercise the consumers

| Action | Observable result |
| --- | --- |
| Call the command with 21 using a writer that counts calls. Then submit 3 through the form with a writer that reports a stock refusal. | The first call returns `invalid-quantity` without writing. The second returns `out-of-stock`. The form keeps the draft. |
| Open two panels, save once, close one panel and update again. Deliver a duplicate and an older revision. | Both panels see the first update. Only the open panel sees the next one. The duplicate and the older snapshot preserve the current reference and listener call counts. |
| Deliver revision 12 for 4 before revision 11 for 3. | The confirmed value stays 4. The form that submitted 3 stays open with its draft and a conflict message. |
| Lose the response to a write. Repeat with an unexpected exception. | In each case the form clears its pending state and requests review. The unexpected exception reaches diagnostics even if the form has closed. |
| While saving, sign out of A, sign in to B and open the same item ID. | The late result from A cannot update B's line, close B's form or replace its draft. |

## Further reading

- [Inside a module](../references/module-internals.md)
- [Data and command contracts](../references/state-and-api.md)
