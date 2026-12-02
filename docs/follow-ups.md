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
- Y37: soak deaths were mostly `out_of_potions`, so the player bot (`e2e/soak/playerBot.ts`) now makes a town trip when
  its flasks run low, buys from both shops, and drinks earlier under a burst. The owner on 1 Dec: "I meant
  recommendations from the sessions as well." Over seeds 1-18 on the same game commit, `out_of_potions` deaths went from
  10 to 6 and the median deepest floor from 8 to 9 (unpaired, run under machine load). Casters, potion supply and shop
  stock stay as they are and wait for the owner's say-so. [2 Dec 2026, decisions-tooling]

## Engine
- `src/engine/world/floorManager.ts:239-247` `checkClearedFloorRespawn` runs its own clear check and counts the
  companion, summons and risen allies as living monsters (clear mark and density limit), while `DeathResolver` now
  skips every faction-'player' monster (#146): share one filter. [1 Dec 2026, overnight audit, combat]
- `src/engine/combat/impulse.ts:150-170`: a target that clings at a chasm edge (the hero, a 200+ HP boss) returns
  `fellInChasm: true` and one tile too many, so `applyImpulse` skips `landOn` and the landing tile's trap; check
  `spellPipeline.ts:1056`, which reads `fellInChasm`, first. [1 Dec 2026, overnight audit, combat]
- `src/engine/actions/choiceAction.ts:79-86`: the `applyStatus`/`applyBuff` consequences call `applyStatus` without the
  entity or engine, so immunities and the handler's `onApply` are skipped (cotw uses it for haste only).
  [1 Dec 2026, overnight audit, combat]
- `src/engine/actions/rangedAttack.ts:137-156`: the log shows damage before mitigation, the projectile hits whatever
  stands in the way, friend or foe, and `pack.removeItem(ammo.id)` may take a whole stack while logging "Consumed 1x"
  (no cotw item has a `rangedConfig` yet). [1 Dec 2026, overnight audit, combat]
- `src/engine/actions/spell-actions.ts` `ZapWandAction`: the "depleted" refusal names the wand by `this.wand.name`,
  so an unknown empty wand shows its true name; and a cast refused after the zap (unknown spell, a reap's target
  check, no inventory target) still identifies the wand while the charge comes back (no shipping wand reaches it).
  [1 Dec 2026, overnight audit, review of #146]
- Wording: `spell-actions.ts` `cure_status` logs "purging X" when the drinker had no X; the `SearchAction` doc says
  radius 1 but the default is 2; the Essence Siphon line (`combat/deathResolver.ts:166`) reports full gains at near-full
  HP or mana; `items/inventory-manager.ts:211-213` calls a weight in grams "stones"; `items/modifiers.ts:206` says
  `isEnchanted()` counts +N, which `item.ts:318-321` doesn't. [1 Dec 2026, overnight audit]
- `src/engine/items/stacking.ts` `splitItemStack`'s coin branch can never run, and would mint coins if it did; not
  reachable in cotw today. [1 Dec 2026, overnight audit, items]
- Dead or misnamed: `items/item.ts:247-249` `displayName` checks categories 'wand', 'potion', 'scroll' that those
  classes never set; `items/container.ts:343` `isAncestorOf` checks the opposite of its name (logic correct); a worn
  purse sold straight through `Merchant` keeps its coins (`sell_item` already refuses non-empty containers).
  [1 Dec 2026, overnight audit, items]
- About 220 SonarCloud cognitive-complexity criticals (S3776) remain in `src/engine` and `src/content` after #141's
  17; `npm run sonar:issues -- --files <path>` lists them per file. [1 Dec 2026, overnight Sonar sweep]

## Content (cotw pack)

## Presentation
- `src/main/combatText.ts` `CombatTextTracker.reset` doesn't clear its critical-hit targets, so a critical marked
  just before a new game or load can colour the next run's first number on a reused id (carried over unchanged from
  `main.ts` in #139). [1 Dec 2026, overnight lane 2, main.ts split]
- `src/main/hudReadouts.ts` (header, vital orbs, message log, moved out of `main.ts` in #139) has no unit tests.
  [1 Dec 2026, overnight lane 2, reviewer on #139]
- `src/main.ts` `launchGame` is still about 740 lines after #139; the next seams are the save/load wiring and the
  modal callbacks. [1 Dec 2026, overnight lane 2, queue item 1 part B, not reached]
- Colour literals: the palette ratchet stands at 20 (`ui-palette-baseline.json`); lowering it (lane 2 queue item 4)
  was not reached. [1 Dec 2026, overnight lane 2]

## Tests, gates and tooling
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
- The soak runs in the pre-push hook when it should not: `playwright.config.ts:27-29` sets `isSoakRun` when any argv
  entry contains "soak", and the Playwright path inside a worktree named `*soak*` does (42 tests listed there, 41
  without `soak.spec.ts` elsewhere). WebKit then plays the 1500-action soak: cut off at 22.0 min (1320 s) against
  Chromium 4.5 and Firefox 4.8, reason unknown (it stopped mid-run at `keyboard.press`), and its Playwright retry dies in
  0.2 s on "Tracing has been already started" (`soak.spec.ts:198`), so `--retries=1` never reruns it. Fix `isSoakRun`
  (and check `isRecordingRun`) to ignore folder paths, in its own rail-audited PR; then see whether WebKit still crawls
  when soaked on purpose. [2 Dec 2026, Y37 push; the owner: "Proceed as recommended"]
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

## Docs
- Y39 (happy-dom for the UI tests' fake pages) is done: approved by the owner on 1 Dec ("I approve all the recommendations
  from the decisions for owner."), 29 UI test files on `tests/setup/happyDom.ts`, `ws` overridden to `^8.23.1` for
  GHSA-37g9-w4hg-h9qr. Left on purpose: `platform.test.ts` stubs `document.execCommand` and `createElement` to
  inject failures, and about 11 `src/rendering` tests stub `document` only for canvas contexts, neither a fake page.
  [2 Dec 2026, decisions-tooling]
