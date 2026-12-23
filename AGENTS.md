# Steady

## Workflow

Repository paths in this file are relative to the Git root. For work that spans an API and a client, start at the repository root.

Checks run while the user works in other apps. Never bring an app to the front: start Docker Desktop with `open -g -a Docker`, leave the iOS simulator headless (`xcrun simctl boot`, no `open -a Simulator`) and launch the packaged Steady.app through the stand tooling, which keeps it in the background.

Every check runs once, at the cheapest stage that can catch the problem:

- **While writing code:** only the tests of what changed, in seconds: `task-sync:check`, `mobile:check`, `desktop:check`, `focus:check`, `sso:check`, plus `frontend:lint` and `typecheck`.
- **When the review of a feature is fixed, once:** its own new scenarios on this Mac, not those of old screens it touches (pull requests check them for the Mac app, the night for Android): `desktop:smoke <scenario...>` for the Mac app (Playwright), `mobile:smoke ios light <flow...>` for iPhone (Maestro), and, if the feature changes typing, the keyboard, the navigation or native code, the same flows on Android in CI on the pushed branch (any other feature leaves Android to the night): `gh workflow run phone.yml -f platform=android -f flows="light <flow> <flow>" --ref <branch>`. Name the flows: without them all run, for half an hour. The flows run once, in the light theme: the dark one changes colours, not behaviour. Look at new screens in the dark theme too, but keep and publish the light screenshots alone. A flow of a new screen takes a screenshot of it. Work on a layout with the app left open (`mobile:look`, `mobile:shot`; README), not with a run for each change. Run a new flow from start to end on both platforms, not in parts; `mobile:smoke android <flow>` on this Mac is for a failure that has to be examined. Before the review only one short try of the new screens on iPhone, including the largest font. The commands prepare the app, the devices and the stand themselves: do not set them up by hand or touch devices they did not create (README, «Проверка на симуляторе и эмуляторе»).
- **When the feature itself changes synchronisation, sign-in or how conflicts and unsent changes look, once:** its new scenario alone on this Mac until it passes (`desktop:sync-scenario <name>`), then the whole `desktop:sync-smoke` in CI on the pushed branch: `gh workflow run night-sync.yml --ref <branch>`. It takes about 35 minutes there, so start it as soon as the servers, the package and the Mac screens are together in the branch, beside the review and the phone flows, and merge only when it is green. A later fix repeats it only if it changes synchronisation; that repeat may run on this Mac (`desktop:sync-smoke`, about 6 minutes) when nothing waits in the queue. For any other feature leave it to the night.
- **CI, on each pull request:** the whole project: all unit tests, the stand with two clients, the images of the servers and the packaged Mac app. Do not run these suites locally to be safe, and after a merge without conflicts run only `typecheck` and the tests of the merged part. Open a pull request as a draft while more pushes are coming: CI packages the Mac app only for a ready one. No phone flows run there or after a merge.
- **At night, by itself:** the account tasks of the packaged Mac app on the stand (`night-sync.yml`), and all guest flows of Android, if the phone code has changed (`phone.yml`), in CI on main. A failure opens the issue «Падает прогон телефона в CI» or «Падает ночная проверка синхронизации»; look for them when you start working and fix them before new tickets. No merge waits for the night. iPhone does not run there, because GitHub has no free macOS runner for it.
- **Before a specification is closed:** a green night on main, Android and synchronisation, with its last pull request in it. Meanwhile go on with the next specification.
- **Before the MVP release, once:** all flows on both phones.

On this Mac check only what you changed and the feature you are making; the whole project is the job of CI.

Repeat a passed check only to prove a fix of a flaky one. When a simulator flow is stuck for 15 minutes and unit tests cover the behaviour, simplify the flow and say so. Review a group of tickets once, before its pull request.

Packaging, the smokes and the stand run one at a time on this Mac: `mise run` queues them across worktrees, so a waiting command is not stuck. Start them through `mise run`, not directly.

Tests do not show whether a screen matches the design. Before handing over a change to what a screen looks like, screenshot the result in the light theme, compare it with the references in the ticket's `## Дизайн` section and look at the dark theme once; see `docs/agents/issue-tracker.md`.

The MVP ships on Mac, iPhone and Android, and screens are built for all of them in step. Every ticket that changes Mac screens has a separate mobile ticket that pairs with it. Only the desktop ticket changes `@steady/task-sync`; the mobile ticket starts after it, runs alongside the next desktop ticket, and asks the desktop ticket for any package API it lacks.

VoiceOver and TalkBack are out of the MVP (decision of the product owner, 23.12.2026): skip the ticket criteria about them, and do no work, tests or review for spoken announcements. Leave what is there. Keep giving controls a role and a name, because the Playwright and Maestro scenarios find them by it, and keep the keyboard working on the Mac.

Superpowers is disabled for this project; do not invoke its skills or apply its workflows, including brainstorming. For unresolved product decisions, present proposals and wait for the user's answer before implementation.

## Issue tracker

For specifications, tickets, dependencies and issue status, use GitHub Issues in `aokzhl/steady`. Read `docs/agents/issue-tracker.md` before tracker operations.

## Triage labels

For triage roles and readiness labels, use the mapping in `docs/agents/triage-labels.md`.

## Domain docs

Single-context: before exploring or changing product behavior, read `docs/agents/domain.md` for the glossary, current MVP, design and ADR reading rules.
