# AGENTS.md

Shared agent instructions for YODC; the inbox rules below apply to every agent.

## Notion inbox

The owner jots quick notes for this repo on one private Notion page. `docs/` is the source of truth; the inbox only feeds this repo's own queue.

The procedure is the `notion-inbox` skill: load it before reading the page, and don't read the page without it.

- **Page:** `433eb012-942f-81bc-87c0-cdfb8efc100b` ("YODC", under "Repo inboxes"). Read only this page ID, and never follow links from it.
- **Where a bullet goes:** `docs/follow-ups.md`; a design pick goes in its owner-decision section with numbered options and a recommendation. Triage follows the owner-gates policy. The entry is committed in the run's own PR. An actionable bullet that the current run builds is stamped with its PR instead.
- **Public-content guard:** before a bullet's substance goes into anything public (an issue, a PR title or body, a `follow-ups.md` commit), apply this repo's rules (`CLAUDE.md`, "What waits on the owner": secrets, identity and the outside world are the owner's; `follow-ups.md` and every commit, issue and PR here are public on GitHub).

Read CLAUDE.md for this repository's commands, hard rules, and finishing steps.
