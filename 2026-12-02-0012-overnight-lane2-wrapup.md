# Handoff: overnight lane 2 wrap-up (presentation tidy)
2026-12-02 00:24 UTC · branch main · HEAD 07b7b5b2 · tree clean · folder C:/Antigravity/YODC

## Goal
Overnight usage push, YODC lane 2 (`src/main.ts`, `src/main`, `src/rendering`, `src/ui`), owner 30 Nov: "audits/reviews, cleanup, bug fixes, play testing, code hygiene improvement, code tightening, etc. are all ok with me". No behaviour change. Root ended the push at 19:05 EST 1 Dec. All lane work is merged; only the owner's questions remain.

## Decide first
- Remove the stray `.prompts/captures/before-tree` worktree (an agent can't: it holds a `node_modules` junction)? `rmdir` the junction, then `git worktree remove` — recommend: yes, because it is a leftover capture copy.
- Allow happy-dom as a dev dependency so the 19 hand-built fake DOMs in UI tests share a real DOM (`docs/follow-ups.md`, Tests)? — recommend: yes, in its own session, because the fakes miss classList, focus and events.
- Give `scripts/__tests__/hookspathAsk.test.ts` its own longer time-out (a rail file, rail audit)? — recommend: yes, because it reddened about eight of this lane's gate runs at 5 s under load.

## Done
- #139 main.ts split; #140 canvas-renderer split; #143 input-handler split (8083804d); #149 fxRunner split (c5f83765)
- #151 inventoryController split: merged 2dd86981; Sonar gate passed, 3 minor findings rejected with reasons in the PR
- #152 follow-ups docs: merged 12a09e24
- Uncommitted: none

## Next
Complete

## Decisions
- Second look answered `retry` (agy quota out) on #143, #149 and #151; merged on reviewer + CI with the owner's 30 Nov note in each PR — owner: "second reviews are a bonus benefit rather than a hard requirement."
- Merged by hand after green CI: `main`'s required checks could not be confirmed (API 403), so auto-merge stayed off.
- Remove the `before-tree` capture copy — owner, 3 Dec: "2: yes to all,". Its junction and files were already gone; the empty folder was removed.
- happy-dom for the UI tests — owner, 3 Dec: "2: yes to all,". Already merged in #155.
- Longer time-out for `hookspathAsk.test.ts` — owner, 3 Dec: "2: yes to all,". Already merged in #154.

## Dead ends
- Sonar's duplication on #143 was two near-identical new tests, not the moved tables. Fold same-shape tests into `it.each` up front.

## Verification
- #151: CI 11/11 green on e3161a98; Pages deploy of 2dd86981 green.
- #152: CI 11/11 green on 815ef8e.
Resumed: 2026-12-03 12:25 UTC
