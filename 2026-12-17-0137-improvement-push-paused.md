# Handoff: improvement push, paused by the owner
2026-12-17 01:37 UTC · branch (detached) · HEAD 478dbc19 · tree clean · folder C:/Antigravity/YODC/.claude/worktrees/agent-a2b0dd0a6be0744c3

## Goal
Owner, 16 Dec: "make YODC genuinely better for the people who play it" (the improvement push). Then: "Complete current tasks and then pause before starting more", and "Fix and notes" for the last two. All of that is merged and live. Start nothing new until the owner picks from Decide first.

## Decide first
- Should landing on a trap by Trickster's Step, a blink, a teleport or a swap set it off? Steps, knockback and ice slides already do. Recommend: no, leave it, because blinking past a trap is a fair use of the spell.
- A purchase can leave the hero too loaded to move. Leave it, show a warning beside the item, or refuse the sale? Recommend: leave it, because the shop now shows "Pack · Load".
- End the push here, or build the four optional items left: splitting the spell code (S3), the shared test sprite sheet (S4), two lint rules (S5), faster saves (S10)? Recommend: end it, because none changes what players see.

## Done
- PRs 191 to 230, all merged; main is 478dbc19. The last game change is ec0d7cf9 (a hero the ground kills does not arrive), live.
- The last docs change is 478dbc19 (leftovers in `docs/follow-ups.md`).
- Uncommitted: none

## Next
1. Record the owner's answers in `docs/follow-ups.md`, Owner decisions: replace the two "Open, 16 Dec" bullets. "Leave it" needs no code.
2. If the owner says yes on traps: start at `flingIfDue` in `src/engine/actions/movement.ts:87` and the landings in `src/engine/magic/spellPipeline.ts` (about 1140, 1159, 1218); a shove's trap check is `src/engine/combat/impulse.ts:220`.
3. If the owner wants optional items: their specs are under Stretch in section 3 of `C:\Antigravity\plans\2026-12-12-improvement-push\YODC-plan.md`. S3 to S5 touch rails (the rail audit).

## Model
Opus 5.5 at medium thinking: a trap change or the spell split is specified engine work; "leave it" answers need far less.

## Decisions
- No soaks, mass playtests or many-seed balance runs until the rules are locked (owner, 15 Dec; `CLAUDE.md`, Verification).
- Caster tuning, potions and shop stock stay parked, as do P-24, P-27 and P-37 (owner, 16 Dec).
- Trap landings: set them off (blink, teleport, swap, Trickster's Step) — owner, 16 Dec: "a:2, b:1, c:2"
- A purchase that pins the hero: leave it — owner, same message (b:1)
- Build the four optional items, S3, S4, S5, S10 — owner, same message (c:2)
- The dead-hero check stops every mover, not only the hero, because traps, holy ground and flings already did.

## Dead ends
- Asking whether "being flung" onto a trap should set it off: wrong premise, shoves and slides already do.

## Read first
- `docs/follow-ups.md:15`: the owner's decisions and the two open questions
- `C:\Antigravity\plans\2026-12-12-improvement-push\YODC-ledger.md`: the push's log; its RESUME HERE line is current

## Verification
- Deploy: green on ec0d7cf9 in Chromium, Firefox and WebKit; 478dbc19 is docs only, so its deploy was skipped
- Unit tests: 5547 passed on ec0d7cf9's tree; Playwright Chromium 65 passed
Resumed: 2026-12-17 01:39 UTC
