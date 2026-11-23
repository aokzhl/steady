# Data and command contracts

A query describes which data to read. A command asks the system to make a change. Decide what identifies a read, who can confirm a write, and which outcomes the caller can act on. A successful read can already be stale when the user submits a command.

## Define the read

- **Boundary.** The transport handles credentials, sending and cancellation. The endpoint adapter checks incoming data at runtime. The module gives checked fields their product names. Combine checking and mapping when the endpoint has one consumer. Reuse existing runtime validation when a client provides it.
- **Identity.** Include every input that changes the answer, including the caller's access scope. Give preloaders and screens one query definition so they read the same cache entry.
- **Lifetime.** Bind the transport and transient cache entries to the signed-in session. Release an observer when its screen closes. At sign-out, cancel remaining reads and clear that session's entries. Check the owner is still active before applying a late response. Persistent data needs a stable owner identity.

For room availability, the route loader and booking screen both call `booking.slots({ roomId, day })`. Its key includes the login scope, room and local date, so opening the screen can reuse the loader's answer. The adapter decodes an empty list as “no openings” and a record with a missing start time as an error. Showing an empty timetable for either response would hide a broken endpoint.

## Define the write

Let the system that commits the change enforce the current rule. Map each documented business refusal to a typed result so the UI can offer a specific recovery. Inspect that result before clearing a draft, navigating, or showing success. Report unexpected failures through the application's error handler.

A lost response can leave the outcome unknown. Preserve the draft and check the original operation's status when available. If the executor confirms it never applied the write, it can be submitted again. While the outcome is unknown, an automatic retry requires an idempotency guarantee. Use the original parameters, key and account while that guarantee is valid. An immediate read may have completed before the write.

## Apply it to a cart

The cart shows two mugs in stock. Before the shopper submits a request for two, another customer buys one. A documented `out-of-stock` result lets the form keep the draft and refresh the available quantity. A lost response calls for checking what the store actually committed.

Suppose two forms save different quantities and the store numbers each change to the cart line. The reply for four mugs at revision 12 arrives before the reply for three at revision 11. Both panels keep showing four. The form that submitted three keeps its draft and shows the shopper the newer quantity. Apply the same revision check to refreshes and subscriptions.

## Further reading

- [Editing cart quantity in two panels](../examples/cart-quantity.md)
- [Room availability and booking](../examples/booking-queries.md)
