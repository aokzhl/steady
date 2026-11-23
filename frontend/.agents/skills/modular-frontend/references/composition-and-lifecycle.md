# Composition and lifetime

Choose an owner by asking two questions. Who needs to see a change? Which event ends their need for it? Two booking panels can share updates to room availability while each keeps its own selected time slot. The module defines the behavior once. The application creates as many instances as the behavior requires.

## Give each piece of state a lifetime

| State or resource | Who creates it | When it ends |
| --- | --- | --- |
| Client transport and configuration | The application entry point in `app/` | Application shutdown, or sign-out for a transport bound to a login |
| Cached private availability | The login that owns the query cache | Sign-out retires the queries and releases the cache and subscriptions |
| Room and date in a shareable link | The route parses the URL and passes the selection to the module | Navigation supplies a new selection |
| Selected row and expanded details | Each panel instance | Closing the panel clears its selection |
| Booking draft | The form, or the parent shared by its steps | Confirmation or cancellation ends editing. A conflict keeps the draft open for review |

A local toggle can live beside its click handler. When a filter controls both the list and its result count, put the filter and selected ID in a panel model. Derive the visible rows and count from the latest availability and filter. A form draft has a different purpose. It preserves edits across a refresh, so decide when to create it, how to handle an updated record and when to discard it.

## Connect the dependency where its meaning is known

| Relationship | How to connect it | Example |
| --- | --- | --- |
| A module always needs the same product operation | Import the owner's public operation directly when the dependency goes in one direction | Checkout imports `readCart` from `@/modules/cart` to prepare every order. |
| A gesture means different things on different pages | Let the component report the gesture and let the page provide an action | A product list calls `onSelect(productId)`. One page adds the item to a cart and another selects it as a gift. |
| An operation relies on a runtime resource | Define the dependency in terms of the caller's needs and supply it when constructing the caller | Booking needs to read slots for a room and day. The login owns the authenticated transport |

Supplying that last dependency is **dependency injection**. Booking defines the read signature, including cancellation. The login passes a function bound to its transport. Tests can supply fixed data through the same signature.

```ts
import { createBookingQueries } from '@/modules/booking'

// Called when the login opens, with its own roomsApi.
const booking = createBookingQueries((selection, signal) =>
  roomsApi.readSlots(selection, signal)
)

// A module test supplies the response directly.
const testBooking = createBookingQueries(async () => [
  { slot_id: 'a1', starts_at_ms: 60000 },
])
```

## End work at the scope that started it

A booking panel starts a private read for room A. Selecting room B aborts A's signal and starts a new read. Before displaying either slots or an error, each handler checks its own signal. Even if the transport finishes A last, B's timetable stays visible. Closing the panel aborts its current private read. For a shared query, the panel releases its subscription and other subscribers can keep using the query.

Pair subscription setup with cleanup. Save the unsubscribe function when the panel opens and call it when it closes. If setup fails halfway through, release what it already acquired. If setup returns an unsubscribe function after the panel closes, run it immediately.

A workspace page starts a focus session and normally opens the timer on success. If the user leaves while the start is pending, the timer module still records a confirmed session for that login. The page checks that its original route and login are still active before navigating or showing feedback. A compact panel can now display the running timer while the user stays on their chosen page.

## Isolate private queries by login and server request

Give each login its own query scope. For example, the booking module builds the cache key `[loginScope, 'available-slots', roomId, day]`. The page supplies the room and day. Bind the transport to the same login, including credential refresh, so an old query always uses its original identity. When signing out, retire outstanding reads before releasing the old cache. Signing in again, even to the same account, creates a new scope. Guest data also needs its own scope. Follow the product's retention rules for durable history and pending writes.

For server-side rendering, create mutable user state per incoming request. Send the client the snapshot defined by the public contract and start UI subscriptions in the client instance. Render two users' requests concurrently and check that each receives only their own data.

## Further reading

- [Choosing where a screen action belongs](placement.md)
- [Switching rooms during a private read](../examples/panel-reads.md)
- [Leaving the page while a focus session starts](../examples/focus-session.md)
- [Room availability and booking](../examples/booking-queries.md)
- [Data and command contracts](state-and-api.md)
