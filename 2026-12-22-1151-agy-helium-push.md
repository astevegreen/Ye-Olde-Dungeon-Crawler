# Handoff: push and merge the agy move to Helium
2026-12-22 11:51 UTC · branch chore/agy-helium · HEAD 4597c48d · tree clean · folder C:/Antigravity/YODC/.claude/worktrees/bridge-cse_016pWetpP9HZv8nLPmLtJ5sD

## Goal
Owner, 21-22 Dec 2026: "Helium is the model we want to use for review now, not Hydrogen", "reserve agy review for where it is most effective", "let's go with option 1". Spec: `C:/Antigravity/plans/2026-12-22-agy-helium/SPEC.md`. Done = the PR is merged. End with the PR link, its state, departures from the spec, and what the other three copies should match.

## Decide first
- The push failed twice on one browser test, "a hostile coming into view breaks a rest off", in code this change doesn't touch. Push again with all checks on, and fix that test in the same branch if it fails once more? — recommend: yes, because it passes alone 3 of 3 and CI runs it again before the merge. Alternatives: fix the test first, or leave the branch unpushed.

## Done
- 6a21d312 agy review: Helium first, on rails and high-risk code only
- 52d2a5a4 agy review: --rails-only never leaves high-risk code with one reader
- 4597c48d agy review: trust only a clean gauge reading, and record the owner's yes
- Uncommitted: none. The commits are local only: nothing is pushed and no PR exists. The PR body is ready in `.prompts/pr.md` (gitignored, this folder only).

## Next
1. After the yes: `VITEST_MAX_WORKERS=3 git push -u origin chore/agy-helium` in the background.
2. If `e2e/core-loop.spec.ts:256` fails again, make it wait on game turns instead of real time, then rerun the gates, the reviewer and the second look before pushing.
3. Open a draft PR with `.prompts/pr.md`, mark it ready, run `pr-watch.mjs` on it, check `npm run sonar -- <pr>`, then turn on squash auto-merge (`main` requires `gates` and `test`).

## Model
Opus at medium thinking — a specified push and merge, with a possible test race to fix.

## Decisions
- Push, open the PR and merge once CI is green, with Helium first and agy's Opus last on rails — owner: "1" (yes, as built)
- The reviewer prompt claims no earlier pass — chosen because the old line was false on a first review; the root session relayed the owner's "Yes to the wording fix"

## Dead ends
- Vitest's default worker count here — mass time-outs (31 failures); 3 workers pass

## Read first
- `CLAUDE.md:31` — the Pushing rules this branch rewrites
- `e2e/core-loop.spec.ts:256` — the racing test
- `scripts/second-look.mjs` — for the summary: other copies should check that a rails-only flag can't skip high-risk code, and that a later fix to a rail change still gives `retry`

## Verification
- lint, 6030 unit, 67 tooling: green on 4597c48d
- reviewer: PASS on 4597c48d; second look and rail audit (Helium): `ship` on 4597c48d
- pre-push: failing on Playwright Chromium, `core-loop.spec.ts:256` both times (once healed to 22 where under 18 was expected, twice no "Rest interrupted")
Resumed: 2026-12-23 01:24 UTC
