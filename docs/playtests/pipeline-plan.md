# Playtest pipeline plan

Where the AI playtest harness (`scripts/playtest/`) goes after round 1 (`2026-12-18-round-1.md`).

## Principle

Testers play the whole game, from the title screen to wherever they stop, because the owner values testing "the game as an interconnected and interactive whole rather than piecemeal". The harness does not start testers mid-game. It measures what happens along the run instead: how far each tester got, where they stalled, and what they misread.

Mass rounds stay deferred until the rules and mechanics are locked (owner, 15 Dec). Each phase below is usable with a handful of testers now, and scales later without changes.

## Phases

1. **Behaviour signals and the run arc** (built)
   - The harness logs more of the real game state on every step: position, gold, items carried, kills, and which screen or dialog is open.
   - `signals.mjs` reads a tester's `actions.jsonl` and writes `signals.json` with:
     - **arc:** the step at which each milestone was first reached: in the game, first move, first damage, first kill, first level-up, first item, first purchase, first descent, deepest floor, back in town, and how the run ended.
     - **stalls:** runs of input actions that changed nothing in the game.
     - **no-effect inputs:** keys and clicks that changed nothing, and which ones repeated.
     - **screen time:** how many steps were spent on each screen or dialog.
   - The round's `round.json` gets a table across testers: how many reached each milestone, and the median step at which they reached it.
2. **Perception check** (built)
   - The debrief also asks what the tester believes about the game state where they stopped (floor, health, level, gold, what they were trying to do).
   - These answers are compared with the logged state, so the report shows where a tester misread the screen, and which of their complaints may come from that misreading.
3. **Repeats and agreement** (built)
   - `--repeat N` plays each model and persona N times.
   - `round.json`'s `agreement` keeps what two or more runs share: inputs that did nothing, the screens where testers stalled, how often each perception field was misread, how runs ended and whether testers would keep playing. Each comes with its count ("2 of 3 runs").
   - Complaints in the testers' own words are grouped and counted by the triage agent (phase 4), since matching free text needs a reader.
4. **Triage agent** (built)
   - After a round, an agent with read-only access to the repo reads every tester's notes, signals and debrief.
   - It groups the complaints, checks each group against the code and the logged state, and sorts each one: real problem, by design, or the tester could not see it.
   - It writes `findings.md`: ranked by how many runs hit it and whether the behaviour signals back it up.
   - The agent groups complaint ids and never counts: `triage.mjs` works out each group's runs and evidence from the ids.
5. **Calibration with planted problems** (built)
   - `--plant <id>` changes the built page at load time without touching `src/`: renames a button, hides a hint, swaps two keys in the help text.
   - A round with a planted problem measures how often testers catch a known issue.
   - Built: five plants in `plants.mjs`; triage reports each one's recall (named in a finding, raised in the testers' own words, misread in the perception check).
6. **Owner baseline** (built)
   - `--runner human` opens the same instrumented game in a visible window. The owner plays, and the same signals are logged.
   - The owner's arc and stalls become the baseline that AI testers' results are compared against.
7. **Before and after** (built)
   - `--compare <earlier round>` sets each finding's and each milestone's rate in this round beside the earlier one, so a fix shows up as a drop.
   - Built: `compare.mjs` writes `compare.md`; findings from two triage runs are paired by their wording and the files they cite, with the score shown, since two runs never word a problem alike.

## Cost controls

- Small screenshots and context pruning (built in PR #258).
- Haiku for wide rounds and Opus only for a few deep ones.
- A stall stop (built, `--stall-limit`): a run that changes nothing in the game for a set number of actions ends, with "stalled" as its reason. That reason is itself a finding.
