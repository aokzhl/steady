# Steady

## Workflow

Repository paths in this file are relative to the Git root. For work that spans an API and a client, start at the repository root.

Checks run while the user works in other apps. Never bring an app to the front: start Docker Desktop with `open -g -a Docker`, leave the iOS simulator headless (`xcrun simctl boot`, no `open -a Simulator`) and launch the packaged Steady.app through the stand tooling, which keeps it in the background.

Superpowers is disabled for this project; do not invoke its skills or apply its workflows, including brainstorming. For unresolved product decisions, present proposals and wait for the user's answer before implementation.

## Issue tracker

For specifications, tickets, dependencies and issue status, use GitHub Issues in `aokzhl/steady`. Read `docs/agents/issue-tracker.md` before tracker operations.

## Triage labels

For triage roles and readiness labels, use the mapping in `docs/agents/triage-labels.md`.

## Domain docs

Single-context: before exploring or changing product behavior, read `docs/agents/domain.md` for the glossary, current MVP, design and ADR reading rules.
