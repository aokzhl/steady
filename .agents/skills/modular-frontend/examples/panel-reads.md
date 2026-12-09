# Read the room selected in a booking panel

A user opens room A, then selects room B while A is still loading. If A finishes last, its timetable would replace B's. The panel owns the current selection, so it also decides which result it can display. The date stays fixed in this example.

## Open a room

Create a loader when the panel opens. The panel supplies `read` to fetch room availability, `show` to render it and `fail` to display a read error. Calling `select('A')` starts one read. When A is still selected, its result reaches `show`. Closing the panel calls `dispose()`. Reopening it creates a fresh loader, including when the user returns to the same room.

## Change the selection while a read is pending

Give each read its own abort signal. Selecting B retires A's request. Both success and error handlers check their signal so the selection stays correct even when the transport continues working after cancellation.

```ts
// modules/booking/model/room-loader.ts
export function createRoomLoader<T>(
  read: (roomId: string, signal: AbortSignal) => Promise<T>,
  show: (data: T) => void,
  fail: (error: unknown) => void,
) {
  let closed = false
  let current: AbortController | undefined

  async function select(roomId: string) {
    if (closed) return
    const previous = current
    const request = new AbortController()
    current = request
    previous?.abort()
    // An abort listener can close the panel before the next read begins.
    if (request.signal.aborted) return
    let data: T
    try {
      data = await read(roomId, request.signal)
    } catch (error) {
      if (!request.signal.aborted) fail(error)
      return
    } finally {
      if (current === request) current = undefined
    }
    if (!request.signal.aborted) show(data)
  }

  function dispose() {
    closed = true
    current?.abort()
    current = undefined
  }

  return { select, dispose }
}
```

The loader assigns `current` before aborting the previous request because an abort listener runs synchronously and can close the panel in that call. Marking the loader closed before aborting also prevents a queued selection from starting more work after disposal.

## Check timing and ownership

Use deferred responses so each check controls the order of events.

| Action | Observable result |
| --- | --- |
| Open A, select B, resolve B, then resolve or reject A | B stays visible. A late error for A leaves B's messages alone. An error for the current room reaches `fail`. |
| Start A, close the panel twice and call a saved selection handler for B | Only A reached the transport. Its signal is aborted. A late response or error produces no UI update. A reopened panel accepts fresh results. |
| Make A's abort listener close the panel, then select B | Only A reached the transport. The loader retires B before it starts. |
| Open one room in two panels using a shared availability query and select different slots | Both receive availability updates and keep their own selections. Closing one releases only its subscription. |
| Refresh availability while a user edits a booking | The form keeps the draft. On confirmation, the booking command checks whether the slot is still available. |

The last two checks exercise the surrounding booking UI. Give both panels the same availability query for that login, room and day. Give each open form its own selected slot. If a different user books the slot before submission, refresh the shared availability and let the originating form ask for a new selection.

## Further reading

- [Room availability and booking](booking-queries.md)
- [Composition and lifetime](../references/composition-and-lifecycle.md)
