# Follow-ups

Known work that a session found outside its task. The list carries it forward, so session summaries stop repeating
it. Sessions add to it. Moving an item into an issue deletes it here.

> **Long-form testing is deferred** (owner, 15 Dec 2026; `CLAUDE.md`, Verification): items marked *deferred* below wait until the owner says the rules and mechanics are locked in.

## How to use
- Grep this file before adding: an item already here gets nothing more.
- One item per bullet: what is wrong or missing, and where (`path:line`, an issue number), then the date found and
  how, in brackets.
- Finish an item: delete its bullet in the same commit.
- A decision only the owner can make goes to the owner as a question, not here.

## Owner decisions (1 Dec 2026)
The owner on the overnight push's questions (lane 1 handoff, `handoffs` branch,
`2026-12-02-0006-lane1-overnight-questions.md`): "I approve all the recommendations from the decisions for owner."
- Kept as built, no change: trap and surface kills count as the hero's (Y28, `combat/deathResolver.ts`); passive
  Perception 15 finds secret doors (Y29, `actions/movement.ts`); a refused cast costs nothing (Y30); a delayed
  Rockfall never hits its caster (Y36). Done: Y31-Y35 (look-alike stacks split, +N on gauntlets, bracers and cloaks,
  borrowed effects at their own strength, the lent-chain 16 and burst 10 pinned, the max-HP burn floor on base).
  On 4 Dec the owner widened Y32 to jewellery: "let it roll on both armor and jewelry" (`dungeon/lootSpawner.ts`).
- Y37: soak deaths were mostly `out_of_potions`, so the player bot (`e2e/soak/playerBot.ts`) now makes a town trip when
  its flasks run low, buys from both shops, and drinks earlier under a burst. The owner on 1 Dec: "I meant
  recommendations from the sessions as well." Over seeds 1-18 on the same game commit, `out_of_potions` deaths went from
  10 to 6 and the median deepest floor from 8 to 9 (unpaired, run under machine load). Casters, potion supply and shop
  stock stay as they are and wait for the owner's say-so. [2 Dec 2026, decisions-tooling]

- 10 Dec, on the workday push's questions: "Approve all recommendations". Done in #181: Thrain's greeting for a hero
  without the rune, and `holdsGround` on the prologue warlocks. Kept as built, no change: Thrym's two floor-4 lines
  (`src/content/cotw/giantBlood.ts`, back to back only after an F2 floor jump); a monster set to flee at 0% raises no
  alarm (`src/engine/ai/behaviorTree.ts:380`, none in content); monsters wake on seeing a hero in dense smoke
  (half the fix is in `engine.ts`, §8.1).
- 10 Dec, on the three earlier workday questions: "approve recommendations for those three as well". Kept as built:
  a summon or risen ally left on a floor stays there, frozen, while the hero is away (#170); a shop's number keys
  close up when a row sells out (compact). Approved to look into: the Winter Hag's Cold Ray at floors 7-11, which
  finished 3 of the 4 `out_of_potions` deaths in the 10 Dec floor-10 soak. Found: a flat 14 per cast
  (`src/content/cotw/spells.ts:75`; `basePower` is only the HUD figure) that no defence reduces, every second hag turn
  at range 2-5, about 2 hags a floor on 7-10; with its slow spell it kites a hero at 10.5 damage a turn, against about
  1 from any melee monster there. The owner chose "Hag-only ray at 8": `hag_cold_ray` (`src/content/cotw/spells.ts`),
  the hero's Cold Ray unchanged. A floor-7 to 11 soak would show its effect on `out_of_potions` deaths (soak deferred, 15 Dec).

## Engine
- About 220 SonarCloud cognitive-complexity criticals (S3776) remain in `src/engine` and `src/content` after #141's
  17; `npm run sonar:issues -- --files <path>` lists them per file. [1 Dec 2026, overnight Sonar sweep]
- Replay version gate (#177), left over: the state-snapshot and bare-save fallback paths in `loadReplayState`
  (`src/engine/debug/replay.ts:363`) still have no version gate; F2 shows a refused report as the generic "This save
  could not be upgraded…" and drops the failure's `detail`; no test covers `restoreRecovered` keeping the stamp, or
  a refusal through a copied Markdown report or a `replay-gz` block. [10 Dec 2026, reviewer on #177]
- A vault blueprint without an `@` connector throws only when a floor stamps it (#168); checking every blueprint when
  the pack registers would fail at startup instead. [10 Dec 2026, workday push E1]
- A monster too burdened to move logs the plain "cannot move" line every turn; #173 quieted only the hero's.
  [10 Dec 2026, workday push E3]
- The audit rotation (bugs, dead code, missing tests, one pull request per area) has done `src/engine/ai` (#180);
  status handlers, surfaces and pacts remain. [10 Dec 2026, workday push E8]
- Monster spell damage neither scales with the floor (`scaleMonsterStats`, `src/engine/dungeon/spawner.ts:109`, raises
  hp, attack and defence only) nor meets the hero's defence, while melee falls to the 1-damage floor against a
  mid-game hero: casters dominate floors 7-11 and will fall behind deep down. A balance question for the owner.
  [10 Dec 2026, Winter Hag analysis]
- `guardHeroAction`'s `findPath` (`src/engine/ai/aiRegistry.ts:472`) has no `maxVisited` cap: with the foe out of
  reach it searches the whole floor, per ally, every turn (§6). [10 Dec 2026, reviewer on #180]
- `FleeingCowardStrategy`'s `isWounded` half (`src/engine/ai/aiRegistry.ts:323`) never runs, since `MonsterAI`'s morale
  check makes the monster flee first. Removing it prunes `eslint-suppressions.json`'s `aiRegistry.ts`
  cognitive-complexity count from 3 to 2, a rail edit. [10 Dec 2026, workday push E8]
- The legacy `behaviorTree` fallbacks (Caster, Melee, Brute, Coward), reached when an `aiRoutineId` is mistyped, differ
  from the current strategies; `CasterBehavior` keeps its own copy of the spell-preference loop. [10 Dec 2026, workday push E8]
- No tests for CompanionFollow, CompanionBodyguard, the door step in `guardHeroAction`, or a sealed foe with the hero
  already close. [10 Dec 2026, workday push E8]
- `AggressiveMeleeStrategy` ignores a definition's `telegraphedAbility`; no melee or brute monster declares one yet.
  [10 Dec 2026, workday push E8]

## Content (cotw pack)
- No test saves and reloads Thrain's greeting (`src/content/cotw/narrative.ts`, town hook); low risk, since the hook
  works it out again after every action in town. [10 Dec 2026, reviewer on #181]

## Presentation
- Stack counts: inventory, sidebar and console read "Name ×N" through `stackLabel` (#172), but the shop
  (`src/ui/shop/shopDialog.ts:699`, a row can read "Torch (5x) ×2"), `src/rendering/`, the drag `text/plain` payload
  (`src/ui/inventory/inventoryTab.ts:605`), the F2 triage tabs (`src/ui/diagnostic/triageTab.ts:187,189`,
  `actorTab.ts:53`, `pipelineTab.ts:14`) and engine message-log sentences still show the engine's "(Nx)"
  (`Item.displayName`). No test pins "×N" at each `stackLabel` call site. [10 Dec 2026, reviewer on #172]
- Other dialogs that rebuild with `innerHTML` and restore focus through `keepFocus` may lose the moved selection the
  way the shop did before #171. [10 Dec 2026, workday push P2]
- `src/main.ts` `launchGame` is about 430 lines after #179; the next splits are `commandExecutors` (about 140 lines)
  and the input-handler wiring in its `if (!renderer) {…} else {…}` block (about 145, mostly the same in both).
  No test covers the slot wiring in `main.ts`, or a restore seeing the new engine through the closures.
  [10 Dec 2026, workday push P5]
- `CombatTextTracker` (`src/main/combatText.ts`) learns a monster only once it is seen, so a blow in its first turn
  shows no floating text; learning monsters on spawn would cover it. [10 Dec 2026, workday push T3]
- Colour literals: the palette ratchet stands at 20 (`ui-palette-baseline.json`); lowering it (lane 2 queue item 4)
  was not reached. [1 Dec 2026, overnight lane 2]

## Tests, gates and tooling
- `eslint.config.js` (`npm run lint:sonar`) leaves out two rules SonarCloud flagged on YODC pull requests, which come
  from eslint-plugin-unicorn, not sonarjs: `prefer-at` ("Prefer `.at(…)`", twice) and `prefer-single-call` ("Merge these
  Array#push() calls"). Adding the plugin for those two rules would catch them before the pull request.
  [4 Dec 2026, merge-latency item D]
- `.claude/settings.local.json` is tracked and still holds broad one-off grants (`npm run *`, `npx tsx *`, `npx tsc *`,
  awk and scratchpad lines); the auto-mode classifier refused the pruning as self-modification, so the owner or a
  rail-audited change should narrow it to the gate scripts, `npx vitest *`, `gh run *`, `git worktree *`,
  `git ls-remote *`. [7 Nov 2026, agent context batch B]
- Playwright: the gameplay specs that test logic only run in Chromium alone (`playwright.config.ts:63-70`, per-project
  `testMatch`), four named by the 6 Nov audit. Off the sprint (was K9): it drops Firefox and WebKit coverage, so the rail
  audit will likely say it loosens a gate. [27 Nov 2026, sprint planning-day pass]
- Soak-shaped unit tests (`src/engine/__tests__/chaosSimulation.test.ts` and its kind) move to the `tooling` Vitest
  project (`vite.config.ts:13-15`), so `npm test` stays fast. Off the sprint (was K10): the tooling project runs at
  commit only when tooling changed, which likely loosens a gate. [27 Nov 2026, sprint planning-day pass]
- `node scripts/gemini-audit.mjs specs` and its prompt `scripts/gemini-prompts/spec-audit.md` audit sprint issue
  specs against `docs/sprint.md`, archived with the sprints: archive the mode and prompt, or rework them to audit a
  plan without a sprint. [28 Nov 2026, sprint archive]
- *Deferred (soak):* whether WebKit crawls when soaked on purpose: its 1500-action soak was cut off at 22.0 min (1320 s) against Chromium 4.5
  and Firefox 4.8, reason unknown (it stopped mid-run at `keyboard.press`). #157 ended the accidental soak in the
  pre-push hook. Its Playwright retry also dies in 0.2 s on "Tracing has been already started" (`soak.spec.ts:197`
  against `trace: 'on-first-retry'`), so `--retries=1` never reruns it. [2 Dec 2026, Y37 push]
- *Deferred (soak rerun to confirm):* soak player bot, two caster stalls in 18 seeds: seed 1 (floor 11) pressed `KeyS` (search) for 1477 actions on one
  tile at full HP, with `trapCrossings` 0, so the walled-in escape never fired (load `1/save-4300.txt` to tell a
  closed pocket from unreachable stairs); seed 4 (floor 6) looped `G`, `I`, `Tab`, `ArrowRight` x5, `D`, `Escape` x2
  in the character menu for ~1340 actions (check what `D` does there, a bot or a menu bug). Both in
  `.prompts/soak/player/`. [1 Dec 2026, overnight soak]
- SonarCloud criticals in rail files: `scripts/lib/gate-stamp.ts:66,82` and `scripts/check-ui-palette.ts:56` (S2871,
  sort without a comparator) and the `scripts/check-engine-*` complexity findings; each change gets the rail audit.
  [1 Dec 2026, overnight Sonar sweep]
- SonarCloud false positives for the owner to mark on sonarcloud.io: S8689 at `scripts/balance-report.ts:330` and
  S6859 at `scripts/capture/map-scene.mjs:13`. [1 Dec 2026, overnight Sonar sweep]
- The engine-encapsulation allowlist's entries all sit in `src/main.ts` and `src/rendering` (the overnight lane
  could not touch them): shrink them there. The purity-clock entries are real wall-clock metadata and the engine-creep
  ones engine words or atlas keys, so neither shrinks. [1 Dec 2026, overnight allowlist audit]
- `e2e/soak/shedPlan.ts` (#169) has no unit test: Playwright ran a test placed beside it as an e2e spec, so it was
  taken out of the pull request. It belongs at `scripts/__tests__/soakShedPlan.test.ts`, importing
  `../../e2e/soak/shedPlan`; a shard-pickup case would confirm the drop loop is gone; the floor-6 caster soak rerun is deferred (15 Dec).
  [10 Dec 2026, workday push T4a]
- Soak `runs.jsonl` `deepestFloor` keeps the last descent after a town trip, not the run's deepest: in the 10 Dec
  floor-10 soak, seeds 2, 5 and 6 reached 14, 15 and 18 but report 7, 8 and 14, and the by-floor tables mix in the
  town-return walk. [10 Dec 2026, workday push D1 triage]
- `test:unit` prints unhandled `Error: read ECONNRESET` socket traces on green runs; the source is not traced.
  [10 Dec 2026, workday push, seen by five workers]
- A shared fake sprite sheet for the `src/rendering/__tests__/` tests is ready as a patch, but lint then fails on four
  stale `sonarjs/no-nested-conditional` entries in `eslint-suppressions.json`. Pruning them is a rail change, so it
  needs the rail audit. [10 Dec 2026, workday push T2]

## Docs
- Y39 (happy-dom for the UI tests' fake pages) is done: approved by the owner on 1 Dec ("I approve all the recommendations
  from the decisions for owner."), 29 UI test files on `tests/setup/happyDom.ts`, `ws` overridden to `^8.23.1` for
  GHSA-37g9-w4hg-h9qr. Left on purpose: `platform.test.ts` stubs `document.execCommand` and `createElement` to
  inject failures, and about 11 `src/rendering` tests stub `document` only for canvas contexts, neither a fake page.
  [2 Dec 2026, decisions-tooling]
