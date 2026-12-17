# Follow-ups

Known work that a session found outside its task. The list carries it forward, so session summaries stop repeating
it. Sessions add to it. Moving an item into an issue deletes it here.

> **Long-form testing is deferred** (owner, 15 Dec 2026; `CLAUDE.md`, Verification): items marked *deferred* below wait until the owner says the rules and mechanics are locked in.

## How to use
- The work is grouped in chunks: each is one pull request's worth, and its heading names the files it touches. A
  session takes a whole chunk ("Do chunk C of docs/follow-ups.md, one PR").
- Chunks whose files don't overlap can run at the same time, each in its own session and worktree. Under
  "Running chunks together" below: which chunks run side by side, and which must wait for another to merge.
- A new item goes in the chunk whose files it touches; one that fits none goes under Unsorted. Grep this file before
  adding: an item already here gets nothing more.
- One item per bullet: what is wrong or missing, and where (`path:line`, an issue number), then the date found and
  how, in brackets.
- Finish an item: delete its bullet in the same commit. A chunk left empty loses its heading.
- A decision only the owner can make goes to the owner as a question; one still unanswered waits under Owner decisions,
  marked "Open".

## Running chunks together
- Wave 1, side by side: A, C, F, H.
- Wave 2, side by side: B (after A merges: both can reach `magic/spellPipeline.ts` through blink and teleport
  landings), D, G, I.
- Any time: E (the only chunk in `engine.ts`), J, K.
- Engine chunks (A to E) and any chunk players see run the `reviewer` before the push; E also needs `§8.1 exception`
  lines (`CLAUDE.md`, Commits).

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
- 16 Dec, on the improvement push's plan: "approved every recommendation in it". Done: the altar's words (C1), casters
  that follow their data (C2), too-deep vault guards swapped (C3), any wound wakes a pacified monster (C4), the Pact of
  the Swarm pays only on floors it made busier (C5), ranged attacks deleted (C6), Hrefna newest first (C7), the shop's
  "Pack · Load" line (C8), the "+1 pt" badge (C9). Kept as built, no change: R and Enter do nothing while the map is
  open. Parked by the owner: caster tuning, potion supply and shop stock (until a soak, deferred 15 Dec); P-24, P-27,
  P-37; moving soak-shaped tests to the `tooling` Vitest project. [16 Dec 2026, improvement push W22]
- 16 Dec, on the questions the push raised as it ran: "Approve all recommendations" (twice) and "1". Done: ask before
  embarking with points unspent; nothing selected after a shop row sells out; a first Enter at nothing in sight warns,
  free; the first-spell objective's words; poison and burning wake a pacified monster, and Grið takes neither them nor
  a shove, pull or blink from its neighbours; the Swarm pact's words; no ranged hit on the Character tab; full packs
  of pack monsters; a blink at a wall or out of range is refused free, and the aim stays open. [16 Dec 2026, improvement
  push W22]
- 16 Dec, on the push's last three questions: "a:2, b:1, c:2". Done: a trap springs under whatever is put down on it
  (`setDown`, `dungeon/landing.ts`: a blink, a teleport, a swap, Trickster's Step, and by the same rule Shadow-Step's
  slip, a mana surge's throw, a teleport rune's exit, a wall raised under a creature, and the companion or neutral the
  hero trades places with). Kept as built, no change: a purchase may leave the hero too burdened to move (the shop
  shows "Pack · Load"). Built: the plan's optional items S3, S4, S5 and S10.

## A. Steps and landings
Files: `src/engine/dungeon/landing.ts`, `src/engine/actions/progressOffer.ts`, `src/engine/actions/movement.ts`,
`src/engine/types/manifest.ts`.
- One step can open two choice windows, a tile's and a story trigger's, since `offerProgressChoices`
  (`src/engine/actions/progressOffer.ts:76-81`) runs the story triggers even when the tile opened one (read, not
  reproduced). A slide or fling checks for secret doors round the tile stepped onto, not where the hero ends
  (`actions/movement.ts:297-298`). Blink, teleport and swap landings (`setDown`, `src/engine/dungeon/landing.ts`)
  never announce stairs or open a tile's choice. [16 Dec 2026, improvement push S1]
- Holy ground burns a Hel-touched bearer on a step or an attack only, never on a shove, blink, teleport, swap or fling
  (`burnOnSacredGround`), and `flingIfDue` (`actions/movement.ts`) never refreshes the hero's view before the landing
  (both read, not reproduced). [16 Dec 2026, reviews of trap landings]
- During the opening raid, a Phase Door scroll can drop the hero inside a barred house until the raid ends (doors
  count as a way through). [16 Dec 2026, improvement push D2a]
- The comment on `StoryChoiceTrigger` (`src/engine/types/manifest.ts:614`) says story triggers are checked in
  `movement.ts`; the check is in `actions/progressOffer.ts`. [16 Dec 2026, improvement push S1]

## B. Spell casting
Files: `src/engine/magic/spellPipeline.ts`, `src/engine/actions/spell-actions.ts`, `src/engine/economy/services.ts`,
`src/engine/combat/deathResolver.ts`. Runs after A.
- A refused Blood Reap with a Wildfire item logs "Wildfire turns..." and draws a random element each time, since the
  Wildfire step (`src/engine/actions/spell-actions.ts:140-145`) runs before the refusals at :159 and :164. Ground
  spells aimed at solid rock are not refused (`SpellPipeline.aimRefusal` covers only blink
  and swap), so the cast may be spent for nothing (read, not reproduced). [16 Dec 2026, improvement push ANSWERS]
- A caster its own blink or swap kills on a trap still runs the spell's later effects and what neighbours lend it
  (`SpellPipeline.executeSelfSpell`, `executeTargetedSpell`; read, not reproduced). [16 Dec 2026, reviews of trap
  landings]
- The "which statuses are afflictions" filter is written in three places (`actions/spell-actions.ts:422`,
  `economy/services.ts:188`, `afflictionsOf` in `magic/spellPipeline.ts`); one helper would serve. [16 Dec 2026, improvement push D2b]
- `src/engine/magic/spellPipeline.ts` has two damage sites (`takeElementalDamage` in `applyDamageEffect` and `executeChainEffect`) that could move
  onto `harm()` in `combat/deathResolver.ts` if `harm` also took terrain and pierce; the chain's kept guard goes with
  the next suppression prune (a rail edit). [16 Dec 2026, improvement push S2]

## C. Monster AI
Files: `src/engine/ai/aiRegistry.ts`, `src/engine/ai/behaviorTree.ts`, `src/engine/ai/casterRules.ts`,
`src/engine/entities/monster.ts`.
- An ally's `guardHeroAction` (`src/engine/ai/aiRegistry.ts:469-486`) seeks only the nearest hostile within
  `seekRadius`: if that one is walled off, the ally returns to the hero even when a farther foe in range is reachable.
  Also from #206: where a creature blocks a corridor and the only way round is long, an ally more than about 10 tiles
  away can shuttle until the hero moves (hostiles do the same), and it gives up on a foe within 6 tiles whose way round
  in the open is over about 10. `src/engine/ai/__tests__/guardHero.test.ts` pins only the sealed foe: no test for the
  door step, a blocked corridor, a revealed trap or an unreachable hero. [10 Dec 2026, reviewer on #180; 16 Dec,
  improvement push W16]
- The legacy `behaviorTree` fallbacks (Caster, Melee, Brute, Coward), reached when an `aiRoutineId` is mistyped, differ
  from the current strategies. [10 Dec 2026, workday push E8]
- `src/engine/ai/casterRules.ts:36-37`: a chance-based Slow is picked without checking that it reaches, so at a corner
  the Malice Weaver, Dark Sorcerer or Ancient Wyrm can lose a turn although lightning would land. No worse than before;
  a fix changes the Weaver too. `Monster.createFromDefinition` (`src/engine/entities/monster.ts:317`, used for vault
  guards, summons and raised foes) ignores `spellCooldown`, so those can cast on their first turn while floor-spawned
  ones wait first. [16 Dec 2026, improvement push C2]
- Unchecked `addItem` answer: `src/engine/entities/monster.ts:152` (starting loot). Read, not reproduced. [16 Dec
  2026, improvement push D2c]

## D. Saves, replay and triage
Files: `src/engine/storage/serializer.ts`, `src/engine/storage/legacyMagic.ts`, `src/engine/debug/replay.ts`,
`src/engine/debug/triage.ts`, `src/engine/quest/dungeonArc.ts`.
- Replay version gate (#177), left over: a state snapshot or a bare save loaded by `loadReplayState`
  (`src/engine/debug/replay.ts:375-379`) is migrated only when it carries `schemaVersion` and `data`, so a bare save
  without them skips the gate; no test sends a refused report through a copied Markdown report or a `replay-gz` block.
  [10 Dec 2026, reviewer on #177; rechecked 16 Dec, improvement push W22]
- A bug-report replay of a run where a monster stuns the hero during turns a dialog postponed: live play runs the
  hero's next action, replay forces a pass. Found by reading, not reproduced. [16 Dec 2026, improvement push W3]
- Unchecked `addItem` answers: `src/engine/quest/dungeonArc.ts:798` (a shard into a new carrier's pack),
  `src/engine/storage/serializer.ts:966` (an overfull monster pack could lose an item on load). Read, not reproduced.
  [16 Dec 2026, improvement push D2c]
- The rooms-and-corridors fallback layout reports no vaults, so a packmate may stand in one there
  (`src/engine/quest/dungeonArc.ts:245-247`; reporting them would also move fixture sites, stones and traps).
  [16 Dec 2026, improvement push ANSWERS]
- F2 `diagnostics.teleportToStairs` returns null, as if it had failed, when the hero already stands on those stairs
  (`GameMap.moveEntity` refuses a move onto the hero's own tile; `src/engine/debug/triage.ts:155-164`).
  [16 Dec 2026, improvement push W15]
- In an unconverted old save, quick keys [spell, its retired alias, the same spell] lose the third key
  (`convertLegacyMagic`, `src/engine/storage/legacyMagic.ts:91`, compares with the raw earlier keys); very rare.
  [16 Dec 2026, improvement push W7]

## E. `engine.ts` batch (§8.1)
Files: `src/engine/engine.ts`, `src/engine/pacts/pactManager.ts`, `src/ui/characterMenu/pactsTab.ts`.
- `_lastCloseCallTurn` (`src/engine/engine.ts:205, 1004`) is not saved, so a load can log one extra "close call" line;
  derive it from the last `close_call` in `discoveryEvents`. [16 Dec 2026, improvement push W7]
- Pacts: no pact sets `monsterStatMultiplier` and the engine applies it nowhere (`src/engine/pacts/pactManager.ts:11,178`,
  shown on the Pacts tab at `pactsTab.ts:177`). Apply it when a pact first needs it, or delete the field and the line;
  applying it needs `engine.ts` (§8.1). [16 Dec 2026, improvement push S6]

## F. Content wording and content tests
Files: `src/content/cotw/*`, `src/ui/altarModal.ts`, `src/ui/console/consoleModel.ts`,
`src/engine/types/engineContext.ts`.
- Words that promise less than the rule does: desecrating Tyr's altar says "alerts the crypts" and "Plunder the barrow"
  says "the dead stir" (`src/content/cotw/choices.ts:128`, `ironClans.ts:196`), but both run `alertMonsters` radius 14,
  which wakes every hostile there. Ratatoskr "snatches your offering" (`choices.ts:528`) but takes nothing. Rime Floor's
  text (`waveOneSpells.ts:146`) names the stun and leaves out that the impact also hurts (`combat/impulse.ts:41`).
  [16 Dec 2026, improvement push C1, C11]
- Hrefna: a first Void Debt taken in town reaches her one action late, since `COTW_HREFNA_HOOK` runs before
  `COTW_FIRST_VOID_DEBT_HOOK` (`src/content/cotw/index.ts:227, 236`), and her debt reply (`hrefna.ts:66`) can be her
  last line for good, even once the debt is paid. Both older than C7. [16 Dec 2026, improvement push C7]
- Grið: forging arcane onto it, or any spell that deals no damage, is allowed and gives it nothing, and the forge
  preview still says it "strikes as X or Y" (`src/ui/altarModal.ts:336`). [16 Dec 2026, improvement push C4]
- The one-pact chip's tooltip has no full stop between the cost and "Reward:" (`src/ui/console/consoleModel.ts:190`),
  since no pact's `curseDescription` ends with one. [16 Dec 2026, improvement push ANSWERS]
- `draugr_barrow` (`src/content/cotw/vaults.ts:36`) does not set `scriptedOnly`, so if floors 6-9 ever fell back to the
  plain layout a random vault draw could take it and lose its draugr (0 of 160 generated floors did); no test checks a
  random vault's guard on a generated floor, nor a forced vault on the rooms-and-corridors route (the tests call the
  stamper directly). [16 Dec 2026, improvement push C3]
- No test saves and reloads Thrain's greeting (`src/content/cotw/narrative.ts`, town hook); low risk, since the hook
  works it out again after every action in town (an old town save keeps the old greeting until the hero acts on
  floor 0). [10 Dec 2026, reviewer on #181]
- No test covers `COVEN_CHANNELER_STRATEGY`'s `holdsGround` keeping a low-HP channeler from fleeing
  (`src/content/cotw/prologue.ts:528`). [16 Dec 2026, second look on #181, improvement push W21]
- `EngineContext`'s three companion members (`src/engine/types/engineContext.ts:49-51`) could be
  `Pick<Companion, 'name' | 'inventory'>`; do it together with the double engine import at
  `src/content/cotw/relic.ts:1-2`. [16 Dec 2026, improvement push D2b, PR 216 Sonar]

## G. Shop and inventory
Files: `src/ui/shop/*`, `src/ui/inventory/*`, `src/engine/economy/merchant.ts`,
`src/rendering/tacticalTargetOverlay.ts`, `src/rendering/targeting-overlay.ts`, their CSS.
- Stack counts: inventory, sidebar, console, shop rows and the drag payload read "Name ×N" through `stackLabel`, but
  the sage, temple and bank lists (`src/ui/shop/shopPanels.ts:185, 251, 343`), the map's target card
  (`src/rendering/tacticalTargetOverlay.ts:134, 137`) and engine message-log sentences ("Sold Torch (5x) for ...",
  `src/engine/economy/merchant.ts:324`) still show the engine's "(Nx)" (`Item.displayName`).
  [10 Dec 2026, reviewer on #172; narrowed 16 Dec, improvement push W9]
- Shop: pressing J (`shopDialog.ts:484`) sets the Sell tab without `setTab`, and Buy and Sell share one `gap`
  (:122), so after a sell-out on both tabs Down can jump to the last row (nothing is traded by mistake); the shop keeps
  its own `pressFocused` (:263) beside `src/ui/pressFocused.ts`. The inventory's Weight limit uses plain strength
  (`inventoryController.ts:822-826`), the shop and Character tab `carryStrength`, so they disagree with an Ox-Shoulders
  item worn. [16 Dec 2026, improvement push C8, W9]
- Inventory: `inventoryTab.ts:562, 578` act on `e.detail >= 2`, so a third quick click uses whatever moved into that
  cell; number pad Enter does nothing in the inventory (`inventoryController.ts:615, 668`) or to confirm an aim
  (`src/rendering/targeting-overlay.ts:244`). [16 Dec 2026, improvement push W9, D1-13]
- Focus lost on a redraw: the inventory's split or drop window when a +/- button reaches its limit
  (`src/ui/inventory/inventoryTab.ts:431-441`, focus slips to the backpack). [10 Dec 2026, workday push P2; 16 Dec,
  improvement push W17]
- At 800x600 the shop's list and detail panel run under the footer (the dialog body scrolls), and in the inventory
  "Pick up all" overlaps "Coins" and the Item panel is cut off at the right; seen in captures, older than this push,
  not compared with `main`. [16 Dec 2026, improvement push D1]

## H. Menus, dialogs and key settings
Files: `src/ui/characterMenu*`, `src/ui/choiceModal.ts`, `src/ui/masteryChoiceModal.ts`, `src/ui/controlsPrimer.ts`,
`src/ui/saveSlotModal.ts`, `src/ui/settings/*`, `src/ui/saveCodeModal.ts`, `src/ui/saveImporter.ts`,
`src/ui/commandPalette.ts`, the HUD header's CSS.
- Focus lost on a redraw: the character menu's tab strip and footer buttons (`characterMenuModal.ts` `refreshChrome`),
  `saveSlotModal.ts:199, 244` and `settings/keybindModal.ts:202, 368` (they focus the dialog, not the button that had
  it; Escape still works). The bestiary list jumps to the top on every redraw (`characterMenu/bestiaryTab.ts:160-178`,
  old); arrow keys move a sub-tab or filter while focus stays on the clicked one (`storyTab.ts`, `bestiaryTab.ts`,
  `spellbookTab.ts`); no test of focus when a selection goes empty, when Look follows the map, or when the message log
  closes the map. [10 Dec 2026, workday push P2; 16 Dec, improvement push W17, W13]
- A key held with focus on a dialog itself confirms a choice or closes the primer (`choiceModal.ts:123`,
  `masteryChoiceModal.ts:159`, `controlsPrimer.ts:68`), and the repeat can climb stairs after it closes; read, not
  reproduced. [16 Dec 2026, improvement push W1b]
- At 1366 px the wider header badge cuts the hero's name, location and level short at 12 unspent points (PR 195). The
  Pacts tab at 1024 px has "Not on the final floor." (`pactsTab.ts:187`) tight against the Gold row below it.
  [16 Dec 2026, improvement push C9, ANSWERS]
- Key settings: on a Dvorak layout `>` shares a key with the Character Menu and Settings judges a key's place before
  its character; the stair hints still say "or [Enter]" to a player who gave Enter another job; the key screen shows an
  old saved binding that never fires (Wait on Shift+.) as if it worked. [16 Dec 2026, improvement push D1-4, W14]
- Save-code window and import, small leftovers (read, not reproduced): a held Enter on Close can reopen the window
  (`src/ui/saveCodeModal.ts:221-235`); a second file dropped while the "Import anyway" warning is up may leave the first
  warning's key listeners (`src/ui/saveImporter.ts:151-226`); drag-and-drop import has no test of its own
  (`saveImporter.test.ts`). [16 Dec 2026, improvement push W8]
- `commandPalette.ts`'s focus test (`src/ui/__tests__/commandPaletteFocus.test.ts`) uses a stand-in text box and its
  comment says unit tests have no DOM; a happy-dom test with real focus would catch the fault every time.
  [16 Dec 2026, improvement push W2]

## I. `main.ts` and its helpers
Files: `src/main.ts`, `src/main/*`, `src/rendering/map-overlay.ts`.
- Key labels: `formatPotionKey` and `contextKey` (`src/main.ts:476, 726`) format key codes by hand instead of with
  `keyLabel`, so a slot or context action rebound to an arrow key shows "ArrowUp" on the HUD. [16 Dec 2026,
  improvement push D1-4]
- The map viewer is not on the modal stack, so a toast already showing when M opens it can cover the bottom of its X
  for a few seconds; one `replaceToasts()` in `MapOverlay.sync()` (`src/rendering/map-overlay.ts:140`).
  Opening Look with the HUD button does not stop a rest or click-travel under way (`main.ts:1160`), so turns keep
  passing (read, not reproduced). [16 Dec 2026, improvement push D1-b, W2]
- `CombatTextTracker` (`src/main/combatText.ts`) learns a monster only once it is seen, so a monster that appears and
  is hit or killed by a companion or another monster before the next `update()` shows no number. Fix: pass target,
  amount and position from the `damage_dealt` handler in `src/main.ts:1396`. [16 Dec 2026, improvement push W10]
- `src/main.ts` `launchGame` is about 280 lines (:1362-1643); the next split is the input-handler wiring in its
  `if (!renderer) {…} else {…}` block (:1488, about 125 lines, mostly the same in both). The slot wiring in `main.ts` is
  covered only by the browser tests (`e2e/core-loop.spec.ts:423`); `registerCommands` (`main.ts:1455`) likewise, and
  moving its catalog-to-palette mapping into `src/main/` would let a unit test cover it. A permanent test that launches
  `main.ts` under happy-dom needs a fake 2D canvas context and `VITE_THEME=cotw`. [10 Dec 2026, workday push P5; 16 Dec, W19, W20]

## J. Browser test coverage
Files: `e2e/`.
- After a relaunch, no browser test uses F1-F3, the palette, Shift+M, the shop's Compendium and Rune tree links or a
  container double-click (`e2e/core-loop.spec.ts:423`), nor the routes "new hero after death", "Load the autosave" on
  the game-over screen, F2 > Load State From Report and a file drop; all read correct. [16 Dec 2026, improvement push W19]

## K. Tooling (rail audit)
Files: `scripts/`.
- `node scripts/gemini-audit.mjs specs` and its prompt `scripts/gemini-prompts/spec-audit.md` audit sprint issue
  specs against `docs/sprint.md`, archived with the sprints: archive the mode and prompt, or rework them to audit a
  plan without a sprint. [28 Nov 2026, sprint archive]
- SonarCloud criticals in rail files: `scripts/lib/gate-stamp.ts:66,82` and `scripts/check-ui-palette.ts:56` (S2871,
  sort without a comparator) and the `scripts/check-engine-*` complexity findings; each change gets the rail audit.
  Still open on 16 Dec. [1 Dec 2026, overnight Sonar sweep]

## Unsorted
- About 350 SonarCloud blocker and critical issues are open on `main` (16 Dec), many of them cognitive-complexity
  (S3776) in `src/engine`, `src/content` and `src/ui`; `npm run sonar:issues -- --files <path>` lists them per file.
  A chunk takes on the findings in its own files. [1 Dec 2026, overnight Sonar sweep; recounted 16 Dec]

## Parked and deferred
Not for a chunk until the owner says so.
- Monster spell damage neither scales with the floor (`scaleMonsterStats`, `src/engine/dungeon/spawner.ts:109`, raises
  hp, attack and defence only) nor meets the hero's defence, while melee falls to the 1-damage floor against a
  mid-game hero: casters dominate floors 7-11 and will fall behind deep down. A balance question; caster tuning is
  parked by the owner (16 Dec). [10 Dec 2026, Winter Hag analysis]
- Colour literals: the palette ratchet stands at 20 (`scripts/ui-palette-baseline.json`); lowering it needs a rail
  edit and buys little while cotw is the only shipping pack. [1 Dec 2026, overnight lane 2; 16 Dec, improvement push W22]
- Soak-shaped unit tests (`src/engine/__tests__/chaosSimulation.test.ts` and its kind) move to the `tooling` Vitest
  project (`vite.config.ts:10-15`), so `npm test` stays fast. Parked by the owner (16 Dec): the tooling project runs at
  commit only when tooling changed, which likely loosens a gate. [27 Nov 2026, sprint planning-day pass]
- *Deferred (soak):* whether WebKit crawls when soaked on purpose: its 1500-action soak was cut off at 22.0 min (1320 s) against Chromium 4.5
  and Firefox 4.8, reason unknown (it stopped mid-run at `keyboard.press`). #157 ended the accidental soak in the
  pre-push hook. Its Playwright retry also dies in 0.2 s on "Tracing has been already started" (`soak.spec.ts:197`
  against `trace: 'on-first-retry'`), so `--retries=1` never reruns it. [2 Dec 2026, Y37 push]
- *Deferred (soak rerun to confirm):* soak player bot, two caster stalls in 18 seeds: seed 1 (floor 11) pressed `KeyS` (search) for 1477 actions on one
  tile at full HP, with `trapCrossings` 0, so the walled-in escape never fired (load `1/save-4300.txt` to tell a
  closed pocket from unreachable stairs); seed 4 (floor 6) looped `G`, `I`, `Tab`, `ArrowRight` x5, `D`, `Escape` x2
  in the character menu for ~1340 actions (check what `D` does there, a bot or a menu bug). Both in
  `.prompts/soak/player/`. [1 Dec 2026, overnight soak]
- *Deferred (soak):* `e2e/soak/playerBot.ts:859-863`: a refused aim now stays open, so the bot can press Enter on the
  same stranding tile again and again; have it press Escape after a refused aim. It also counts coins in the purse and
  pack, not in a worn belt (:714); when soaks resume, check that it still casts at an empty tile against the new
  "Nothing in sight" warning (about :856); and `castPaidNothing` (`e2e/soak/castMana.ts:23`) prices a cast as `manaCost`
  minus discount, skipping the engine's multipliers and 1-mana floor (`src/engine/magic/castNumbers.ts:163-168`), so it
  can miss a cast that wrongly paid nothing (it never flags a legal one). [16 Dec 2026, improvement push ANSWERS, D2c, W6]
- *Deferred (soak):* `e2e/soak/shedPlan.ts` (#169) now has `scripts/__tests__/soakShedPlan.test.ts`; a shard-pickup
  case would still confirm the drop loop is gone, and the floor-6 caster soak rerun is deferred (15 Dec). [10 Dec 2026,
  workday push T4a]

## For the owner
- SonarCloud false positives to mark on sonarcloud.io, signed in: S8689 at `scripts/balance-report.ts:330` and
  S6859 at `scripts/capture/map-scene.mjs:13`. Still open on 16 Dec. [1 Dec 2026, overnight Sonar sweep]
