# Handoff: AI playtest round-one findings
2026-12-19 01:39 UTC · branch main · HEAD 5cf41f0a · tree clean · folder C:/Antigravity/YODC

## Goal
Owner: "I want to implement a system where agents can playtest the game in a 'sandboxed' environment." The harness is built and merged; what's left is turning round one's findings into follow-ups.

## Decide first
- Should the findings that several testers agreed on be checked against the code and filed in `docs/follow-ups.md`? Players gain nothing until they are fixed, but filing them puts them in the queue. Recommend: yes, file the real ones. Five of the six testers hit click-to-walk and the magic drain, so these are the strongest signals.

## Done
- a2464a51 PR #257, squash merge of the four branch commits (13d87b96, 5fae5da9, f8a61b2d, e18972fe): `scripts/playtest/` (protocol, gameServer, isolation, personas, run) plus `scripts/__tests__/playtest.test.ts`
- Uncommitted: none (this checkout is still on main at 5cf41f0a; `git pull` brings in a2464a51)

## Next
1. If yes: for each finding below, have `scout` locate the code, confirm whether the behaviour is real or a limit of what the tester could see, and add the real ones to `docs/follow-ups.md` (its "How to use" says how). Owner-design items, such as the magic economy or the rite timer, go in the owner-decision section with numbered options. Commit as docs only.
   Findings, with how many of the six testers raised each:
   - Click-to-walk refuses to move while any monster is in view ("Path interrupted"), even when the clicked tile is that monster. 5/6.
   - Seiðr drains after about three Magic Arrows, and the rite timer blocks Rest. 5/6. (design)
   - Dense controls card; tip pop-ups (factions, grimoire axes, kill rites) arrive too early. 5/6.
   - Diagonal moves need a numpad; numpad 9 opened the spellbook. 3/6.
   - Statues and fountains read as walkable. 3/6.
   - Talk did nothing (Haiku x2); villager hint flipped NE/SE, no auto-explore (Opus x2); Opus-veteran: Magic Arrow fires into walls unwarned, F flips Attack→Rest, shop number keys buy unconfirmed.
2. Once agy has quota (Gemini after 19 Dec 22:16): `node scripts/second-look.mjs --owed` clears PR #257's `agy-owed` label.

## Model
Sonnet 5.5 at medium thinking: scouting and filing follow-ups with a clear list.

## Decisions
- The account email always appears in a tester's context on a subscription login. It is accepted and logged, and it doesn't block a run. Chosen because nothing documented removes it and it reveals nothing about the game.
- Auto-merge stays off on this repo; PRs are merged by hand after CI. Chosen because the main branch rules API returned no required checks (protection API 403).

## Read first
- `.prompts/playtest/2026-12-19-00-56-09/round.json`: the six debriefs and truth logs (gitignored, this machine only)

## Verification
- gate-stamp: green on e18972fe; PR #257 CI 13/13 green incl. SonarCloud
- second look: owed (no model quota)

## Waiting on
- agy quota (Gemini after 19 Dec 22:16, Claude after 22 Dec 20:59): the owed second look on PR #257
