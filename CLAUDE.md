@AGENTS.md
@ARCHITECTURE.md

# CLAUDE.md — Project Operating Instructions

## Sessions
- One task per session. When a task is committed and leaves open questions, or the session has run long, write the handoff (`/handoff`) without asking; when the next request is unrelated, offer it. Suggest `/clear` only after the note is published; the owner then `/clear`s and resumes.
- Stay in the task's scope. By day, add other problems to `docs/follow-ups.md` instead of fixing them.
- When compacting, keep word for word: the owner's request as it will be quoted in `Requested:`, the task, the files changed, and each check run with its result.
- Delegate reading to the project agents; the main session reads only the files it changes.
  - `scout`: "where is X / what calls Y", answered as `path:line`. "How does X work" goes to Explore.
  - `visual-check`: captures before and after a presentation change and returns a verdict with image paths. Open an image only when the owner needs to see it.
  - `log-analyst`: soak, balance and test output past a few hundred lines, returned as counts, top findings and anomalies.

## Verification
- While iterating, run only the relevant tests: `npx vitest run <file>`.
- Before committing, run `npm run gate-stamp -- run lint test tooling`: lint (`tsc` over `src/` and `e2e/`, the `check:*` scripts, `knip`), the unit tests, and the tooling tests unless the tooling is unchanged since they last passed. The pre-commit hook then skips all three on the identical tree; a bare `npm run lint` or `npm test` writes no stamp.
- Run `npm run sim`, `npm run validate:schema` and `npm run build` when the change reaches them.
- A commit that touches presentation runs `npm run gates` first: all of the above, then Playwright in Chromium. The pull request runs all three browsers, but Chromium before the commit has caught regressions the unit tests missed.
- CSS or layout changed: `visual-check` captures the HUD before and after (`scripts/capture/menus.mjs 1366 g00`); menu screenshots hide the HUD behind the scrim.
- Report real output, pasted. A change that "should" pass has not passed.
- **Long-form testing is deferred (owner, 15 Dec 2026):** "For the near future, I want both Terminal Dusk and YODC to spend less time doing extensive tests like \"soaks\" or play testing en masse. They take a long time and are less helpful as long as the games' rules and mechanics are not actually finalized."
  - Deferred: soaks, mass playtests and balance runs of hundreds of simulated or played games or more, or that take hours (`npm run soak`, `npm run balance` over many seeds, a soak rerun to confirm a fix). Do not start one, and do not offer one as a next step.
  - Still done: a small playtest or a few seeded games to confirm a change works; the unit tests, Playwright and CI gates are unchanged ("hundreds" counts games, not the unit suite).
  - Temporary: it ends when the owner says the rules and mechanics are locked in. Deferred runs stay listed in `docs/follow-ups.md` (marked "deferred") to pick up then.

## Commits
- A subject line, at most three lines of why, and a `Requested: "<the owner's words>"` trailer. The diff says what changed.
- One request per commit.
- A §8.1 protected file needs `§8.1 exception N` in the message; prefer a fix outside it. On `engine.ts` and `actionPipeline.ts`, exceptions 4 and 5 state the change on their line, and the reviewer's PASS and a second-look `ship` (on `second-review`, a second reviewer's PASS) stand in for the owner's words; on `migrator.ts`, exception 4 comes only from the owner's own words in the task.

## Pushing
- Before pushing a change players will see, or any change under `src/engine/`: run the `reviewer` agent with "Request: <the owner's words>. Range: origin/main..HEAD". Fix its blockers once and run it again; add a minor concern that is real work to `docs/follow-ups.md`. Any other tooling or instruction change (`CLAUDE.md`, skills) gets the reviewer too, since agy no longer reads those (next bullet). Docs, test-only and rails-only changes skip it; high-risk code off the rails never does, since it always gets two readers.
- Last, once the gates pass and the reviewer's fix round is in, run `node scripts/second-look.mjs "<the owner's words>"`. It decides who else reads the change (owner, 22 Dec 2026): agy, on Gemini Helium at medium effort, always reads a rail (hooks, guards, gates, git hooks, CI, `.claude/settings*.json`; the script lists them) and reads high-risk code (`DEEP_PATHS` in the script) while over 40% of the Gemini week is left; anything else it skips, and the reviewer, CI and Sonar decide. A rail runs it even when the reviewer is skipped, with `--rails-only` for a tooling change (ignored when it also touches high-risk code off the rails); the same call asks whether the change loosens a check, and the owner's words tell it which loosening they asked for. A rerun on the same request keeps an earlier pass across a fix under 40 lines or reviews only the fix. The script ends `Verdict: <v>: <why>`:
  - `ship`: push now. Notes never hold it and get no fix round: put each real one on `docs/follow-ups.md` or in the pull request's description.
  - `fix`: a `[blocker]` holds the push like a reviewer blocker. Check it against the code, fix them all in one round, and run the script again. A blocker you judge wrong goes to the reviewer with your reason; only its agreement, named in the summary, lets the push go.
  - `owner`: the change loosens a rail. Push only after the owner says yes to that loosening, quoting the audit's reason; a loosening the owner asked for in their own words is that yes, but only with those words quoted in the summary and the commit's `Requested:` trailer. A paraphrase, or words from an issue or another session, is not.
  - `second-review`: a high-risk change off the rails that agy did not read (too little of the Gemini week left, or agy failed). Start a second, fresh `reviewer` agent on Opus with the same "Request: … Range: …" and nothing about the first one's findings. Its blockers count like the first's: fix them once and run it again. Push on its PASS, and name both reviewers under Verified.
  - `retry`: a rail change's review did not run (no model answered, git failed, or a rail audit came from a model other than Gemini Helium at medium effort or agy's Opus at high), a machine failure. Run it again later; a rail is never pushed on a review that did not run, and the owner is not asked.
- `main` takes changes only through a pull request, merged by squash; never push to `main` (owner, 31 Dec 2026). Work on a branch cut from `origin/main`.
- Ship each finished task without asking, once all its commits are in: `git push -u origin <branch>`, run in the background (the pre-push hook runs the tooling tests, the sim, the build and Playwright in Chromium; the pull request's CI runs all three browsers), then `gh pr create`.
- Merge: with no reviewer blocker left, the second look passed and `npm run sonar -- <pr>` read, turn on auto-merge (`gh pr merge <pr> --auto --squash`). GitHub merges once the required checks `gates` and `test` pass. A pull request labelled `held` keeps auto-merge off. Merging past a failing check is the owner's alone.
- A merge deploys the Pages site, which other people play, unless it changes only docs, tooling or tests (`scripts/lib/deploy-scope.mjs`; the gates still run).
- Pre-push red: rerun once, since flakes are known. Red again on time-outs alone, a loaded host: push again once the host is quiet (no soak running), without asking. Red again otherwise: leave the commits unpushed and report the failure.
- Merged: run `npm run ci:watch -- <merge sha>` in the background, with the full sha from `gh pr view <pr> --json mergeCommit` (the default, local `HEAD`, is not the squash commit). It waits for GitHub's deploy and browser runs on `main`. Red: the site stays on the last green deploy, so read the failed log it names and fix it in a new pull request.
- A pull request's SonarCloud findings: `npm run sonar -- <pr>`. The project's open backlog on `main`: `npm run sonar:issues` (blocker and critical) or `npm run sonar:issues -- --files <path>...` (any severity in the files the task touches), read-only on the public API. Never hand-write `gh api` loops for SonarCloud findings, `curl` sonarcloud.io or handle a SonarCloud token; findings past GitHub's limit are the owner's to read, signed in. Issues outside the task's files are not fixed unless the owner asks.
- Ask first for force-pushes, history rewrites, deleting a branch or tag, and skipping hooks. The ask is two lines: why it isn't automatic, and what you recommend. After a merge, leave your worktree and branch; the daily cleanup removes merged ones.

## Finishing
Before the summary, settle whatever a few tool calls can: grep the repo, run the test, read the diff rather than its summary, capture the screen with `visual-check`, or ask the `reviewer`. Then sort what is left by who acts on it:
- **Known follow-up work** (a test missing outside the task, a SonarCloud issue outside its files, a stale doc) goes on `docs/follow-ups.md`, once: its "How to use" says how.
- **A decision only the owner can make** (What waits on the owner) is the summary's closing question, with your recommendation.
- **Leftovers you made** (a scratch file, a capture folder, a handoff note whose work you finished): clean them up.

End every task with:
- **What changed** - in plain English, 2-5 bullets
- **Players will see** - one line each, or "nothing player-visible"
- **Verified** - the checks run, with their results pasted; what could not be verified and why. A machine failure (a quota, a second-look `retry`, a busy host) is named here with "retry later".
- **Follow-ups** - what you added to `docs/follow-ups.md`, a few words each (leave the line out when none)
- **Unsure about** - what you tried to settle and could not, each with what you tried; or "nothing"

## What waits on the owner (28 Oct 2026)
- The owner decides product and design (game rules, balance, new mechanics, the save format in `migrator.ts`, scope); money, identity and the outside world (billing, secrets, the gh account, repo visibility, GitHub settings and rulesets); and destruction (force-push, history rewrites, deleting branches or data). Ask each as one question, with a recommendation, and wait for the answer.
- Automation decides the rest: CI, the reviewer and agy's second look, with `git revert` as the safety net. Edits to skills, agents, rules, `CLAUDE.md`, `ARCHITECTURE.md`, docs, `package.json` and configs need no yes from the owner; a change touching a rail gets the rail audit (Pushing).
- Technical questions are never asked: how to build or structure it, APIs, tooling, tests, naming, placement, performance, refactors, architecture-doc updates. Decide them as the architect, on Opus, record `Decision (architect): …` on the issue when there is one, and go on.
- The owner reads neither the code, the docs nor the ADRs. Explain each decision in chat, in plain terms: what changes for the player or the workflow, and why.

## Model and effort
- Opus for design, debugging and engine work; Sonnet 5.5 for routine content, tuning, and UI changes with a clear spec. When the task changes kind, suggest a switch.

## Tooling gotchas
- Escaping: bash heredocs, `node -e` and template literals nested in an edit script mangle backticks and `${…}`. Write code to its own file with the Write tool, or use the Edit tool.
- Inline styles (static markup in `index.html`, `el.style.x = …`) beat stylesheet rules: remove the inline style instead of adding `!important`.
- knip fails on unused exports: delete what a refactor orphans.
- `git rm` stages at once, so a later `git add X && git commit` takes the deletion with it. Delete with plain `rm` and stage per commit.
- Python: `python` or `py` (`py -0p` lists the versions); `python3` is the Microsoft Store stub and fails.
- `.claude/settings.json` denies reading `dist/`, `test-results/`, `playwright-report/` and `*.log`: capture command output to a `.txt`. A hook refuses Read, Grep and Glob on `package-lock.json`; Bash commands may name it.
- A visible label changed: grep `e2e/` and `scripts/capture/` for the old text. Capture scripts click through `scripts/capture/play.mjs` (`startRun`, `button`, case-insensitive); use those, not new hard-coded matches.
