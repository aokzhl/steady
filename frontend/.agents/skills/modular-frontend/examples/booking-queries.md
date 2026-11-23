# Worked example — room availability and booking

A route opens a meeting room on a particular date. The page can preload availability and the screen can reuse it. A slot may disappear between selection and submission, so booking has its own outcome even when the last availability read succeeded.

## Decode availability at the boundary

Only booking consumes this endpoint. Its adapter validates the response and converts each wire record into a `Slot`. An empty list means the room has no openings that day. A missing time or a malformed list means availability is unknown. Keeping those outcomes distinct lets the screen explain whether changing the date will help.

```ts
// modules/booking/api/read-slots.ts
export type Slot = { id: string; startsAtMs: number }

export function decodeSlots(payload: unknown): Slot[] {
  if (!Array.isArray(payload)) throw new Error('Expected a list of slots')

  return payload.map((entry: unknown) => {
    if (
      typeof entry !== 'object' || entry === null ||
      !('slot_id' in entry) || typeof entry.slot_id !== 'string' ||
      !('starts_at_ms' in entry) || typeof entry.starts_at_ms !== 'number' ||
      !Number.isSafeInteger(entry.starts_at_ms)
    ) {
      throw new Error('Invalid slot in availability response')
    }
    return { id: entry.slot_id, startsAtMs: entry.starts_at_ms }
  })
}
```

If a generated endpoint client already validates incoming JSON at runtime, map its checked fields to `Slot` directly. When several modules consume the same endpoint, they can share its wire decoder in `shared/api/rooms` and keep their own product interpretations.

## Share a query for one signed-in session

The result depends on the caller's access, the room, and the day in the room's local time. The session owner supplies a transport bound to that session. Both the route loader and the screen call `booking.slots({ roomId, day })` on the same instance. The loader can warm the cache entry that the screen observes.

```ts
// modules/booking/create-booking-queries.ts
import { decodeSlots } from './api/read-slots'

export type SlotSelection = Readonly<{ roomId: string; day: string }>
type ReadSlots = (selection: SlotSelection, signal: AbortSignal) => Promise<unknown>

export function createBookingQueries(readSlots: ReadSlots) {
  const lifetime = new AbortController()
  const cachePrefix = ['available-slots', crypto.randomUUID()] as const

  function slots({ roomId, day }: SlotSelection) {
    return {
      key: [...cachePrefix, roomId, day] as const,
      async load(signal: AbortSignal) {
        const request = AbortSignal.any([lifetime.signal, signal])
        request.throwIfAborted()
        const payload = await readSlots({ roomId, day }, request)
        request.throwIfAborted()
        return decodeSlots(payload)
      },
    }
  }

  return { slots, cachePrefix, dispose: () => lifetime.abort() }
}

// modules/booking/index.ts
export { createBookingQueries } from './create-booking-queries'
export type { SlotSelection } from './create-booking-queries'
```

The random prefix scopes transient cache entries to one login. Refreshing credentials for the same session keeps the instance. Signing in again, even to the same account, creates a new instance and transport. A cache created and disposed with each session already provides this isolation. Persistent data needs a stable owner identity such as an account or guest workspace ID.

Closing a screen releases its observer. Other screens with the same query can keep receiving updates. At sign-out, detach remaining observers, call `dispose()`, then use the cache's API to cancel queries and remove entries under `cachePrefix`. The first abort check prevents a disposed factory from starting another request. The second rejects a late success even when the transport ignores cancellation.

## Interpret the booking result before changing the screen

A confirmed booking includes its ID. For this endpoint, HTTP 409 with the documented body code `SLOT_TAKEN` means the slot was taken. Validate both before returning the typed refusal below. Unexpected status codes, decoding failures and transport errors reach the operation's error handler. The server checks availability atomically when it writes the booking.

```ts
type BookingResult =
  | { ok: true; bookingId: string }
  | { ok: false; reason: 'slot-taken' }
```

| What arrives | What the caller does |
| --- | --- |
| Confirmation with `bookingId` | Refresh availability and the user's bookings. Show confirmation or close the originating form if it is still open in the same session. |
| `slot-taken` | Explain that the time was taken, clear that selection and refresh availability. Keep the room and date. |
| Connection lost after sending | Keep the selection and show that confirmation is pending. Look up the original command by ID if supported. An empty booking history can precede the original commit. |
| Cancelled availability read after navigation | Keep the active screen's data and let it complete its own load. |

A resolved promise can carry a typed refusal. Inspect `BookingResult` before closing the form or showing success. A definitive status that the command did not apply permits another attempt. If its outcome is unknown, retry automatically only when the executor guarantees idempotency for the original key, parameters and account, within the guaranteed window. Without a safe replay or status lookup, preserve the input and leave the status unconfirmed.

## Exercise the consumers

- Give the decoder `[]`, then a record missing `starts_at_ms`. Only the first input can produce the “no openings” state.
- Take the selected slot between displaying availability and submitting. The form keeps the room and date, refreshes slots, and shows the refusal.
- Hold a read from session A, sign in to B, read the same room and day, then deliver B's reply followed by A's. The active cache and screen must keep B's slots. Repeat with a fresh login to A and with a transport that ignores cancellation.
- Call `load` through the old factory after sign-out. It must reject as cancelled before making a transport call.

## Further reading

- [Data and command contracts](../references/state-and-api.md)
- [Composition and lifetime](../references/composition-and-lifecycle.md)
- [Leaving the page while a focus session starts](focus-session.md)
- [HTTP retry semantics](https://www.rfc-editor.org/rfc/rfc9110.html#section-9.2.2)
