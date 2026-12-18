# Sprint machinery, archived 28 Nov 2026

The owner approved archiving the sprint machinery on 28 Nov ("Tag and archive sprint
machinery", system review #5). The tag `sprints-2026-10` marks the last `main` commit with it in place.

Here, at their old paths below this folder: the nine `/sprint-*` skills, the `implementer` agent, the sprint guard
(`.claude/hooks/sprint-guard.mjs`), the StopFailure `usage-limit-wake` hook, `scripts/sprint/` (the queue, the
pre-push push lock, the usage-limit waiter and their tests), the guard's and the push lock's tests, and
`docs/sprint.md`. Vitest, `tsc`, knip and the doc checks skip this folder, and no push of it deploys.

What stayed live: the reviewer's read-only mode became `.claude/hooks/read-only-guard.mjs`, with its cases in
`scripts/__tests__/readOnlyGuard.test.ts`; `shell-reader.mjs`, shared with the other repos' guards, stays in
`.claude/hooks/`.

## Bring it back

```
git checkout sprints-2026-10 -- .claude/skills .claude/agents .claude/hooks scripts/sprint docs/sprint.md scripts/__tests__ .claude/settings.json .githooks/pre-push .claude/hooks/handoff-nudge.mjs vite.config.ts
git rm -r -q archive/sprints-2026-10
```

Then restore by hand, from `git show sprints-2026-10:<path>`, the sprint lines this commit took out of `CLAUDE.md`,
`docs/architecture/quality-gates.md`, `scripts/rail-audit.md`, `scripts/lib/second-look.mjs` and
`scripts/lib/deploy-scope.mjs`.

## The spec audit, archived 18 Dec 2026

`node scripts/gemini-audit.mjs specs <issue numbers...>` had Gemini audit sprint issue specs against
`docs/sprint.md` and comment on each issue. With the sprints gone it had nothing to audit, and the owner approved
archiving it. Its prompt is here as `scripts/gemini-prompts/spec-audit.md`; the script keeps its `weekly` and
`narrative` modes, and `scripts/lib/agy.mjs` keeps the `spec` kind (a plan, reviewed deep and never on the API).
To bring it back, move the prompt to `scripts/gemini-prompts/` and restore `issueText()`, `specs()` and the
`specs` dispatch line from `git show aa84da85:scripts/gemini-audit.mjs`.
Bringing back the whole sprint machinery? Move the prompt out before the `git rm` above, which would delete it.
