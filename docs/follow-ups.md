# Follow-ups

Known work that a session found outside its task. The list carries it forward, so session summaries stop repeating
it. Sessions add to it. Moving an item into an issue deletes it here.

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

## Engine
- About 220 SonarCloud cognitive-complexity criticals (S3776) remain in `src/engine` and `src/content` after #141's
  17; `npm run sonar:issues -- --files <path>` lists them per file. [1 Dec 2026, overnight Sonar sweep]
- A bug report's replay checkpoint carries no schema version, so `loadReplayState` (`src/engine/debug/replay.ts:338-353`)
  can mis-decode a report from an older build: stamp `CURRENT_SCHEMA_VERSION` on it and refuse an old one like an old
  save (`migrator.ts` read, never edited). [10 Dec 2026, workday push E5, not dispatched]
- `teachRiteSpell` (`src/engine/magic/killRites.ts`): no test asserts the "Every slot in your grimoires is full" line
  or its `screen_flash` when a kill rite teaches into full grimoires. [10 Dec 2026, workday push E6, not dispatched]
- A vault blueprint without an `@` connector throws only when a floor stamps it (#168); checking every blueprint when
  the pack registers would fail at startup instead. [10 Dec 2026, workday push E1]
- A monster too burdened to move logs the plain "cannot move" line every turn; #173 quieted only the hero's.
  [10 Dec 2026, workday push E3]
- The audit rotation over `src/engine/ai`, status handlers, surfaces and pacts has not started (bugs, dead code,
  missing tests, one pull request per area). [10 Dec 2026, workday push E8, not dispatched]

## Content (cotw pack)
- Thrain greets the hero as if they carry a Rune of Return (`src/content/cotw/town.ts:169`), and Thrym's lines repeat
  on floor 4: fix the conditions and keep the words. [10 Dec 2026, workday push E7, not dispatched]

## Presentation
- Stack counts: inventory, sidebar and console read "Name ×N" through `stackLabel` (#172), but the shop
  (`src/ui/shop/shopDialog.ts:699`, a row can read "Torch (5x) ×2"), `src/rendering/`, the drag `text/plain` payload
  (`src/ui/inventory/inventoryTab.ts:605`), the F2 triage tabs (`src/ui/diagnostic/triageTab.ts:187,189`,
  `actorTab.ts:53`, `pipelineTab.ts:14`) and engine message-log sentences still show the engine's "(Nx)"
  (`Item.displayName`). No test pins "×N" at each `stackLabel` call site. [10 Dec 2026, reviewer on #172]
- Other dialogs that rebuild with `innerHTML` and restore focus through `keepFocus` may lose the moved selection the
  way the shop did before #171. [10 Dec 2026, workday push P2]
- `src/main.ts` `launchGame` is still about 740 lines after #139; the next seams are the save/load wiring and the
  modal callbacks. [1 Dec 2026, overnight lane 2, queue item 1 part B, not reached]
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
- The e2e story-milestones test "mana orb … floating text" failed once in a Chromium gates run and passed alone
  and on every later run: a timing flake to pin down. [1 Dec 2026, overnight lane 2]
- Whether WebKit crawls when soaked on purpose: its 1500-action soak was cut off at 22.0 min (1320 s) against Chromium 4.5
  and Firefox 4.8, reason unknown (it stopped mid-run at `keyboard.press`). #157 ended the accidental soak in the
  pre-push hook. Its Playwright retry also dies in 0.2 s on "Tracing has been already started" (`soak.spec.ts:197`
  against `trace: 'on-first-retry'`), so `--retries=1` never reruns it. [2 Dec 2026, Y37 push]
- Soak player bot, two caster stalls in 18 seeds: seed 1 (floor 11) pressed `KeyS` (search) for 1477 actions on one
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
  `../../e2e/soak/shedPlan`; a shard-pickup case and a floor-6 caster soak rerun would confirm the drop loop is gone.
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
