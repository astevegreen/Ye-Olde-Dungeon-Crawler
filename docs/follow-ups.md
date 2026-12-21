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

The playtest chunks (21 Dec), none started, waiting for the owner's go-ahead:
- Side by side: R, S, T, U, V and W. Two items may reach another chunk's files: V's shop bearing (`consoleModel.ts`, U)
  and W's Look cursor (`input-handler.ts`, T); if one does, it lands after that chunk.
- S is judged with R merged, since both change how armour and early fights feel.
- P waits for U (both touch `src/main.ts`).
- Last, one small playtest round to compare with round 9.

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
- 19 Dec, on AI playtest rounds 1-4 ("I approve all your recommendations except for #7"): early Seiðr (round 1's
  question 1, Option 3). The raid logs one line the first time the hero's Seiðr falls below their cheapest spell. The
  recommendation said "melee and kills restore it", but they don't: kills restore Seiðr only with Spell-Thief gear or
  the Slayer's Compendium's Essence Siphon (`deathResolver.ts`), and melee never does. So the line tells what is true: no resting while the rite
  lasts, so fight on with the weapon or drink a Seiðr draught. Whether kills should restore Seiðr is a new rule, put
  to the owner. [19 Dec 2026, AI playtest rounds 1 and 4]
- 19 Dec, on AI playtest rounds 1-4 ("I approve all your recommendations except for #7"): reading before play (round
  1's question 2, Options 2 and 3). First-time hints wait, unshown, until the prologue raid ends, and the controls
  card keeps to moving, diagonals, the context key F and the spells. The potion keys, the mouse, the log and F3 went;
  Ctrl+K lists every key in play. [19 Dec 2026, AI playtest rounds 1-2]
- 19 Dec, on AI playtest round 1 ("I approve all your recommendations except for #7"): diagonals (round 1's question
  3, Option 2). The card names the letter keys bound to a diagonal, as the player bound them: Y north-west and N
  south-east by default. U and B were not added: they open the Character tab and the Bestiary (`fixedKeys.ts`), and
  only the number pad steps north-east and south-west (checked in the built game). The card's "every other key is one
  press of K away" was wrong too, since K moves north in play; it now names Ctrl+K. [19 Dec 2026, AI playtest round 1]
- 19 Dec, on AI playtest round 1 ("I approve all your recommendations except for #7"): auto-explore (round 1's
  question 5, Option 2). Shift+O, rebindable and in the command palette, walks to the nearest unexplored ground, leg
  after leg, and stops when a monster comes into view, when there is nothing reachable left, or when anything stops a
  click-to-walk (a key, damage, a trap ahead). It won't set out with a monster in sight (`src/ui/autoExplore.ts`).
  [19 Dec 2026, AI playtest round 1]
- Open, from AI playtest round 1 ([`playtests/2026-12-18-round-1.md`](playtests/2026-12-18-round-1.md)):
  6. Kills and Seiðr: the approved early-Seiðr line (Option 3) assumed melee and kills restore Seiðr. They don't,
     unless the hero wears Spell-Thief gear or has Essence Siphon (`deathResolver.ts`), so the line built instead points
     to Sigrun's draught. Options: (1) keep as built, (2) every kill restores a little Seiðr (say 1, or 10% of the
     pool), which gives a caster a way back mid-fight. Rec: Option 1 until the rules settle; Option 2 changes balance
     everywhere, not just the raid. [19 Dec 2026]
  3b. U and B as diagonals (follows question 3; not the raid's held-back #7): the approved card change assumed Y U B N all step diagonally, but U opens the Character tab
     and B the Bestiary, so a player without a number pad has no letter key for north-east or south-west (only two
     arrows held together). Options: (1) keep, (2) make U and B diagonals (classic roguelike keys) and move the
     Character tab and Bestiary to other keys. Rec: Option 1: E already opens the Character tab and the two-arrow
     chord covers both, so Option 2 trades two familiar keys for little. [19 Dec 2026]
- 19 Dec, on AI playtest rounds 1-4 ("I approve all your recommendations except for #7"): the raid objective says
  that any villager still held when the rite ends is dragged below (round 2's question 1, Option 3). The
  objective says "dragged below", not "lost", because they come back as floor 22's captives. The loss line already
  existed ("They drag Eir, the temple's acolyte, down into the dark."). [19 Dec 2026, AI playtest rounds 2-4]
- 19 Dec, on AI playtest round 4 ("I approve all your recommendations except for #7"): the full map (M) marks where
  the current objective's creatures stand (`pointTo`), so the raid's held villagers show as diamonds until each is
  freed, explored or not, with a legend entry in the objective's own words (round 4's finding 4;
  `src/rendering/map-overlay.ts`). [19 Dec 2026, AI playtest round 4]
- 19 Dec, on AI playtest round 1 ("I approve all your recommendations except for #7"): blocking village props stand on
  a dark footing, and the plaza fountain on a dark plinth over its whole 2x2, so they read as solid (round 1's question
  4, Option 2; `src/content/cotw/terrain/zones/town.ts`). [19 Dec 2026, AI playtest rounds 1-2]
- 19 Dec, on AI playtest round 4's held-back #7 ("Keep as is"): kept as built, no change. Bumping Bjorn or Ranvild
  during the prologue raid shows their line and never swaps places. The tester who quit stuck behind Bjorn in round 4
  got no message; since #269 a bump gives one, and none of the 8 testers in rounds 5-6 got stuck. [19 Dec 2026, AI
  playtest round 4]

- 21 Dec, on AI playtest rounds 9-10 (the early dungeon's pace): "Let's make early hits count, and ensure we work in more
  engaging content later in the game (note this in follow-ups or somewhere)--the first four floors should primarily be to
  make new players familiarized with the game mechanics." So floors 1-4 teach, gently, with hits that register (chunk S);
  the engagement comes after them (Later content, below). No floor-1 goal is planned. [21 Dec 2026]
- 21 Dec, on the shops' unidentified gear, which rounds 5-10 had marked by design: "Shop items should be identified when
  sold." Every shop's own stock is identified on the shelf (chunk R). [21 Dec 2026]
- 21 Dec, on the other problems of rounds 1-10 (casting, dropped keys, chests, unexplained terms, wrong or faint
  information): "The other problems I agree with." They are chunks T to W. [21 Dec 2026]
- 21 Dec, on moving with a foe in sight: "Click on the player icon and drag, and one click, one step. Each space moved is
  treated the same as one tap of an arrow/movement key." and "Sleeping enemies don't count". The concern was a click that
  would "lock players into multiple turns when perhaps they would want to move differently once engaged in a fight", which
  is how it is built since #272. Not built yet: chunk P's first two items. The full walk stays while no awake foe is in sight.
  [21 Dec 2026]

## Chunk T: casting and dropped keys (`src/engine/magic/`, `src/rendering/targeting-overlay.ts`, `input-handler.ts`, `src/engine/actions/stairs.ts`, `src/ui/hints/firstTimeHints.ts`)
- A ray aimed at a creature it won't reach (a wall first, or past its range) still flies and spends its cost
  (`src/engine/magic/castReach.ts:177-182`); refuse it free with the aim kept open, as `SpellPipeline.aimRefusal`
  refuses a blink. The `mixed casts` workload in `scripts/headless-sim.ts` (a rail) aims every spell at the nearest
  foe, wall or not, so it must step that foe beside the hero as it already does for one out of range. The aim card's
  warning shipped first. [19 Dec 2026, AI playtest rounds 1-4]
- The spell reticle starts on the nearest visible foe (`src/rendering/targeting-overlay.ts:94`) and `visibleFoes`
  (`:535`) checks sight, not the line of fire, so Enter sends the arrow into a fountain or corner in front of it.
  Start on the nearest foe the bolt reaches. [20 Dec 2026, AI playtest rounds 7-8, 4 testers]
- Gameplay keys pressed while a tactical effect plays are dropped without a sign (`src/rendering/input-handler.ts:422`,
  the hold of ARCHITECTURE §4), so a stray Enter afterwards reaches the stairs ("There are no stairs here to climb.",
  `src/engine/actions/stairs.ts:108`). Show the hold, or keep the last key for when it ends. [20 Dec 2026, AI playtest
  rounds 7-8, 7 testers]
- The first-time hint panel (`src/ui/hints/firstTimeHints.ts:104`) takes no keys: Enter, pressed to close it, reaches
  the game instead. [20 Dec 2026, AI playtest round 7]

## Chunk U: chests, the F key and the objective line (`src/ui/console/`, `src/ui/inventory/`, `src/engine/actions/inventory-actions.ts`, `src/content/cotw/slots.ts`, `src/main.ts`)
- With a hurt hero and nothing in reach, F starts a multi-turn rest (`src/ui/console/consoleModel.ts:112`,
  `src/main.ts:702`): during the raid one press spent 11 turns of the rite clock and lost a captive; another, meant
  for coins, said "Rest interrupted!". Rest from F one turn at a time, or not while a countdown runs. [20 Dec 2026, AI
  playtest round 8, 2 testers]
- A chest underfoot makes F "Pick up", not "Open" (`src/ui/console/consoleModel.ts:83`; "Open" is only in the
  inventory menu, `src/ui/inventory/inventoryMenus.ts:80`), and on an emptied chest F tries to lift it and fails on
  capacity. [20 Dec 2026, AI playtest round 8, 3 testers] A chest's panel also says it goes on the Waist, Pack, Purse
  and Rune-Pouch, the slots that hold containers (`src/content/cotw/slots.ts:12`, listed by
  `src/ui/inventory/itemInspector.ts:215`). [20 Dec 2026, AI playtest rounds 9-10, 8 testers]
- G on a chest too heavy to lift takes only its first item, a turn a press, and doesn't say more remain
  (`src/engine/actions/inventory-actions.ts:112`). [19 Dec 2026, AI playtest round 6]
- T (Take) on a purse inside a chest opens the purse instead of taking it: `takeFromColumn3` opens any container before
  the chest-source branch (`src/ui/inventory/inventoryController.ts:309`). [20 Dec 2026, AI playtest round 10]
- An enchanted armour's comparison reads "No difference": `getEquipmentComparison` diffs attack, defense, speed,
  strength and weight only, not enchantment or modifiers (`src/ui/inventory/itemInspector.ts:271`). [20 Dec 2026, AI
  playtest round 9]
- With the objective's figure on another floor, its bearing falls back to the stairs down (`getObjectiveLine`,
  `src/ui/console/consoleModel.ts:263`): a hero below town who hasn't met Hallvard is pointed deeper. Point to the
  stairs toward the figure's floor instead. [19 Dec 2026, AI playtest round 6]
- An objective's bearing reads "6 NW" (`src/ui/console/consoleModel.ts:268`, printed by `consoleExtras.ts:219`) with
  no unit, and testers read the changing number as the target drifting: say "6 steps NW". [20 Dec 2026, AI playtest
  rounds 7-8]

## Chunk V: the pack's words (`src/content/cotw/`: `hints.ts`, `index.ts`, `objectives.ts`, `prologue.ts`, `itemFamilies.ts`)
- The opening tips come before they mean anything: the grimoire tip (`src/content/cotw/hints.ts:44`) explains slots,
  axes and lending before the hero has a second spell, and the kill-rite and renown tips read as walls of text; all
  four round 6 testers skipped them. [19 Dec 2026, AI playtest round 6]
- "Megin", the pack's name for experience (`xpName`, `src/content/cotw/index.ts:102`), is logged on every kill and
  glossed nowhere. [19 Dec 2026, AI playtest round 6]
- The "gear up in the shops" objective (`src/content/cotw/objectives.ts:27`) has no `pointTo`, so it gives no bearing
  to a shop. [19 Dec 2026, AI playtest round 6]
- The low-Seiðr tip (`src/content/cotw/prologue.ts:519`) offers Sigrun's draught once she is saved, even after the hero
  has drunk it. [20 Dec 2026, AI playtest round 7]
- A town door during the prologue says only "The door is barred from within." (`src/content/cotw/prologue.ts:444`,
  `:532`), not that the doors open once the rite ends. [20 Dec 2026, AI playtest round 8]
- No tester reached the coven before it fled: the raid objective says to strike it before the rite ends
  (`src/content/cotw/prologue.ts:241`), but nothing says where it stands, and the raid ends early only with every
  villager saved and the coven slain (`:491`). [20 Dec 2026, AI playtest round 7]
- The one Blessed description is a weapon's, "consecrated steel, +15% melee damage" (`src/content/cotw/itemFamilies.ts:44`),
  and shows on blessed boots too. [20 Dec 2026, AI playtest round 10]

## Chunk W: what the screens show (`src/ui/controlsPrimer.ts`, `firstStatRow.ts`, `characterMenu/`, `help/`, `styles/layout.css`, `src/rendering/` Look cursor)
- The controls card (`src/ui/controlsPrimer.ts`) leaves out auto-explore (Shift+O); six testers ground through floor 1
  by hand and none opened Help to find it. [20 Dec 2026, AI playtest rounds 7-8]
- Character creation asks for "First spell stat" (Power, Thrift, Range, Area) and explains it only in a tooltip
  (`src/ui/firstStatRow.ts:21`); the stat points go unexplained until the level-up sheet. [20 Dec 2026, AI playtest
  rounds 7-8, 5 testers]
- The Character tab shows the carry limit rounded (`formatKg(loadLimit / 2)`, `src/ui/characterMenu/characterTab.ts:438`)
  while Burdened is the exact ratio (`src/engine/inventory/encumbrance.ts:28`), so a hero can be Burdened "under" the
  shown limit. [20 Dec 2026, AI playtest round 10]
- Every message-log line but the two newest is `--ui-text-faint` (`src/ui/styles/layout.css:628`, cotw `#64748b`), so
  testers missed the lines that say why a click or auto-explore stopped. [20 Dec 2026, AI playtest rounds 9-10, 3
  testers]
- Money shows as CP while the purse counts coins, and nothing the player sees relates the two
  (`src/ui/help/contextHelp.ts:240`); two of four veterans misread their gold. [20 Dec 2026, AI playtest round 7]
- The Look cursor (X / L) and the ground-status line call a shop's door "Closed Door"; mouse hover names the shop
  (`fixtureLabel`, `src/rendering/tacticalTargetOverlay.ts`). Name it there too. [19 Dec 2026, review of the hover fix]

## Chunk P: getting around (`src/ui/navigation.ts`, `src/rendering/mapPointer.ts`, `autoExplore.ts`, `src/rendering/map-overlay.ts`, `src/main.ts`)
- One click, one step while an awake foe is in sight: `navigatePlayerTo` (`src/ui/navigation.ts`) takes the path's first
  step and ends. A walk under way stops when an awake foe comes into view or a sleeper in view wakes. Sleepers
  (`aiState === 'sleeping'`) don't count, though `AutoRestManager.visibleHostiles` lists them; auto-explore and rest use
  that list too, so filter for the walk alone. [21 Dec 2026, owner]
- Drag the hero: press on the hero and drag, and each space the pointer crosses is one step, the same as one tap of a
  movement key (it strikes a foe in the way, bumps a wall free, and is held while an effect plays). None exists:
  `src/rendering/mapPointer.ts` has only click, move and double-click. The camera recentres after each step, so count the
  pointer's own travel in cells: a pointer held still must never step. The release must not also fire a click, and
  double-click on the hero still picks up. It works with or without a foe in sight. [21 Dec 2026, owner]
- Travel from the full map or to known stairs (below) refuses to start with an awake foe in sight. [21 Dec 2026]
- A click-to-walk that stops before the hero moves names its reason (a hostile beside the hero, a villager in the
  way) but not that the click went nowhere: say "No path" then. [18 Dec 2026, AI playtest round 1]
- A click on a tile the hero can't stand on (a wall, a stall, a figure) says only "No clear path to that location"
  (`src/ui/navigation.ts:50`): the pathfinder refuses a target it can't walk on (`src/engine/pathfinding/astar.ts:136`).
  Say why, or walk to the nearest open tile beside it. [19 Dec 2026, AI playtest round 5]
- Click-to-walk rebuilds its known foes from those in sight each step (`src/ui/navigation.ts:60`, `:90`), so a foe that
  steps out of view and back stops the walk again as one that "comes into view" (`:194`). [20 Dec 2026, AI playtest
  round 10, 2 testers]
- The full map (`src/rendering/map-overlay.ts:216`) can't send the hero anywhere: clicking the stairs or a shop does
  nothing, and no command walks to the stairs down, so testers walked 30 squares back by hand, stopped at each foe.
  [20 Dec 2026, AI playtest rounds 7-8, 3 testers]
- Auto-explore (`src/ui/autoExplore.ts`) walks past coins and items it uncovers; testers expected it to stop for or
  gather them. [20 Dec 2026, AI playtest round 7]
- Auto-explore's frontier search is unbounded, but the walk to it uses `findAStarPath` with its default cap of 1500
  steps (`src/ui/navigation.ts:47`, `src/engine/pathfinding/astar.ts:59`): on a large, winding floor a far frontier
  gives "No clear path" and stops it, and Shift+O picks the same target again. Not reproduced. [20 Dec 2026, owed
  second look on #283]
- The HUD's Rest, Search, Wait and Stairs buttons and the health orb (`src/main.ts:1210-1239`) check only
  `playerCanAct()` and never stop a running auto-explore, so it can keep walking beside a rest or after the stairs;
  starting auto-explore doesn't stop a running rest either (`:1197`). Read from the code, not reproduced. [20 Dec 2026,
  owed second look on #283]

## Later content
- More engaging content below the four teaching floors, from floor 5 down: the owner's ask of 21 Dec (Owner decisions).
  What testers praised most points the way: the raid's countdown and rescues, the Altar of Tyr's choice with a lasting
  cost, the Brim-Howler's slow, the shard-carrier hunt. Not designed yet: bring the owner a short list of ideas before
  building any. [21 Dec 2026, owner]
- The natives of floors 5-9 attack for less than floor 1's rat (13) since the early hits were raised: skeleton 7, wolf 8,
  nisse 6, Glacier-Borer 9, winter hag 4 (`src/content/cotw/monsters/`). From a defense of 11 up both deal 2, but a
  lightly armored hero is hit harder by a rat. Raise them with that floor's content. The orc also wanders floors 10-19
  (`floorEncounters`, `quest.ts`), where its attack on Medium went from 12 to 19 (17 to 26 on floors 18-19), above the
  draugr's 15 (20): a hero of defense 14 on floor 10 takes 5 a blow, not 1. [21 Dec 2026, chunk S]

## Unsorted
- A hero who comes back to floors 1-4 after a long stay in town is hit harder than the 2-4 meant there: a floor left for
  250 turns raises its monsters' attack by up to 1.25 (`simulateCatchUp`, `src/engine/world/floorManager.ts`), so at a
  defense of 10 a rat or goblin deals 6 and an orc 8. Before chunk S they stayed at the minimum. A pack setting for that
  rise, or none on the first floors, would keep them gentle; a balance choice for the owner. [21 Dec 2026, chunk S]
- The dearest armor is no help on floors 1-4: from a defense of 12 every ordinary blow there deals the minimum 2, and the
  Hauberk, Helm and Buckler (23) burden a Strength 14 hero, who acts 25% slower and is hit more often (112 and 142 damage
  over the four floors in two seeded games, against 94 and 109 unarmored on the same seeds). The Brigandine and Buckler
  (15) did help: 128 and 96 against 138 and 136. A balance choice for the owner. [21 Dec 2026, chunk S]
- Easy plays the same as Medium for monster attack and HP on floors 1-9: `scaleMonsterStats`
  (`src/engine/dungeon/spawner.ts`) never goes below a monster's base stats, so Easy's 0.75 does nothing there. It
  matters more now that early hits deal 2-4, and newcomers pick Easy. A balance choice for the owner. [21 Dec 2026, chunk S]
- The playtest dungeon start (`--start dungeon`, `scripts/playtest/page.mjs` `startInDungeon`) leaves the story at
  "find Hallvard", who stands in town, so every round 6 tester hunted floor 1 for him: start past that objective.
  [19 Dec 2026, AI playtest round 6]
- The renderer's `cards.setGroup('sign', …)` (`src/rendering/canvas-renderer.ts`) has no test: the shop-sign test
  calls `signCards()` directly. [19 Dec 2026, reviewer on PR #284]
- Held first-time hints show after the prologue raid through `firstTimeHints.showHeld`, called from `main.ts`'s
  per-turn hints step; only the class is tested. An e2e that triggers an event hint during the raid (an altar, a
  kill rite) and sees it once the raid ends would cover the wiring. [19 Dec 2026, review of the raid hint hold]
- `bearingTo` (`src/ui/console/consoleModel.ts`) nests two ternaries (SonarCloud on PR #273); rewriting it with `if`s
  must prune `eslint-suppressions.json`, a rail, so it waits for a second look that runs. [19 Dec 2026]
- In the night raid three Haiku testers lost track of their own hero and couldn't tell villagers from thralls; one
  chased figures for 25 turns. Not traced to the code. [20 Dec 2026, AI playtest round 8]
- Hrefna can stand on the plaza tile where the warlock's coins drop, stranding them: her tile can't be entered and
  F talks to her. Her placement was not checked. [20 Dec 2026, AI playtest round 8]
- Unconfirmed, one tester each: the blessed boots' +2 attack (`src/content/cotw/itemFamilies.ts:41`) missing from the
  shop comparison; Heal showing "Piercing" from its grimoire slot (`src/content/cotw/grimoires.ts:82`); an empty purse
  with an orange "Artifact" corner (`src/ui/inventory/itemTone.ts:47` gives coins no frame tone); shop signs (#284) drawn over
  the hero (`src/rendering/canvas-renderer.ts:1255`). [20 Dec 2026, AI playtest rounds 7-8]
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
