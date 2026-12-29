# Coordinating tickets

The session the user talks to is the **coordinator**. Each ticket is built by a **worker**: a fresh Claude session in its own new Orca workspace. The coordinator picks tickets, briefs workers, checks their pull requests, merges and reports; the code stays with the workers.

Read `orca skills get orchestration` once before the first worker, and drive workers with its commands.

## 1. Pick from the frontier

The frontier is every open ticket labelled `ready-for-agent` whose native blockers are all closed and which has neither a worker nor an open pull request. For a specification, take its sub-issues. Run at most two workers at a time: the heavy checks of all worktrees share one queue on this Mac.

## 2. Start a worker

Start it with `worker-start --environment local --worktree new-top-level`, the `--repo` id of this project, `--base-branch origin/main`, `--name ticket-<number>` and `--agent claude`. The brief, passed as a file:

```text
Build ticket #<number> of aokzhl/steady. Its parent specification is #<parent>.

- You are the worker: build the ticket yourself, in this workspace.
- Read the ticket and the specification in full, with comments, then AGENTS.md and the documents it points to.
- Read .claude/skills/implement/SKILL.md and follow it.
- Run the checks AGENTS.md names for your change, the heavy ones through `mise run`.
- Write the pull request body with the `pr` skill, add `Closes #<number>`, push and open the pull request against main. Wait until its CI is green.
- Leave the merge to the coordinator.
- Ask the coordinator when the ticket is ambiguous or needs a product decision.

Report: the pull request, each acceptance criterion with its evidence, what the review found and how it was fixed, and what you did not check.
```

Add what this ticket needs beyond that, such as a decision the user made after it was written. Then end your turn; Orca wakes you.

## 3. Accept the pull request

It is ready to merge when all of these hold:

- every acceptance criterion has evidence you have looked at, not only the word of the worker;
- the review ran and its findings are fixed or answered;
- CI is green on the last commit and the branch has no conflict with main;
- for a changed screen, the differences from the references are listed and you have compared the screenshots yourself.

Send what is missing back to the same worker. After two rounds that did not settle it, bring it to the user.

## 4. Merge and go on

Squash-merge, check that the ticket closed, tell the user in a few lines what works now, and return to step 1. Remove the workspace of a merged worker once `git status` there is clean.

## Where the user decides

Stop that ticket, ask, and keep the others going when:

- a criterion names the user, such as approving screenshots or choosing a model;
- the ticket is labelled `ready-for-human`;
- a product decision is missing, or the ticket contradicts the specification or an ADR;
- the change would touch production, secrets or spending.
