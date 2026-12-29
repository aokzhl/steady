# Steady

## Workflow

Repository paths in this file are relative to the Git root. For work that spans an API and a client, start at the repository root.

Checks run while the user works in other apps. Never bring an app to the front: start Docker Desktop with `open -g -a Docker`, leave the iOS simulator headless (`xcrun simctl boot`, no `open -a Simulator`) and launch the packaged Steady.app through the stand tooling, which keeps it in the background.

Every check runs once, at the cheapest stage that can catch the problem:

- **While writing code:** only the tests of what changed, in seconds: `task-sync:check`, `mobile:check`, `desktop:check`, `focus:check`, `sso:check`, `assistant:check`, plus `frontend:lint` and `typecheck`.
- **When the review of a feature is fixed, once:** its own new scenarios on this Mac, not those of old screens it touches (pull requests check them for the Mac app, the night for Android): `desktop:smoke <scenario...>` for the Mac app (Playwright), `mobile:smoke ios light <flow...>` for iPhone (Maestro). Until the MVP is finished no merge waits for Android: the night checks it. To examine a failure there, or to prove its fix: `gh workflow run phone.yml -f platform=android -f flows="light <flow> <flow>" --ref <branch>`; name the flows, without them all run, on eight machines, for a quarter of an hour. The flows run once, in the light theme: the dark one changes colours, not behaviour. Look at new screens in the dark theme too, but keep the light screenshots alone. Until the MVP is finished do not publish them in the pull request: compare them with the references yourself and list the differences there in words. A flow of a new screen takes a screenshot of it. Work on a layout with the app left open (`mobile:look`, `mobile:shot`; README), not with a run for each change. Let a flow begin with the tasks of its `.seed.ts` and create by taps only what it checks. Run a new flow from start to end, not in parts; `mobile:smoke android <flow>` on this Mac is for a failure that has to be examined. Before the review only one short try of the new screens on iPhone, including the largest font. The commands prepare the app, the devices and the stand themselves: do not set them up by hand or touch devices they did not create (README, «Проверка на симуляторе и эмуляторе»).
- **When the feature itself changes synchronisation, sign-in or how conflicts and unsent changes look, once:** its new scenario alone on this Mac until it passes (`desktop:sync-scenario <name>`). Until the MVP is finished the whole `desktop:sync-smoke` is left to the night, except for the transfer of guest data to an account (#192, #193, #235, #236), where a mistake loses tasks: there it passes before the merge, on this Mac (about 6 minutes) when nothing waits in the queue, else in CI on the pushed branch (`gh workflow run night-sync.yml --ref <branch>`, about 35 minutes). A later fix repeats it only if it changes synchronisation.
- **CI, on each pull request:** the whole project: all unit tests, the stand with two clients, the images of the servers and every scenario of the packaged Steady.app, on Linux: machines with macOS came late or never. Do not run these suites locally to be safe, and after a merge without conflicts run only `typecheck` and the tests of the merged part. No phone flows run there or after a merge.
- **At night, by itself:** the account tasks of the packaged Mac app on the stand and then all its scenarios on a Mac (`night-sync.yml`), and all guest flows of Android, if the phone code has changed (`phone.yml`), in CI on main. A failure opens the issue «Падает прогон телефона в CI» or «Падает ночная проверка синхронизации»; look for them when you start working and fix them before new tickets. No merge waits for the night. iPhone does not run there, because GitHub has no free macOS runner for it.
- **Before a specification is closed:** a green night on main, Android and synchronisation, with its last pull request in it, and, if it changed the phone, all flows of iPhone once on this Mac (`mobile:smoke ios light`, about 40 minutes): nothing else runs the old ones there. Meanwhile go on with the next specification.
- **Before the MVP release, once:** all flows on both phones and the whole `desktop:sync-smoke`, on the commit that is released.

On this Mac check only what you changed and the feature you are making; the whole project is the job of CI.

Repeat a passed check only to prove a fix of a flaky one. When a simulator flow is stuck for 15 minutes and unit tests cover the behaviour, simplify the flow and say so. Review a group of tickets once, before its pull request.

Packaging, the smokes and the stand run one at a time on this Mac: `mise run` queues them across worktrees, so a waiting command is not stuck. Start them through `mise run`, not directly. Of several agents only the one that leads the work runs them, once, after the review; the others write code and run the light checks, or they wait for each other longer than they work.

`desktop:compare` is for a change that nobody should see, such as a refactoring: name its `--flow` while you work, and run all of it once at the end.

Tests do not show whether a screen matches the design. Before handing over a change to what a screen looks like, screenshot the result in the light theme, compare it with the references in the ticket's `## Дизайн` section and look at the dark theme once; see `docs/agents/issue-tracker.md`.

The MVP ships on Mac, iPhone and Android, and screens are built for all of them in step. Every ticket that changes Mac screens has a separate mobile ticket that pairs with it. Only the desktop ticket changes `@steady/task-sync`; the mobile ticket starts after it, runs alongside the next desktop ticket, and asks the desktop ticket for any package API it lacks.

VoiceOver and TalkBack are out of the MVP (decision of the product owner, 23.12.2026): skip the ticket criteria about them, and do no work, tests or review for spoken announcements. Leave what is there. Keep giving controls a role and a name, because the Playwright and Maestro scenarios find them by it, and keep the keyboard working on the Mac.

When the user asks to build a ticket or a specification, act as the coordinator: each ticket gets a fresh session in a new Orca workspace, briefed to follow `/implement` and `/pr`. Read `docs/agents/coordinator.md` before starting one. Two cases are built in the session itself: your prompt carries an Orca Task and Dispatch ID, which makes you the worker, or the user typed `/implement` or `/implement-spec` here. Questions, discussion and small edits stay in the session too.

Secrets for local runs live in one place: `.env` in the main checkout, next to its `.git` folder. Git does not carry it to other worktrees. If the root of your worktree has no `.env`, copy it before a command that needs a key; an existing one stays as it is:

```sh
[ -e .env ] || cp "$(dirname "$(git rev-parse --path-format=absolute --git-common-dir)")/.env" .env
```

Change a key in the main checkout, not in a copy: a copy is lost with its worktree. Never print or commit the values. Add the name of a new variable, without its value, to `.env.example`. If the main checkout has no `.env` or a key in it is empty, ask the user.

Superpowers is disabled for this project; do not invoke its skills or apply its workflows, including brainstorming. For unresolved product decisions, present proposals and wait for the user's answer before implementation.

## Issue tracker

For specifications, tickets, dependencies and issue status, use GitHub Issues in `aokzhl/steady`. Read `docs/agents/issue-tracker.md` before tracker operations.

## Triage labels

For triage roles and readiness labels, use the mapping in `docs/agents/triage-labels.md`.

## Domain docs

Single-context: before exploring or changing product behavior, read `docs/agents/domain.md` for the glossary, current MVP, design and ADR reading rules.
