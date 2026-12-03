# Handoff: engine bugs from follow-ups
2026-12-03 02:51 UTC · branch worktree-bridge-cse_016pWetqLAEVrtkT7aYQ1pM3 · HEAD 89162415 · tree clean · folder C:/Antigravity/YODC/.claude/worktrees/bridge-cse_016pWetqLAEVrtkT7aYQ1pM3

## Goal
Fix the behaviour bugs under "## Engine" in `docs/follow-ups.md`, with a test for each, and trim the soak bullet. The root session relayed the owner's "Go, all as recommended" (2 Dec). Done: the PR is merged through the normal steps and a short report is given.
Out of scope: S3776, caster balance, potion supply, shop stock, `.claude/settings.local.json`, gate and rail files.

## Decide first
- Should an arrow or thrown weapon pass allies and hit only foes? Today it hits the first creature in its way, friend or foe. No cotw item uses it yet — recommend: keep it, because spell rays strike the first creature too.

## Done
- 7f9d685d fix(engine): the engine bugs listed in follow-ups
- 89162415 fix(engine): an unknown wand never works on itself; more tests for the engine bugs (the reviewer's blocker)
- Uncommitted: none. Both commits are local only: nothing pushed, no PR.

## Next
1. From Thu 3 Dec 08:27 (Gemini's quota is back): `node scripts/second-look.mjs "Go, all as recommended (to: fix the behaviour bugs listed under Engine in docs/follow-ups.md, with tests; leave game-design choices to the owner)"`. Act on its verdict (`CLAUDE.md`, Pushing).
2. On `ship`: `git push -u origin HEAD` in the background, then open a draft PR.
3. PR text: give the reasons the bullets below (Decisions) were dropped, and the projectile question.
4. Watch it with `node C:/Users/astev/.claude/hooks/pr-watch.mjs <number>` in the background; merge by `CLAUDE.md` and the owner's global PR rules. Then the short report.

## Model
Opus at medium thinking — engine code, with only the second look's findings left to judge.

## Decisions
- `displayName` checking categories 'wand', 'potion', 'scroll' is left alone — chosen because categories are open strings and plain items use them (`tests/fixtures/fixture-pack/index.ts:64`).
- The chasm bullet's "skips the landing tile's trap" did not hold — chosen because `travel` triggers traps as it goes; only `landOn` was skipped.
- `simulateCatchUp` still counts summons and risen allies — chosen as out of the task; it is on `docs/follow-ups.md`.
- The soak bullet keeps the "Tracing has been already started" retry bug beside the WebKit question — chosen because #157 did not fix it.

## Verification
- lint and unit tests (4269): green on 89162415 with `VITEST_MAX_WORKERS=6` (default workers: red four times on 7f9d685d's tree, mostly time-outs in changing tests); tooling tests (60): green on 7f9d685d, tooling unchanged since
- reviewer: PASS on 89162415 (second round)
- second look: retry, no model answered (quota)
- sim, build, Playwright: not run; the pre-push hook runs them

## Waiting on
- Second-look quota — Gemini back Thu 3 Dec 08:27, Claude models Tue 8 Dec 20:08; it unblocks the push
Resumed: 2026-12-03 11:40 UTC
