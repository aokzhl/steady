# Start focus from a task and control it from another panel

A user starts a stopwatch from a task row, closes the workspace and pauses the same stopwatch from a compact panel. In this example, each user can have one unfinished focus session on the device. Closing a screen should release the screen's resources while the session keeps time.

## Start with one calculation

For a single stopwatch screen, the route identifies the task the user selected. A repeating task can appear several times, so its **occurrence ID** identifies the particular instance, such as Friday's practice session. The stopwatch computes elapsed time. Two files give the screen a public import and keep the calculation easy to check.

```ts
// modules/time-tools/elapsed-ms.ts
export function elapsedMs(startedAtMs: number, nowMs: number) {
  return nowMs - startedAtMs
}

// modules/time-tools/index.ts
export { elapsedMs } from './elapsed-ms'
```

Read both timestamps from the same monotonic clock. Starting at 800 ms and reading at 2,300 ms gives 1,500 ms. A test can supply those values directly.

## Add a second mode and one start command

The stopwatch sums active intervals. A Pomodoro also knows the length of its work interval and displays the remaining time. Both can pause. Starting either mode while an unfinished session exists returns `already-active`, even during a pause. Put that decision in the parent so every start goes through the same check.

```text
modules/time-tools/
  index.ts                   # Public entry for pages and other modules
  create-time-tools.ts       # Start, pause and finish commands
  commons/
    clock.ts                 # Clock used by both modes
  pomodoro/
    index.ts                 # Operations exposed to the parent
    start-pomodoro.ts
  stopwatch/
    index.ts
    start-stopwatch.ts
    elapsed-ms.ts            # The original calculation
```

These excerpts show the imports across the new boundaries.

```ts
// modules/time-tools/commons/clock.ts
export type Clock = { nowMs(): number }

// modules/time-tools/pomodoro/start-pomodoro.ts
import type { Clock } from '../commons/clock'

// modules/time-tools/create-time-tools.ts
import { startPomodoro } from './pomodoro'
import { startStopwatch } from './stopwatch'

// modules/time-tools/index.ts
export { createTimeTools } from './create-time-tools'
export type { TimeTools } from './create-time-tools'
export { elapsedMs } from './stopwatch'
```

Each mode uses the clock supplied to it. Stopwatch-only formatting can stay in `stopwatch/`. Its `index.ts` exports the moved `elapsedMs` function and the parent re-exports it. Existing consumers keep their `@/modules/time-tools` import through the move.

The parent claims the unfinished session and records the task occurrence ID in one atomic operation. Two projects opened in different windows for the same user share this rule. A separate check followed by a later write could allow both windows to start.

## Connect the task list to the command

The task list reports the selected occurrence. The workspace page supplies the action because it knows where to navigate on success. The time tools own the confirmed session. The page owns the feedback for the click. This example uses a private helper within one page. In a client with a single-file page policy, declare `createFocusAction` in the workspace page and call it there.

```ts
// pages/workspace/bind-workspace.ts
import { showTaskList } from '@/modules/tasks'
import { createFocusAction, type FocusLogin, type FocusView } from './create-focus-action'

export function bindWorkspace(login: FocusLogin, view: FocusView) {
  const route = new AbortController()
  const list = showTaskList({ onFocus: createFocusAction(route.signal, login, view) })
  return () => {
    route.abort()
    list.dispose()
  }
}
```

On a successful start, the action opens focus. A refusal such as `already-active` explains why the requested session could not start. Try the complete timer interaction with a controllable clock and a 25-minute Pomodoro interval.

1. Start the stopwatch from task A and advance 10 seconds. The focus screen shows A at `00:10`.
2. Pause and advance another 20 seconds. The reading stays at `00:10`. Starting a Pomodoro for B returns `already-active` and preserves A.
3. Resume, close the screen and reopen it five seconds later. It shows `00:15`. Finish A to free the slot.
4. Start the Pomodoro for B and advance five seconds. It shows `24:55` remaining and `00:05` active. Both readings hold while paused.

If a second start succeeds, trace both callers to the owner that claims the slot. If five seconds disappear on reopening, check whether closing the screen also released the timestamps.

## Handle a page or login change during start

A start can succeed after the user leaves. Other panels for that login still need the confirmed state. Only the originating page can open the focus screen or show feedback for this click. The action captures the route and login lifetimes when the page binds the list.

```ts
// pages/workspace/create-focus-action.ts
type StartResult = { ok: true } | { ok: false, reason: string }

export type FocusLogin = {
  readonly lifetime: AbortSignal
  readonly tools: {
    start(input: { mode: 'stopwatch', occurrenceId: string }): Promise<StartResult>
  }
  reportError(error: unknown): void
}

export type FocusView = {
  openFocus(): void
  showRefusal(reason: string): void
  showError(error: unknown): void
}

export function createFocusAction(route: AbortSignal, login: FocusLogin, view: FocusView) {
  const isCurrent = () => !route.aborted && !login.lifetime.aborted

  return async (occurrenceId: string): Promise<void> => {
    if (!isCurrent()) return
    let result: StartResult
    try {
      result = await login.tools.start({ mode: 'stopwatch', occurrenceId })
    } catch (error) {
      login.reportError(error)
      if (isCurrent()) view.showError(error)
      return
    }
    if (!isCurrent()) return
    if (result.ok) view.openFocus()
    else view.showRefusal(result.reason)
  }
}
```

Create a new login controller and a `tools` instance bound to that login's data at every sign-in. Sign-out synchronously aborts its controller. The old signal stays aborted even if the same user signs back in. Application diagnostics remain available to `reportError` after sign-out.

Call the cleanup returned by `bindWorkspace` when leaving the route, including when the router retains the component. If the login changes on the same page, clean up the old binding before binding the list to the new login. The list can await the action's `Promise<void>`. The action handles all feedback for that start.

Hold the `start` response and exercise each path.

| While the start is pending | What the user or diagnostics should observe |
| --- | --- |
| Keep the original route and login | A success opens focus once. A refusal shows its reason. A rejection displays an error and reports it to diagnostics. |
| Leave and reopen the same URL | The shared panel can see a confirmed start. The reopened route and its messages stay as they were. A late error still reaches diagnostics. |
| Keep the page mounted, sign out of A, sign in to B and back in to A | For each outcome, the new list stays open with its own messages. Its next click calls the new login's tools. |
| Invoke a saved handler after leaving or signing out | The start call count stays the same. |

## Coordinate separate windows, restarts and delivery

When windows share memory, create the time tools owner when the user's data scope opens. It survives route and project changes. For windows in separate processes, send their commands to one authority in the application process or storage service. Each window can use its own `tools` object to send commands, read snapshots and subscribe. Closing a window releases its subscription. A versioned snapshot and subscription let a newly opened window capture intervening changes and ignore older snapshots.

With persistent storage, enforce one unfinished session per owner using a uniqueness constraint and a transaction that checks and claims the slot. Pause and finish commands address a specific session ID so an old command cannot change the next session. Persist the time required by the product's recovery rules. For a restored paused session, show the saved active duration. Monotonic timestamps from different process runs do not share an origin.

If a start acknowledgement is lost, an empty slot cannot tell you whether another panel already finished the session. Look up the operation ID in the original account if the command service supports it. Retry only under a documented idempotency guarantee, with the same key and arguments within its validity period. When the outcome is still unknown, report that to the originating page if it remains current.

When a finished result needs uploading, persist the result and its pending delivery in one transaction. Reuse its ID for retries and update the saved result's delivery status on acknowledgement. To verify the integrated client, send concurrent starts from two windows and expect one success and one refusal. Close the successful window, pause the same session from the other and restart. Finish offline, then repeat delivery after a lost acknowledgement. The original account's history should contain one result throughout. Check a second account against its own history and pending deliveries.

## Further reading

- [Composition and lifetime](../references/composition-and-lifecycle.md)
