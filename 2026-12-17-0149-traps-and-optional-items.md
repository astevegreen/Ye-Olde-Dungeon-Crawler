# Handoff: trap landings, then the four optional items
2026-12-17 01:49 UTC · branch claude/shared-sprite-sheet · HEAD 235d35f5 · tree clean · folder C:/Antigravity/YODC/.claude/worktrees/optional-items

## Goal
Owner, 16 Dec, on the paused push's three questions: "a:2, b:1, c:2". a:2 = landing on a trap by magic sets it off ("One rule for every arrival"); b:1 = a purchase that pins the hero stays allowed; c:2 = build the optional items S3, S4, S5, S10. Done when each is merged, one pull request apiece.

## Done
- be436aab feat(traps): landing on a trap by magic springs it: branch `claude/trap-landings`, local only, not pushed. Reviewer: no blockers, four minors. Second look not run.
- S4, test(rendering): share one fake canvas: tip of branch `claude/shared-sprite-sheet`, local only, not pushed. Second look not run.
- Both branches are on this PC alone. The worktree `C:\Antigravity\YODC\.claude\worktrees\optional-items` (npm ci done) has S4 checked out; the main folder is on `main`.
- Uncommitted: none

## Next
1. In the worktree, `git switch claude/trap-landings`. In `src/engine/actions/spell-actions.ts:225`, skip the mana surge when the caster is dead (reviewer's minor 4: a hero who blinks on mana debt and dies on the trap still rolls one), with a test.
2. In `src/engine/dungeon/__tests__/landing.test.ts`, add a fatal fling and a fatal swap (minor 3; `hero.dexterity = 5` stops the trap dodge, as in `fatalStep.test.ts`).
3. Add minors 1 and 2 to `docs/follow-ups.md`: a teleport rune's own landing meets no trap or surface (`dungeon/traps.ts:131`); a raised wall moves its occupant onto a tile with neither (`surfaces/tempWalls.ts:96`).
4. Gate, commit, `npm run sim`, reviewer again on the fix, second look, push, pull request, watcher, merge (`CLAUDE.md`, Pushing).
5. S4: second look with `--rails-only` (it edits `eslint-suppressions.json`), push, pull request, merge.
6. S5: eslint-plugin-unicorn with only `prefer-at` and `prefer-single-call`, in `package.json` and `eslint.config.js` (rail audit).
7. S3, one file per pull request: `spellPipeline.executeTargetedSpell`, `MeleeAttackAction.perform`, `commandBus.run`, then `engine.ts` `changeFloor` (§8.1 exception 5). Numbers unchanged. Then S10.

## Model
Opus 5.5 at high thinking: S3 and S10 restructure engine and save code that must behave exactly as before.

## Decisions
- Shadow-Step's slip and a mana surge's throw follow the trap rule too, and now meet the surface they land on — chosen because the owner picked one rule for every arrival.
- S10 caches stored floors by `GameMap` and drops the entry in `FloorManager.recordDeparture`; the save format stays byte-identical — from the audit's PERF-3 check.

## Read first
- `src/engine/dungeon/landing.ts`: the landing rule (on `claude/trap-landings`)
- `C:\Antigravity\plans\2026-12-12-improvement-push\YODC-plan.md:249`: the optional items' specs
- `C:\Antigravity\plans\2026-12-12-improvement-push\YODC-audit\performance-refute.md:7` (S10) and `maintainability.md:17` (S3)

## Verification
- be436aab: lint, 5557 unit and 67 tooling tests green; sim, build and Playwright not run
- S4: lint, 5547 unit and the tooling tests green; build and Playwright not run
Resumed: 2026-12-17 03:25 UTC
