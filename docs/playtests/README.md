# AI playtests

Headless AI testers play the built game the way a first-time player would: they see screenshots and press keys,
click, hover, scroll, drag and type, with no code, docs or web. Each round's findings are recorded here, one file per round, checked against
the code before anything is filed. What a fix needs goes on [`follow-ups.md`](../follow-ups.md); this folder keeps the
record of what the testers saw and said.

## Running a round
- `npm run build`, then `node scripts/playtest/run.mjs --models haiku,sonnet,opus --personas newcomer,veteran`.
  Flags: `--turns` (120), `--concurrency` (3), `--timeout-min` (60), `--img-width` (960; 1366 sends full-size shots),
  `--probe-model` (the first Claude model), `--probe-only` (the isolation check alone), `--stall-limit` (25: a session
  ends, as "stalled", after that many inputs in a row change nothing in the game or on screen; 0 never ends one),
  `--repeat` (1: plays of each model and persona; folders get `-r1`, `-r2` and so on when it is above 1).
- `--goal "<text>"` adds the friend's ask to the play prompt ("Your friend also asked you to try for this: …"), for
  a round that should reach deeper, such as `--goal "get to at least dungeon level 4"`. It is kept in each `summary.json`.
- A bare model (`haiku`) runs as `claude -p` on the owner's Claude subscription. A prefixed one runs on a provider's API
  with its key in the environment: `anthropic:<model>` (`ANTHROPIC_API_KEY`), `openai:<model>` (`OPENAI_API_KEY`;
  `OPENAI_BASE_URL` for OpenRouter or a local server), `gemini:<model>` (`GEMINI_API_KEY`). `--runner` sets the runner
  for bare models; `--keep-screenshots` (6; 0 keeps all) is how many recent screens an API tester keeps in context.
- The output goes to `.prompts/playtest/<stamp>/` (gitignored): per tester, `summary.json` (debrief, notes, quit
  reason, turns, cost or token usage), `signals.json`, `actions.jsonl` (every action beside the game's real state:
  floor, position, health, gold, items, kills and the screen or dialog in front), `shots/` and the transcript.
  `round.json` holds every summary, the round's arc, and `agreement`: the no-effect inputs and stall screens that two or
  more runs share, how often each perception field was misread, and how runs ended and felt.
- `signals.json` (`scripts/playtest/signals.mjs`) is what the run shows without the tester's words:
  - `arc`: the step at which each milestone of the run was first reached (in the game, first move, first damage,
    kill, level-up, item, purchase, descent, back in town), the deepest floor and how the run ended.
  - `stalls`: three or more inputs in a row that changed nothing; `noEffect`: the inputs that changed nothing, most
    repeated first; `screens`: steps spent on each screen or dialog.
  - `perception`: the debrief's `where_i_stopped` (floor, health, level, gold) against the logged state there, so a
    complaint that comes from misreading the screen shows up as one.
- Every round with a Claude subscription tester first proves its isolation (`scripts/playtest/isolation.mjs`): a
  control probe must find leaks, the tester probe must find none, and every run must start with only the game's tools.
  The account email is the one thing a subscription login always shows the tester; it says nothing about the game. An
  API tester is isolated by construction (its only context is the persona, the prompts and the game's tools), so a
  round of API testers alone skips the probe.
- `--triage` (or `node scripts/playtest/triage.mjs <round folder>` afterwards) has one `claude -p` on the
  subscription, `--triage-model` (opus), read the round in the repo with Read, Grep and Glob only. It groups the
  testers' complaints (notes, debrief answers, quit reasons), checks each group against the code and the logged state,
  and writes `findings.md` and `findings.json`: each finding's verdict (real, by-design or tester-limit), how many runs
  raised it, whether the signals back it, its evidence (tester, step, shot) and the code that settles it. The agent
  only groups complaint ids; the script counts the runs, so a count is never the model's guess. `dossier.json` is what
  it was given.
- `--plant <id>` puts a known problem into the page before the game loads (`scripts/playtest/plants.mjs`; the game
  server adds it, `src/` is untouched): `hide-hp`, `hide-objective`, `mislabel-new-game`, `embark-says-reroll`,
  `swap-help-keys`. Neither the testers nor the triage agent are told. With `--triage`, `findings.md` ends with the
  plant's recall: whether a finding's title names it, how many runs raised it in their own words, how often the perception
  check misread the field it hides, and a warning when it never reached the page. Recall is read by pattern, so run the
  same round without a plant to see how often its words come up anyway.
- `--runner human` is the owner's baseline: the same instrumented game opens in a window and you play it as you
  would. Keys, clicks and wheel turns that come within a quarter second of each other are one action, logged with a
  shot and the real game state like an AI tester's, so `signals.json` reads the same; closing the window ends the run
  (`--timeout-min` caps it). There is no debrief or probe, and models and personas don't apply; `--plant` does.
  The folder is `owner/`.
- A round is a small playtest, not a soak (`CLAUDE.md`, Verification): a few testers, a couple of hundred turns at most.

## Reading the findings
- Weight what several testers raised, across models, above what one did, and a complaint the signals back (a stall
  on the same screen, an input repeated with no effect) above one they don't.
- A tester's "nothing happened" can be a limit of what it can see. Check each finding against the code and mark it
  real, by design or a tester limit before filing it.
- Opus costs most and goes furthest; Haiku costs cents and reports the first minutes well.

- After a fix, play a new round with `--compare <earlier round folder>` (or run
  `node scripts/playtest/compare.mjs <round> <earlier round>`): `compare.md` sets each milestone's reach, the shared
  no-effect inputs and stalls, and the findings beside the earlier round's. A finding marked "gone" or a milestone
  more testers reached is a lead; with two or three runs a side, one tester moves a rate by a third or a half.

How the pipeline was planned and built: [pipeline-plan.md](pipeline-plan.md).

## Rounds
- [2026-12-18, round 1](2026-12-18-round-1.md): three models by two personas, the first minutes and floor 1.
- [2026-12-19, round 2](2026-12-19-round-2.md): the same six with signals and triage, the first baseline to compare with.
- [2026-12-19, round 3](2026-12-19-round-3.md): twelve testers (each pair played twice), with the round's usage measured.
- [2026-12-19, round 4](2026-12-19-round-4.md): twenty Haiku and Sonnet testers with 400 turns; all quit, two reached the dungeon.
- [2026-12-19, round 5](2026-12-19-round-5.md): the confirming round after the prologue fixes; all four got through the raid, two reached floor 1.
- [2026-12-19, round 6](2026-12-19-round-6.md): the first dungeon start; all four played the caves, two reached floor 2.
- Rounds 7 and 8 (20 Dec) were filed straight to `follow-ups.md`, with no page here.
- [2026-12-20, round 9](2026-12-20-round-9.md): ten Sonnet testers; all quit on their own, eight on floor 1, bored.
- [2026-12-20, round 10](2026-12-20-round-10.md): five Sonnet testers given floor 4 as a goal; four reached it, never in danger.
- [2026-12-21, round 11](2026-12-21-round-11.md): four Sonnet testers after the fixes; hits register, but all still stopped on floor 1.
- [2026-12-23, rounds 12 and 13](2026-12-23-rounds-12-13.md): twenty Sonnet testers, ten from the title and ten from floor 1, with their feedback by category.
- [2026-12-23, rounds 14 and 15](2026-12-23-rounds-14-15.md): thirty Sonnet and Haiku testers after chunks Y and Z; the floor 1 trail is liked but rarely finished.
