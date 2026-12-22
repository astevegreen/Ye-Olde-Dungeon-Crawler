# Handoff: AI playtest fixes, chunk P and the playtest left
2026-12-22 01:27 UTC · branch main · HEAD 8b4195c8 · tree clean · folder C:/Antigravity/YODC

## Goal
The owner's ask: "Orchestrate the AI playtest fixes: chunks R, S, T, U, V, W and P of docs/follow-ups.md, in the order below, one pull request per chunk, through to merged and deployed. Finish with one small playtest." "Work through the waves without asking me to approve each one." Done = P live, the playtest written up, a final report.

## Done
- R #292, S #293, T #294, U #295, V #296, W #297: merged and deployed. Waves 1-3 are reported to the owner.
- P: built, not pushed: branch `fix/chunk-p-getting-around` at cbc7564c, worktree `C:\Antigravity\YODC\.claude\worktrees\agent-a1feba3dd8c6eb8d3`. Gates green, reviewer PASS, second look ship on cbc7564c; I read its game code.
- Uncommitted: none when the note was written; the builder may be mid-edit in that worktree.

## Next
1. P's last fix: `awakeFoesInSight` (`src/ui/navigation.ts`) must count fleeing foes; auto-explore and rest keep today's behaviour. If the builder's commit isn't there, finish it, then gates, reviewer and second look again.
2. In `C:/Antigravity/plans/2026-12-21-playtest-fixes/`: replace the line VERIFIED in `pr-p.md` with the results, run `ship.sh <worktree> <title> pr-p.md` in the background, merge when 13/13 checks and Sonar are clean, then `deploy-watch.sh <pr>`. If main moved: merge it in, stage, use `ship-merged.sh`.
3. From an up-to-date main: `npm run build`, then `node scripts/playtest/run.mjs --models sonnet --personas newcomer,veteran --repeat 2 --turns 300 --triage --compare C:/Antigravity/YODC/.prompts/playtest/2026-12-20-13-15-30`.
4. Check findings against the code and write round 11 in `docs/playtests/` with a README entry. Answer from logged state as well as words: do hits on floors 1-4 do more than 1, and does anyone die or come close? Fewer complaints about wasted arrows, dropped keys, chests, unidentified shop gear? Do testers still quit bored on floor 1? Watch: a second tap of Space or F during an effect now acts when it ends.
5. Same docs PR: tidy `docs/follow-ups.md` ("Running chunks together" and the chunk mentions in Owner decisions are stale).
6. Final report: wave 4, the answers, what to change next, and the balance questions: Easy equals Medium on floors 1-9; the Hauberk set burdens a Strength 14 hero; returns to early floors are harsher; floor 10-19 orcs hit harder; whether F keeps resting until recovered (recommend yes).

## Model
Opus at medium thinking — P's fix and checking playtest findings against the code decide the outcome.

## Decisions
- Fleeing foes count as awake — owner: "Sleeping enemies don't count" (only sleepers are exempt).
- Out of scope — owner: "Later content", questions still Open under Owner decisions, soaks and mass playtests.

## Verification
- P's gates: green on cbc7564c (6006 unit, 67 tooling, 91 Playwright). The fix: not run when the note was written.

## Waiting on
- P's builder, an agent inside this session: the fleeing-foe fix with its checks. It stops if this session is cleared.
Resumed: 2026-12-22 02:39 UTC
