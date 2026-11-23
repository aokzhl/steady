# Steady

## Agent skills

### Workflow

Repository paths in this file are relative to the Git root. Use `.agents/skills/` for common workflows. Each workspace owns its technical skills.

- `frontend/.agents/skills/` for client applications, shared client packages and TypeScript SDK generation.
- `frontend/apps/desktop/.agents/skills/` for Electron and TanStack Router, or `frontend/apps/mobile/.agents/skills/` for React Native.
- `backend/.agents/skills/` for the Python services and their databases.

For work that spans an API and a client, start at the repository root and read the relevant skills from each area by path. Install or restore a skill from its owning directory so the local `skills-lock.json` records it there.

Superpowers is disabled for this project; do not invoke its skills or apply its workflows, including brainstorming. For unresolved product decisions, present proposals and wait for the user's answer before implementation.

### Issue tracker

For specifications, tickets, dependencies and issue status, use GitHub Issues in `aokzhl/steady`. Read `docs/agents/issue-tracker.md` before tracker operations.

### Triage labels

For triage roles and readiness labels, use the mapping in `docs/agents/triage-labels.md`.

### Domain docs

Single-context: before exploring or changing product behavior, read `docs/agents/domain.md` for the glossary, current MVP, design and ADR reading rules.
