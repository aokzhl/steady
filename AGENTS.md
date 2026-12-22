# Steady

## Workflow

Repository paths in this file are relative to the Git root. For work that spans an API and a client, start at the repository root.

Checks run while the user works in other apps. Never bring an app to the front: start Docker Desktop with `open -g -a Docker`, leave the iOS simulator headless (`xcrun simctl boot`, no `open -a Simulator`) and launch the packaged Steady.app through the stand tooling, which keeps it in the background.

Every check runs once, at the cheapest stage that can catch the problem:

- **While writing code:** only the tests of what changed, in seconds: `task-sync:check`, `mobile:check`, `desktop:check`, `focus:check`, `sso:check`, plus `frontend:lint` and `typecheck`.
- **When the code of a group of tickets is ready, once:** `desktop:smoke` if Mac screens changed; `mobile:smoke [ios|android] [dark] [flow...]` if phone screens changed, on both platforms, with the flows of the changed screens; `sync:smoke` if sync behaviour changed. The commands prepare the app, the devices and the stand themselves: do not set them up by hand or touch devices they did not create (README, «Проверка на симуляторе и эмуляторе»).
- **Before the pull request, once:** `desktop:sync-smoke`, which includes `sync:smoke`, if tasks or accounts changed.
- **CI** repeats everything except `mobile:smoke` and `desktop:sync-smoke`. After a merge it runs every guest flow on Android (`phone.yml`); iPhone runs there only by hand. So run `mobile:smoke` with the flows your change affects, not all of them. A red phone run opens the issue «Падает прогон телефона в CI»; it does not block pull requests. Do not run its other suites locally to be safe, and after a merge without conflicts run only `typecheck` and the tests of the merged part. Open a pull request as a draft while more pushes are coming: CI packages the Mac app only for a ready one.

Repeat a passed check only to prove a fix of a flaky one. When a simulator flow is stuck for 15 minutes and unit tests cover the behaviour, simplify the flow and say so. Review a group of tickets once, before its pull request.

Packaging, the smokes and the stand run one at a time on this Mac: `mise run` queues them across worktrees, so a waiting command is not stuck. Start them through `mise run`, not directly.

Tests do not show whether a screen matches the design. Before handing over a change to what a screen looks like, screenshot the result in the light and dark theme and compare it with the references in the ticket's `## Дизайн` section; see `docs/agents/issue-tracker.md`.

The MVP ships on Mac, iPhone and Android, and screens are built for all of them in step. Every ticket that changes Mac screens has a separate mobile ticket that pairs with it. Only the desktop ticket changes `@steady/task-sync`; the mobile ticket starts after it, runs alongside the next desktop ticket, and asks the desktop ticket for any package API it lacks.

Superpowers is disabled for this project; do not invoke its skills or apply its workflows, including brainstorming. For unresolved product decisions, present proposals and wait for the user's answer before implementation.

## Issue tracker

For specifications, tickets, dependencies and issue status, use GitHub Issues in `aokzhl/steady`. Read `docs/agents/issue-tracker.md` before tracker operations.

## Triage labels

For triage roles and readiness labels, use the mapping in `docs/agents/triage-labels.md`.

## Domain docs

Single-context: before exploring or changing product behavior, read `docs/agents/domain.md` for the glossary, current MVP, design and ADR reading rules.
