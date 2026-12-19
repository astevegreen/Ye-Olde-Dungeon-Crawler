# AI playtests

Headless AI testers play the built game the way a first-time player would: they see screenshots and press keys,
click, hover, scroll, drag and type, with no code, docs or web. Each round's findings are recorded here, one file per round, checked against
the code before anything is filed. What a fix needs goes on [`follow-ups.md`](../follow-ups.md); this folder keeps the
record of what the testers saw and said.

## Running a round
- `npm run build`, then `node scripts/playtest/run.mjs --models haiku,sonnet,opus --personas newcomer,veteran`.
  Flags: `--turns` (120), `--concurrency` (3), `--timeout-min` (60), `--img-width` (960; 1366 sends full-size shots),
  `--probe-model` (the first Claude model), `--probe-only` (the isolation check alone).
- A bare model (`haiku`) runs as `claude -p` on the owner's Claude subscription. A prefixed one runs on a provider's API
  with its key in the environment: `anthropic:<model>` (`ANTHROPIC_API_KEY`), `openai:<model>` (`OPENAI_API_KEY`;
  `OPENAI_BASE_URL` for OpenRouter or a local server), `gemini:<model>` (`GEMINI_API_KEY`). `--runner` sets the runner
  for bare models; `--keep-screenshots` (6; 0 keeps all) is how many recent screens an API tester keeps in context.
- The output goes to `.prompts/playtest/<stamp>/` (gitignored): per tester, `summary.json` (debrief, notes, quit
  reason, turns, cost or token usage), `actions.jsonl` (every action beside the game's real state), `shots/` and the
  transcript.
- Every round with a Claude subscription tester first proves its isolation (`scripts/playtest/isolation.mjs`): a
  control probe must find leaks, the tester probe must find none, and every run must start with only the game's tools.
  The account email is the one thing a subscription login always shows the tester; it says nothing about the game. An
  API tester is isolated by construction (its only context is the persona, the prompts and the game's tools), so a
  round of API testers alone skips the probe.
- A round is a small playtest, not a soak (`CLAUDE.md`, Verification): a few testers, a couple of hundred turns at most.

## Reading the findings
- Weight what several testers raised, across models, above what one did.
- A tester's "nothing happened" can be a limit of what it can see. Check each finding against the code and mark it
  real, by design or a tester limit before filing it.
- Opus costs most and goes furthest; Haiku costs cents and reports the first minutes well.

## Rounds
- [2026-12-18, round 1](2026-12-18-round-1.md): three models by two personas, the first minutes and floor 1.
