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

Open now: chunks AA, AB and AC. Their files don't overlap, so all three can run side by side.

## Chunk AA: the map and automatic walking
Files: `src/rendering/map-overlay.ts`, `src/rendering/floorMap.ts`, `src/ui/navigation.ts`, `src/ui/autoExplore.ts`. All from
AI playtest rounds 14-15 ([`playtests/2026-12-23-rounds-14-15.md`](playtests/2026-12-23-rounds-14-15.md)).
- A click on a captive or shop marked in unexplored ground does nothing and says nothing, under a footer that reads
  "Click: walk there" (`map-overlay.ts:264`); `navigation.ts:199` already has a line for ground the hero hasn't seen.
  [23 Dec 2026, 8 of 20 testers]
- On raid night auto-explore walks to a barred door, stops, and picks the same door again next time: `walkable`
  (`autoExplore.ts:27`) doesn't know that the prologue bars it (`src/content/cotw/prologue.ts:559`). [23 Dec 2026, 6 of 20]
- No key walks to the stairs up, though the goal line can point there: `travelToStairsDown` (`navigation.ts:149`) is the only
  stairs walk. Shift+F could take the stairs up when the goal lies above. [23 Dec 2026, 2 of 10]
- Stairs up and down share one gold mark on the minimap and the map, with one legend entry, "Stairs" (`floorMap.ts:53`,
  `map-overlay.ts:213`). [23 Dec 2026, 1 of 10]

## Chunk AB: the sidebar, the stairs and the F key
Files: `src/ui/sidebar/`, `src/ui/console/`, `src/engine/stairKeys.ts`, `src/rendering/input-handler.ts`,
`src/ui/hints/firstTimeHints.ts`, `src/content/cotw/giantBlood.ts`, `src/main.ts`. All from AI playtest rounds 14-15.
- Giant's Blood shows no effect in town, where its bonus is 0: `bonusText` is undefined and the row has no title
  (`giantBlood.ts:61`, `combatSidebar.ts:205`). Say that it wakes below ground. [23 Dec 2026, 11 of 20 testers]
- Nearby and On the ground take a direction from the signs alone, so a thing nearly due south reads "5 SW"
  (`sidebarModel.ts:32`). `bearingTo` (`consoleModel.ts:266`) does it by angle: use it. [23 Dec 2026, 6 of 20]
- On the stairs Enter only closes a first-time tip, and each queued tip takes one more, while the log promises that Enter
  uses the stairs (`closesHint`, `input-handler.ts:266`; `firstTimeHints.ts:110`). [23 Dec 2026, 3 of 10]
- `F` turns from Attack to Ascend, Descend or Rest when the foe steps back, and the next press leaves the floor:
  `contextKeyGuard.ts:36` holds a press only after a kill. Hold it after any attack by `F`. [23 Dec 2026, 1 of 10]
- "Press '>' to ascend" on the stairs up looks like a mistake to a roguelike player (`stairKeys.ts:28`,
  `sidebarModel.ts:260`): say that `>` uses the stairs either way. [23 Dec 2026, 1 of 20]
- The door prompt shows under "On the ground" (`combatSidebar.ts:73`, `:229`), and beside a shop's door `F` only opens
  and closes it (`consoleModel.ts:121`). Read by the triage, not by hand. [23 Dec 2026, 1 of 20 each]
- The level-up message still says "1 point to spend" after the point is spent (`main.ts:359`). [23 Dec 2026, 1 of 10]

## Chunk AC: item and log wording
Files: `src/ui/inventory/`, `src/ui/help/contextHelp.ts`, `src/content/cotw/itemFamilies.ts`,
`src/content/cotw/prologue.ts`, `src/engine/actions/autoRest.ts`, `src/engine/actions/movement.ts`,
`src/engine/inspect/inspector.ts`, `src/engine/magic/spellPipeline.ts`. All from AI playtest rounds 14-15.
- After the raid the game says to take the time you need, but refuses a rest while the prologue runs
  (`prologue.ts:261`, `:364`; `autoRest.ts:88`). Allow it once the raid is over, or change the line. [23 Dec 2026, 7 of 20 testers]
- Help lists the map and auto-explore in one row, "M / Shift+O", which testers read as Shift+M: split it
  (`contextHelp.ts:359`). [23 Dec 2026, 4 of 30]
- A scroll in the pack is "use" on Enter in the footer and "Read (U)" on its button, and the number keys try to equip it
  (`inventoryController.ts:803`, `inventoryTab.ts:156`, `itemInspector.ts:578`). [23 Dec 2026, 2 of 20]
- Wading logs "(+50 move energy cost)" at every step: say that water slows the step, once a stretch (`movement.ts:233`).
  [23 Dec 2026, 2 of 10]
- Blessed gear reads "+15% melee damage and +1, +2 attack": the +1 is flat melee damage (`itemFamilies.ts:44`, and the
  two tiers above it). [23 Dec 2026, 2 of 10]
- "Sven is cleansed of slow." doesn't name the spell or slot that did it (`cleanse`, `spellPipeline.ts:630`).
  [23 Dec 2026, 2 of 10]
- The Gear filter leaves out belts, cloaks, gauntlets and bracers (`itemGroups.ts:79`). [23 Dec 2026, 2 of 30]
- A belt on the ground offers "Open Chest" (`itemInspector.ts:669`). [23 Dec 2026, 1 of 20]
- Look calls any speed stat under 100 "Slow" (`inspector.ts:103`), while the Character tab goes by the cost of an action
  and says normal (`src/ui/characterMenu/characterTab.ts:406`). [23 Dec 2026, 1 of 10]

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
  make new players familiarized with the game mechanics." So floors 1-4 teach, gently, with hits that register (#293);
  the engagement comes after them (Later content, below). No floor-1 goal is planned. [21 Dec 2026]
- 21 Dec, on the shops' unidentified gear, which rounds 5-10 had marked by design: "Shop items should be identified when
  sold." Every shop's own stock is identified on the shelf (#292). [21 Dec 2026]
- 21 Dec, on the other problems of rounds 1-10 (casting, dropped keys, chests, unexplained terms, wrong or faint
  information): "The other problems I agree with." Done in #294 to #298. [21 Dec 2026]
- 21 Dec, on moving with a foe in sight: "Click on the player icon and drag, and one click, one step. Each space moved is
  treated the same as one tap of an arrow/movement key." and "Sleeping enemies don't count". The concern was a click that
  would "lock players into multiple turns when perhaps they would want to move differently once engaged in a fight", which
  is how it is built since #272. Built in #298. The full walk stays while no awake
  foe is in sight. [21 Dec 2026]
- 22 Dec, on the balance questions of chunk S and round 11: "I approve all your balance recommendations except for #1-- leave
  that as is for now." #1: Easy stays equal to Medium for monster attack and HP on floors 1-9. Built: monsters on floors 1-4
  don't grow while the hero is away (`catchUpGrowthFromFloor`), the orc's attack on floors 10-19 is back to 12 on Medium
  (`attackFrom`), and the level-up screen shows each quick-slot spell's damage before and after a point of Intelligence. Kept
  as built: the dearest shop armor, `F` resting until recovered, and Magic Arrow's numbers. [22 Dec 2026]

- 23 Dec, on the two questions of AI playtest rounds 12-13 ("I approve your recommendations"):
  1. The stairs down on floors 1-4 lie a middling walk away instead of on the farthest tile, where 17 of 20 testers found
     them only after most of a floor. Built: `stairsDistance: 0.6` (`src/content/cotw/floorLayouts.ts`). In a bare
     auto-explore sweep of 32 floors, the stairs came into view with 54% of the floor explored, not 83% (medians).
  2. Floor 1 gets one small, safe event that teaches a mechanic, such as a villager to free: an exception to 21 Dec's "no
     floor-1 goal". Built, the owner's pick of three story ideas: the trail of the taken (`src/content/cotw/trailOfTheTaken.ts`),
     drag marks to a hidden door and Young Leif's mother behind it. [23 Dec 2026]

- 23 Dec 2026, owner ("1", the recommended option on each of the four questions from AI playtest rounds 14-15,
  [`playtests/2026-12-23-rounds-14-15.md`](playtests/2026-12-23-rounds-14-15.md)). Built:
  1. The first knock on floor 1 becomes the goal line, with a direction, until Leif's mother is found or the hero reaches
     floor 4, whose learning stone is the goal there (`objectives.ts`).
  2. The Warded Thrall, from floor 2: Magic Arrow does nothing to it, a weapon does, and it hits no harder than a kobold
     (`monsters/legacy.ts`, `wardedThrall.ts`).
  3. Dungeon floors and wall edges are lighter for everyone: explored floor went from 1.13 to 1.36 to 1 against
     unexplored black on floors 1-9 (`terrain/index.ts`).
  4. The first Enchanted tier takes 1 Seiðr off a spell, not 2 (`itemFamilies.ts`). [23 Dec 2026]

## Later content
- More engaging content below the four teaching floors, from floor 5 down: the owner's ask of 21 Dec (Owner decisions).
  What testers praised most points the way: the raid's countdown and rescues, the Altar of Tyr's choice with a lasting
  cost, the Brim-Howler's slow, the shard-carrier hunt. Not designed yet: bring the owner a short list of ideas before
  building any. [21 Dec 2026, owner]
- The natives of floors 5-9 attack for less than floor 1's rat (13) since the early hits were raised: skeleton 7, wolf 8,
  nisse 6, Glacier-Borer 9, winter hag 4 (`src/content/cotw/monsters/`). From a defense of 11 up both deal 2, but a
  lightly armored hero is hit harder by a rat. Raise them with that floor's content. [21 Dec 2026, chunk S]

## Unsorted
- CI does not repeat the local commit-message check that makes a commit name its `§8.1 exception` for touching `engine.ts`,
  `actionPipeline.ts` or `migrator.ts` (`.githooks/commit-msg`): `git commit --no-verify`, or a session without the hooks,
  can land such a change unstated. A step in `ci.yml` could check the pull request's commits. [31 Dec 2026, reviewer, PR 321]
- The reviewer's guard still lets `sort -o`, `uniq <in> <out>` and `rg --pre` through, which write a file or run a program
  (`.claude/hooks/read-only-guard.mjs`, `ALLOWED`); refuse those options. [31 Dec 2026, porting Terminal Dusk's reviewer guard]
- The shell reader the guards share takes a quote in a bash comment, or in `$'\''`, for the start of a string, which can hide
  the next command from the reviewer's guard (`.claude/hooks/shell-reader.mjs`, `maskQuoted`; Terminal Dusk and the course
  keep the same copy, so change all three together). [31 Dec 2026, reviewer, read and not run]
- In PowerShell the reviewer's guard misses a git option written as `{-Ovi}` or with a dash as `` `u{2d} `` (`MAY_BE_OPTION` in
  `.claude/hooks/read-only-guard.mjs` has no `{` there). The reviewer has no PowerShell tool today. [31 Dec 2026, reviewer,
  read and not run]
- The shop at UI scale 1.5 on 1366x768 fits, with no room to spare: no line of a description shows before scrolling, Astrid's
  Sell list shows one or two rows, and one more line of greeting or a two-line message would probably push the Buy button out
  (`.shop-trade`, `src/ui/styles/shop.css`). [22 Dec 2026, visual check of chunk X]
- At 1024 px wide the Character tab squeezes its middle column, the attributes, into a narrow strip of text, with or
  without points planned (`src/ui/characterMenu/characterTab.ts`). [22 Dec 2026, visual check of the balance change]
- `sessionGuard.test.ts` ("writes the checkpoint when there is a new one…") failed once in a partial unit run on 21 Dec:
  "expected 11 to be 10", most likely from its last line, the replay ending a turn later than it should (the line was not
  noted). Not reproduced in 6 runs of the file alone nor in the full runs since; its hero is rolled without a seed. Find the
  cause: a replay that drifts would spoil a bug report. [21 Dec 2026, chunk P]
- Kept key (`opensSomething`, `src/rendering/input-handler.ts`): with `C` unbound from Smart Close Door in Settings,
  `C` still asks which door, but `C` then a direction pressed while effects play steps the hero instead: also test
  `isFixedKey('closeDoor', e)`. And no test holds the companion wheel's key through the direction pressed for it
  (`radial_menu` in `OPENING_ACTIONS`). [21 Dec 2026, reviewer on chunk T]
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
- Unconfirmed, one tester each: Heal showing "Piercing" from its grimoire slot (`src/content/cotw/grimoires.ts:82`);
  an empty purse with an orange "Artifact" corner (`src/ui/inventory/itemTone.ts:47` gives coins no frame tone).
  [20 Dec 2026, AI playtest rounds 7-8]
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
- An item's own Attack, Defense, Speed and Strength lines leave out what its modifiers add (the blessed boots' +2
  attack), though the comparison under them counts it: read `effectiveStats` in the detail panel
  (`src/ui/inventory/itemInspector.ts:262`) and the hover card (`src/ui/inventory/inventoryTab.ts:680`). [21 Dec 2026,
  second look on chunk U]
- Enter on a container in the companion's pack opens it as if it lay on the ground, and the next redraw closes it
  (`handleKeyDown`, `src/ui/inventory/inventoryController.ts:675`); Enter takes any other item there. Take it, as T
  does. Read from the code, not played. [21 Dec 2026, second look on chunk U]
- Gaps left in what agy reads (`scripts/lib/tracked-copy.mjs`), shared by every repo with a copy of these rules, so fix them
  together (rails: rail audit): (1) the copy comes from the local `HEAD`, so the weekly audit reads old code when the
  checkout is behind `main`, and `--range` may review another commit than the one agy can open; (2) where agy is not
  installed, the Gemini API fallback (`scripts/lib/gemini-api.mjs`, `CONTEXT`) takes the instruction files from the
  checkout, not the copy; (3) on a rail change, a later delta that touches no rail may use that fallback instead of waiting
  for agy (`NO_API` in `scripts/second-look.mjs` is passed only when the delta touches a rail); (4) a file error before
  `askInCopy`, or git failing before it knows the main checkout, can still carry a folder path into the audit's comment.
  [1 Jan 2027, porting Bena-Tracker's file protection]

- The Character tab's and the shop's Money lines show CP with no coin rate beside them (`coinRates`, `src/ui/units.ts`,
  is on the inventory, the banker and the shop and inventory help). [21 Dec 2026, review of chunk W]
- A scroll of a heal-only spell is still used up at full health: `healRefusal` covers only a cast the hero pays for
  (`src/engine/actions/spell-actions.ts:168`). [23 Dec 2026, second look on chunk Y]
- Giant's Blood spends its once-told line even while the Sol-Shard focus holds its bonus at nothing, so the numbers are
  never told once the focus comes off; the condition still shows them (`src/content/cotw/giantBlood.ts:146`).
  [23 Dec 2026, second look on chunk Y]
- The item comparison is silent on a container with no slot limit, or no list of what it takes, against one that has
  either: no difference shows (`roomDeltas`, `takesBeyond`, `src/ui/inventory/itemInspector.ts`). [23 Dec 2026, second
  look on chunk Y]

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
