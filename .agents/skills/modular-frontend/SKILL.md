---
name: modular-frontend
description: Decide where frontend code and state belong when adding a feature, fixing a bug, reviewing a change, or planning a refactor. Use for questions about what data a screen should receive, how screens share state and actions, which UI belongs in a shared package, and what a feature module should expose. Applies to mobile, web, and desktop clients.
---

# Modular frontend

Organize a frontend around the capabilities its users need. A **module** owns a capability, including the rules that must hold from every screen. A **layer** tells you what kind of decision belongs there and which other code may depend on it.

Consider a task list with a “Start focus” button on each row. Pressing the button requests a session for that task. Within this client, only one session can be active at a time.

```text
src/
  app/                     Starts this client and registers its routes
    routes.ts
  pages/                   Connects capabilities on a particular screen
    tasks/task-page.ts
  modules/                 Owns product rules, operations, state and UI
    tasks/index.ts
    focus/index.ts
  shared/                  Supplies reusable controls and technical services
    ui/button/index.ts
```

The paths use lowercase names such as `focus` and `order-history`. In the snippets, `@/` means `src/`. The route and view functions illustrate the wiring. Use the equivalent interfaces in the target client.

## app/ — start and connect the client

App chooses which screen opens at an address, creates dependencies with the right lifetime, and disposes of them when that lifetime ends. Here the task list and the focus screen must see the **same session**. App therefore creates one focus instance when the user signs in and gives it to both routes.

```ts
// app/routes.ts — inside setup for this login
import { createFocus, focusScreen } from '@/modules/focus'
import { taskPage } from '@/pages/tasks/task-page'

const focus = createFocus()
routes.add('/tasks', () => taskPage(focus, showBusyNotice))
routes.add('/focus', () => focusScreen(focus))
```

Creating `focus` inside each route callback would give each screen a separate copy of the state. Starting focus from the list and then opening `/focus` would show an idle timer. The app controls **which instance** the screens share. The focus module controls **when a session can start**. A desktop host can similarly supply file access during setup, while the consuming module receives a function it can call.

## pages/ — connect capabilities on one screen

A page reads route inputs, chooses views and supplies actions whose meaning depends on this screen. The task list knows which row the user pressed. The focus module knows how to start a session. The page connects them and decides how to display a refusal.

```ts
// pages/tasks/task-page.ts
import { taskList } from '@/modules/tasks'
import type { Focus } from '@/modules/focus'

export function taskPage(focus: Focus, showBusyNotice: () => void) {
  return taskList({
    actionLabel: 'Start focus',
    onAction(taskId: string) {
      if (focus.start(taskId) === 'already-active') showBusyNotice()
    },
  })
}
```

Another page can supply the label “Preview” and an action that opens a task preview. It imports the list from `@/modules/tasks`. Importing the whole task page would also bring along its focus action. Keep pages independent. A route such as `/focus` that only displays a module's screen can open its public view directly. When a router requires a route file, that file can simply adapt the input and open the view.

## modules/ — own the product rule

Start new product behavior in `modules/<capability>/`, even when one screen uses it. Account and workspace can be modules on the same terms. Put the “one active session” check in the focus command. Checking only whether a row's button is disabled would leave a keyboard shortcut free to start a second session.

```ts
// modules/focus/create-focus.ts
export function createFocus() {
  let activeTaskId: string | undefined

  return {
    start(taskId: string): 'started' | 'already-active' {
      if (activeTaskId !== undefined) return 'already-active'
      activeTaskId = taskId
      return 'started'
    },
    currentTask() { return activeTaskId },
    finish() { activeTaskId = undefined },
  }
}

export type Focus = ReturnType<typeof createFocus>

// modules/focus/index.ts
export { createFocus, type Focus } from './create-focus'
export { focusScreen } from './ui/focus-screen'
```

The **public entry** lists what callers can rely on. Both screens import from `@/modules/focus`. Inside the module, files use relative imports for private details. Start task A, request B, then read the current task. The second call should return `already-active` and A should still be active. Finishing A should allow B to start. Opening the focus screen can read `currentTask()` from the same instance. If an already-open panel needs live updates, let it subscribe to the model. Publish the new task after a successful start, publish idle after finish, and unsubscribe when the panel closes.

This example enforces the rule for one in-memory instance. If two windows must agree, the command needs a shared authority, such as an atomic claim in storage.

## shared/ — reuse a mechanism

Shared contains building blocks that work without a feature's product rules. A Button owns keyboard activation, the disabled state and styling. The task row supplies what pressing it does. Both the row and an unrelated dialog can use the same Button.

```text
shared/ui/button/
  index.ts      exports Button and its public options
  button.tsx    implements Button
  styles.ts     holds the styles used by button.tsx
```

From a dialog, write `import { Button } from '@/shared/ui/button'`. Inside `button.tsx`, a relative import from `./styles` is appropriate. A dialog importing `@/shared/ui/button/styles` would break when the button renamed a private file. If the dialog needs a quieter appearance, add a public `variant` option to Button. A control that starts focus and explains a refusal belongs in `modules/focus/ui/`.

The same distinction applies to the network. `shared/api/` can send a request and check its wire format. The focus module interprets a reply that a session already exists. Desktop and native mobile clients can share a control's behavior and design tokens while implementing it with their platform's input and accessibility APIs.

## Which imports can cross a boundary?

Read each row from caller to dependency. The rule covers type-only imports and re-exports as well as executable code.

| Caller | May import | Example of a violation and its repair |
| --- | --- | --- |
| App | Its wiring, pages, module entries, Shared entries | `app → focus/ui/focus-screen` reaches inside focus. Publish the screen through `@/modules/focus`. |
| A page | Module entries and Shared entries | One page imports another to reuse its list. Both pages can import the owning module's list directly. Within one page, follow the repository's helper policy. A single-file page keeps its handler in that file. |
| An independent module | Its own files, Shared entries and other module entries when the graph stays acyclic | If reports reads focus data and focus imports reports to navigate, that forms a cycle. Give the focus view an `onOpenReport` callback and let the page supply the navigation. |
| Shared | Its own files and other Shared entries through one-way dependencies, plus compatible external libraries | If Button imports the focus command, even a dialog depends on focus. Pass the command as an action from the caller. |

Supplying an action, clock or reader from the outside is **dependency injection**. A direct import is simpler when the business relationship is fixed. For example, reports can call a published read operation on focus if focus has no dependency back to reports. Passing a callback is useful when a gesture means something different on each page.

## How a module grows

Start with the entry and the implementation. Add internal folders when the capability gains responsibilities that are useful to name. A focus module that supports a remote timer might grow like this.

| Folder | What goes there | Example |
| --- | --- | --- |
| `domain/` | Rules and calculations over product values | Compute elapsed focus time from active intervals, excluding pauses. |
| `model/` | Changing state and the values views observe | Keep the current session and expose its running or paused state to both screens. |
| `service/` | An operation that coordinates rules, state and effects | Claim a session for a task, then publish the confirmed result. |
| `api/` | Integration with an external protocol | Translate the server's conflict response into `already-active`. Other modules still use `focus/index.ts`. |
| `ui/` | Views and interaction specific to the capability | Show elapsed time and offer Pause or Resume for this session. |

A folder like `model/` groups files by technical role. A **child module** owns a narrower capability with its own private implementation. Suppose focus gains two modes. Put the children directly under their owner.

```text
modules/focus/
  index.ts                 entry for callers outside focus
  create-focus.ts          coordinates the two modes
  pomodoro/index.ts        entry for the parent
  stopwatch/index.ts       entry for the parent
  commons/clock.ts         private clock contract used by both modes
```

The parent can import `./pomodoro`. Pomodoro can import `../commons/clock`. Only the immediate parent uses a child's entry. Siblings communicate through the parent, and `commons/` has no dependencies on the children. A report imports its read operation from `@/modules/focus`. Changing how the stopwatch records pauses then requires no edits in reports.

## Apply it to a change

Name the product rule and the caller that relies on it. Trace the caller through the owner's public entry. Check one case that could fail if the rule were in the wrong place. For the task list, start A with a row button, request B from a shortcut, then open the focus screen. It should still show A. The check exercises the command, the page wiring and the instance the app supplied.

## Further reading

Use these for the specific situations they cover. The worked examples can be run with `node scripts/check-examples.mjs` from the skill directory (Node.js 24+).

- [Choosing between two plausible owners](references/placement.md) · [Evolving a two-file module](references/module-internals.md)
- [Resolving module cycles](references/module-boundaries.md) · [Lifetimes, sign-out and dependency injection](references/composition-and-lifecycle.md)
- [Concurrent writes, reads and domain refusals](references/state-and-api.md) · [UI kits and package entry points](references/shared-and-ui.md)
- [Migrating existing callers](workflows/migrate-a-module.md) · [Reviewing a change](workflows/review-a-change.md)
