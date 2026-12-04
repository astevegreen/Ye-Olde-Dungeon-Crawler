# Handoff: lane 1 overnight push, owner questions
2026-12-02 00:06 UTC · branch claude/sonar-scripts · HEAD 4574dbf4 · tree clean · folder C:/Antigravity/YODC/.claude/worktrees/overnight-yodc-soak-0acef6

## Goal
Root's overnight usage push, YODC lane 1 (brief §3 in C:\Antigravity\reviews\2026-11-30-usage-push\briefs.md): soak triage, the Sonar sweep, the allowlist audit, the rot.ts doc, and the audit rotation in src/engine and src/content ("fix clear engine bugs with tests"). Every PR has merged. Only the owner's design answers remain.

## Decide first
- Should kills by traps or surfaces count as the hero's kill (deathResolver.ts:101)? — recommend: keep them, because the kill rewards the player's setup.
- Passive Perception 15 finds secret doors automatically (movement.ts:280). Keep it? — recommend: keep, because it rewards Perception.
- Refused casts (aimed at yourself, no target) cost nothing. Should a fizzle cost the turn? — recommend: keep free, because a refusal is a UI guard, not a failed spell.
- Unidentified items with the same look stack even when their hidden +N or family differ. — recommend: split stacks by hidden identity, because merging erases the +N.
- lootSpawner never rolls +N on gauntlets, bracers, cloaks, amulets or rings. — recommend: allow it on armour slots, not on jewellery.
- Borrowed effects (neighbour lending, summon lends) get the slot's Power and the lent multiplier, though neighbourLending.ts:19 and summonLends.ts:9 say they shouldn't. — recommend: follow the comments (no slot Power), because the stacking is unintended.
- A lent chain on a spell with no damage effect uses basePower||16; burst ground reactions use basePower||10. — recommend: keep the numbers and add a test, because no player has noticed.
- The max_hp_burn floor is checked against effective maxHp but written to base maxHp. — recommend: check against base, because gear could otherwise push base below the floor.
- A delayed Rockfall never hits its own caster. — recommend: keep, because self-hits from a delay feel unfair.
- Soak, 18 seeds: out_of_potions caused 10 of 16 deaths; casters are shallowest (median floor 5.5 against 9 for warriors); both stalls were casters. — recommend: look at potion supply before caster tuning, because it dominates deaths in every build.

## Done
- 0d77864b engine Sonar sweep (#141); shown behaviour-neutral (sim and balance identical before and after)
- 788ee7a5 content Sonar fixes and the rot.ts doc (#142)
- 07493829 items and economy audit fixes (#145)
- 07b7b5b2 combat and actions audit fixes (#146)
- 49a54268 follow-ups doc (#147)
- fbde93d4 scripts Sonar fixes (#148)
- 16ade5ac magic audit fixes (#150), deploy green
- Uncommitted: none

## Next
1. Complete

## Decisions
- Owner, 4 Dec: "Approve all except 5-- let it roll on both armor and jewelry". So 1, 2, 3 and 9 stay as they are; 4 splits unidentified stacks by hidden identity; 5 lets lootSpawner roll +N on gauntlets, bracers, cloaks, amulets and rings; 6 drops slot Power from borrowed effects; 7 pins basePower||16 and ||10 with a test; 8 checks the max_hp_burn floor against base maxHp; 10 looks at potion supply before caster tuning.

## Dead ends
- An audit of src/engine/ai, status, surfaces and pacts (worktree lane1-g, branch claude/audit-engine-ai) stopped on the weekly limit before any edit. It is not started.
- Pushing from the soak worktree: the WebKit soak spec timed out five times. The likely cause is the 18 seeds of output under .prompts/soak. Push from a clean worktree.

## Verification
- CI 11/11 and SonarCloud clean on #148 and #150; deploy.yml green on 16ade5ac.
- Second look on #145, #146 and #150 was skipped (agy quota out); the reviewer passed each.
Resumed: 2026-12-04 02:46 UTC
