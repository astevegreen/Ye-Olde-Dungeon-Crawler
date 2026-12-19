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
Chunks may run side by side when their file lists don't overlap. A chunk that touches the engine, or anything players
see, runs the `reviewer` before the push (`CLAUDE.md`, Pushing); `engine.ts` edits also need `§8.1 exception` lines.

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
- 18 Dec, on the follow-ups wrap-up ("proceed on recommendations"): kept as built per Y34 (owner, 1 Dec): a chain on a
  cast that dealt no damage still leaps for the spell's `basePower`, or 16 (`SpellPipeline.executeChainEffect`), so a
  Grið forged with lightning still arcs to another foe. [18 Dec 2026, follow-ups wrap-up]
- Open, from AI playtest round 1 ([`playtests/2026-12-18-round-1.md`](playtests/2026-12-18-round-1.md)):
  1. Early Seiðr: five of six testers ran dry after about three Magic Arrows (3 mana, pool `int*2+5`, rest regen 1 per
     2 turns) while the rite countdown refuses Rest; 11 of 20 in round 4. Options: (1) keep as built, (2) a cheaper or free first arrow in
     the prologue, (3) say once, when Seiðr runs low, that melee and kills restore it. Rec: Option 3.
  2. Reading before play: the controls card and early tips (factions, grimoire, kill rites, pacts) felt like homework
     to five of six, and again to five of six in round 2. Options: (1) keep, (2) hold the tips until the prologue raid
     ends, (3) shorten the controls card to movement, F and the spell keys. Rec: Options 2 and 3.
  3. Diagonals: three testers missed that Y U B N move diagonally (`src/rendering/inputKeys.ts:16-19`). Options: (1)
     keep, (2) show Y U B N on the controls card. Rec: Option 2.
  4. Statues and frozen fountains in the village read as walkable to three testers, and to four of six in round 2,
     who bumped the fountain under the raid countdown (its 2x2 footprint matches its sprite). Options: (1) keep, (2) a
     darker base or outline on blocking village props. Rec: Option 2.
  5. Auto-explore: both Opus testers wanted it on floor 1, where exploring felt slow. Options: (1) none, (2) a key that
     walks to the nearest unexplored tile and stops on sight of a monster. Rec: Option 2.
- Open, from AI playtest round 2 ([`playtests/2026-12-19-round-2.md`](playtests/2026-12-19-round-2.md)):
  1. The raid countdown: four of six testers saw it but didn't know that a villager not freed in time is lost, or that
     killing the warlocks doesn't stop it; eight of twelve in round 3, fourteen of twenty in round 4
     (`src/content/cotw/prologue.ts:247`, `:278`). Options: (1) keep, (2) say in the objective that each villager still held when the rite ends is lost, (3) Option 2, plus a log line when a
     villager is lost. Rec: Option 3.

## Chunk P: AI playtest round 1, presentation (`src/ui/navigation.ts`, `src/ui/console/consoleModel.ts`, `src/ui/shop/shopDialog.ts`, `src/rendering/mapPointer.ts`)
- Click-to-walk stops on every step that any hostile is in view (`src/ui/navigation.ts:78-81`), even one already in view
  when the walk began or the one clicked; five of six testers gave up on it. Interrupt only for a hostile that newly
  comes into view, and say "No path" when nothing moves. [18 Dec 2026, AI playtest round 1]
- The objective hint's bearing flips between NE and SE on one tile of sideways drift (`src/ui/console/consoleModel.ts:246`,
  raw sign of dx and dy): give it a dead-zone, so a target 11 south and 1 east reads S. [18 Dec 2026, AI playtest round 1]
- The context key re-resolves on every press (`consoleModel.ts:71-125`), so a second F after a kill rests: hold Attack
  for the press after a kill, or make Rest need its own key. [18 Dec 2026, AI playtest round 1]
- Shop keys 1-9 buy at once and the rows renumber after a sale (`src/ui/shop/shopDialog.ts:223-225`): select on a digit
  and buy on Enter, or keep numbers fixed while the dialog is open. [18 Dec 2026, AI playtest round 1]
- The map hover card stays on its old tile after a click and the camera's recentre (`src/rendering/mapPointer.ts`, set
  on mouse move only): clear it on click. [18 Dec 2026, AI playtest round 1]
- Click-travel into a villager's tile talks to them, the hero stays put, and travel says "you were carried off your
  path" (`src/ui/navigation.ts:130`, a blink's message; the bump is `src/engine/actions/movement.ts:49-58`): stop the
  walk quietly, or stop it one tile short of an NPC. [19 Dec 2026, AI playtest round 2]

## Chunk Q: AI playtest round 2, inventory (`src/ui/inventory/inventoryTab.ts`, `src/ui/styles/inventory.css`)
- The Purse line shows coins held against capacity (`inventoryTab.ts:305`), not their worth, which only the character
  sheet and shops show; all four round 2 testers who gave their gold read the coin count as their money. Show the
  total worth beside it. [19 Dec 2026, AI playtest round 2]
- The weight bar is a plain percent of max carry (`inventoryTab.ts:298-300`), with no mark where Burdened starts
  (about half): add a tick there. [19 Dec 2026, AI playtest round 2]
- Equipped and empty paper-doll slots share their box and name styles (`inventory.css:85-117`); only the icon and an
  empty slot's dashed border differ, and a tester missed their starting armour. Give a filled slot its own style,
  checked with `visual-check`. [19 Dec 2026, AI playtest round 2]

## Unsorted
- Magic Arrow fires and spends Seiðr when its ray hits a wall or nothing (`src/engine/actions/spell-actions.ts:137-143`
  refuses only for spells that need a target); check whether the aim overlay already warns, then refuse a blocked ray
  free, as a refused blink is. [18 Dec 2026, AI playtest round 1] The same for a target past its range (Magic Arrow
  reaches 6): only blink and swap refuse "Too far" (`src/engine/magic/spellPipeline.ts:894-905`), and the aim card's
  range note is for bursts only (`src/rendering/targeting-overlay.ts:569-586`). [19 Dec 2026, AI playtest round 2]
  Seven of twelve round 3 testers lost Seiðr to it, the most raised defect of that round. [19 Dec 2026, AI playtest
  round 3] A friendly in the ray's path gets no warning either: the aim card's "X is in the way" note is for bursts
  only (`targeting-overlay.ts:569-575`), and a round 4 arrow aimed at a warlock hit Bjorn (`src/engine/magic/castReach.ts:184`).
  Work the shortfall note out for rays too. [19 Dec 2026, AI playtest round 4]
- A content pre-hook's refusal never reaches the player: during the prologue raid, Talk or a bump on Bjorn or Ranvild,
  a barred door and a captor-guarded villager refuse with a line (`src/content/cotw/prologue.ts:419`, `:425`, `:430`,
  `:499`), but the pipeline returns a short-circuited result unlogged (`src/engine/actions/actionPipeline.ts:111-116`,
  §8.1) and the key and console callers drop it (`src/rendering/input-handler.ts:145`, `src/main.ts:663-671`). Five of
  twelve round 3 testers found Talk dead, and one quit stuck behind Bjorn; nine of twenty in round 4. Log a refused player action's message once,
  as a wall bump does (`movement.ts:216-218`). [19 Dec 2026, AI playtest round 3]
- Playtest signals count pressing 1 (the spell aim) as an input with no effect in all twelve round 3 runs: in the game,
  the state key leaves out the screen hash (`scripts/playtest/signals.mjs:26`), so opening an overlay or the aim reads
  as nothing. Count a changed screen hash as an effect, or skip inputs that only open an overlay. [19 Dec 2026, AI
  playtest round 3]
- Character creation never says what STR, INT, CON and DEX do: the rows carry only "Raise/Lower STR" titles
  (`index.html:181`), and the leftover-points dialog (`src/ui/title-screen.ts:387`) asks where points go before anything
  explains them; 11 of 20 round 4 testers, and every newcomer embarked with points unspent. Give each stat a one-line
  description of what it feeds. [19 Dec 2026, AI playtest round 4]
- AI playtesters don't reach the dungeon: in round 4 all twenty quit on their own (20-111 actions) against a 400-turn
  budget, Haiku in the prologue raid and Sonnet mostly "to give feedback", so two of twenty saw floor 1. Give
  `scripts/playtest/run.mjs` a dungeon start (a fresh hero on floor 1) and a play-prompt line asking the tester to play
  until stuck or dead (`scripts/playtest/personas.mjs`). [19 Dec 2026, AI playtest round 4]
- The stairs line ("You stand upon stairs leading down…") is logged on every step that lands on stairs
  (`src/engine/actions/arrival.ts:25-28`, run by `movement.ts:266`), so a click-travel path that crosses stairs leaves a
  stale line and a following '>' fails: skip it mid-travel, or log it only where travel stops. [19 Dec 2026, AI
  playtest round 2]
- Shops have no name on the map: the hover card names only stairs and doors
  (`src/rendering/tacticalTargetOverlay.ts:141-153`), and the building names in `TOWN_BUILDINGS`
  (`src/content/cotw/townLayout.ts:58-63`) never reach it. Name a shop's door on hover. [19 Dec 2026, AI playtest round 2]
- Brandr's and Sigrun's freed lines say the gift drops "at your feet" (`src/content/cotw/prologue.ts:116`), but
  `freeVillager` drops it on the villager's tile (`prologue.ts:271-273`): drop it on the hero's tile, or change the
  line. [19 Dec 2026, AI playtest round 2]
- Two round 2 testers found the text too small; none found the Interface size setting
  (`src/ui/settings/settingsManager.ts:131`). Check that it scales the message log and stat boxes, and point to it from
  the controls card or help. [19 Dec 2026, AI playtest round 2]
- The playtest API runners (`scripts/playtest/runners/apiRunner.mjs`: `anthropic:`, `openai:`, `gemini:` models) have
  only played against a scripted fake endpoint; once a key is set, run one short tester per provider
  (`--personas newcomer --turns 25 --keep-screenshots 4`) and fix what the live API refuses. [18 Dec 2026, PR #258]
- About 350 SonarCloud blocker and critical issues are open on `main` (16 Dec), many of them cognitive-complexity
  (S3776) in `src/engine`, `src/content` and `src/ui`; `npm run sonar:issues -- --files <path>` lists them per file.
  A chunk takes on the findings in its own files. [1 Dec 2026, overnight Sonar sweep; recounted 16 Dec]
- Combat numbers: harm to a monster that is neither a melee blow (`damage_dealt`) nor a spell hit (`spell_hit`)
  emits no event, so a monster hit by it before the next `update()` shows no number: a surface reaction a spell lit
  (`surfaces/surfaceGrid.ts:294`), a push into a wall or chasm (`combat/impulse.ts`), a monster's wind-up surge
  (`actions/combat.ts:374`), traps and hook `damage` primitives (`hooks/hookDispatcher.ts:356`). [18 Dec 2026,
  reviewer on the follow-ups wrap-up]
- `src/main.ts`'s `damage_dealt` and `spell_hit` routing to `CombatTextTracker`, and the `firstKeyLabel` call sites,
  have no test: `main.ts` is not unit-testable. [18 Dec 2026, reviewer on chunk I and the follow-ups wrap-up]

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
