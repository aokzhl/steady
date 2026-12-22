# Steady

## Workflow

Repository paths in this file are relative to the Git root. For work that spans an API and a client, start at the repository root.

Checks run while the user works in other apps. Never bring an app to the front: start Docker Desktop with `open -g -a Docker`, leave the iOS simulator headless (`xcrun simctl boot`, no `open -a Simulator`) and launch the packaged Steady.app through the stand tooling, which keeps it in the background.

Verify a ticket with the fastest checks that cover it: unit and component tests, plus `mise run sync:smoke` when sync behaviour changes. Run the iOS simulator or packaged Steady.app checks only when a change touches what those tests cannot see (navigation, keyboard, native modules, layout), and then only the relevant flows. For mobile, use `mise run mobile:smoke [ios|android] [dark] [flow...]`: it prepares its own device, dev build and Metro, so do not set them up by hand or touch devices it did not create (README, «Проверка на симуляторе и эмуляторе»). A full `mise run desktop:sync-smoke` run is for acceptance.

Packaging, the smokes and the stand run one at a time on this Mac: `mise run` queues them across worktrees, so a waiting command is not stuck. Start them through `mise run`, not directly. While you write code, stay with unit and component tests; run the devices and the packaged app once, when the code of the whole group of tickets is ready.

Tests do not show whether a screen matches the design. Before handing over a change to what a screen looks like, screenshot the result in the light and dark theme and compare it with the references in the ticket's `## Дизайн` section; see `docs/agents/issue-tracker.md`.

The MVP ships on Mac, iPhone and Android, and screens are built for all of them in step. Every ticket that changes Mac screens has a separate mobile ticket that pairs with it. Only the desktop ticket changes `@steady/task-sync`; the mobile ticket starts after it, runs alongside the next desktop ticket, and asks the desktop ticket for any package API it lacks.

Superpowers is disabled for this project; do not invoke its skills or apply its workflows, including brainstorming. For unresolved product decisions, present proposals and wait for the user's answer before implementation.

## Issue tracker

For specifications, tickets, dependencies and issue status, use GitHub Issues in `aokzhl/steady`. Read `docs/agents/issue-tracker.md` before tracker operations.

## Triage labels

For triage roles and readiness labels, use the mapping in `docs/agents/triage-labels.md`.

## Domain docs

Single-context: before exploring or changing product behavior, read `docs/agents/domain.md` for the glossary, current MVP, design and ADR reading rules.
