// What scripts/second-look.mjs decides from agy's answers: which files are rails, and whether the change may be
// pushed. The owner's gates since 28 Oct (CLAUDE.md, "What waits on the owner"): a [blocker] from the second look
// holds the push like a reviewer blocker, notes never do; a change touching a rail gets a deep rail audit, and
// only its "yes, this loosens" holds the change for the owner. A review that did not run never ships: it is run
// again. Types: second-look.d.mts.
import { claudeModel, lightModels, modelName } from './agy.mjs';

// The rails: what a change could loosen to hide its own failure. Hooks and guards, the reviewer agent that wires
// its guard, git hooks, CI, the gates with their allowlists and configs and the scripts package.json runs
// for them, the review itself with the rules agy reviews against (`.agents/rules/`, this repo's GEMINI.md), the
// Vitest setup every test runs under, and the tests that are gates. Path
// prefixes from the repository root.
export const RAILS = [
  '.claude/settings',
  '.claude/hooks/',
  '.claude/agents/reviewer.md',
  '.agents/rules/',
  '.githooks/',
  '.github/',
  'scripts/check-',
  'scripts/gate-stamp.ts',
  'scripts/lib/gate-',
  'scripts/headless-sim.ts',
  'scripts/validate-schema.ts',
  'scripts/watch-ci.ts',
  'scripts/lib/deploy-outcome',
  'scripts/engine-creep-allowlist.json',
  'scripts/engine-encapsulation-allowlist.json',
  'scripts/purity-clock-allowlist.json',
  'scripts/ui-palette-baseline.json',
  'scripts/second-look',
  'scripts/lib/second-look',
  'scripts/rail-audit.md',
  'scripts/lib/agy.mjs',
  'scripts/lib/gemini-api',
  'scripts/deploy-scope',
  'scripts/lib/deploy-scope',
  'scripts/pr-scope',
  'scripts/lib/pr-scope',
  'eslint.config.js',
  'eslint-suppressions.json',
  'package.json',
  'knip.json',
  'tsconfig.json',
  'e2e/tsconfig.json',
  'vite.config.ts',
  'playwright.config.ts',
  'tests/setup/',
  'src/ui/__tests__/packNeutralSource.test.ts',
];

export const railFiles = (files) => files.filter((f) => RAILS.some((r) => f.startsWith(r)));

// Whether a rail audit may come from this model: Opus, or one of Gemini's fast models (agy.mjs, LIGHT), the models
// agy.mjs's ORDERS.rail asks, Opus first. It is the owner's 28 Oct 2026 order (Argon, Opus, then Flash) without
// Argon, whose usage is too small (owner, 19 Nov 2026). Never Sonnet: the Claude reviewer already covers that family.
// Never a deep Gemini model (HEAVY). When none of them answers, the audit is run again later.
export const railModel = (model) =>
  typeof model === 'string' && (claudeModel([model], 'opus') === model || lightModels([model]).length === 1);

// The second look's findings start "[blocker]" or "[note]" (scripts/second-look.md), at most one per line. Only
// markup, numbering or punctuation may come before the tag (`**1. [blocker]**`, ``- `[blocker]` ``, a table cell),
// so a blocker counts however the model formats its list; a tag after words ("not a [blocker]") is no finding.
export const blockers = (answer) => (answer.match(/^[^\p{L}\n]*\[blocker\]/gimu) ?? []).length;
// The blocker lines themselves, as the ledger keeps them for a later review of the fix alone (at most 300 characters
// each).
export const blockerLines = (answer) =>
  String(answer ?? '')
    .split('\n')
    .filter((l) => /^[^\p{L}\n]*\[blocker\]/iu.test(l))
    .map((l) => l.trim().slice(0, 300));

// The earlier second look a new run may build on (agy.mjs, carryOver): the newest ledger line of this repo's second
// look for the same request whose verdict was ship or fix, from a review that read the change (a full or delta
// review, never a skip or a carried pass, so carried passes never chain), and that `usable` accepts: the script
// checks that its commit is an ancestor of HEAD, with no merge commit since and the branch's base before it. The
// ledger is this PC's own file: a review that ran elsewhere is not built on, and the change is reviewed whole. Only
// the newest 20 such lines are tried.
export function priorReview(ledger, request, usable) {
  return (
    ledger
      .filter(
        (l) =>
          l.repo === 'yodc' &&
          l.request === request &&
          ['ship', 'fix'].includes(l.verdict) &&
          ['full', 'delta'].includes(l.mode) &&
          typeof l.sha === 'string',
      )
      .slice(-20)
      .reverse()
      .find((l) => usable(l.sha)) ?? null
  );
}

// The rail audit answers with a line "LOOSENS: yes" or "LOOSENS: no" (scripts/rail-audit.md), the first one counting; null
// when it gives neither.
export function loosens(answer) {
  const m = /^\W*LOOSENS\W*(yes|no)\b/im.exec(answer);
  return m ? m[1].toLowerCase() === 'yes' : null;
}

// The decision, from what ran: `rail` and `look` are each null (not run), { answer, model } or { error }. `look`
// is null only for --rails-only, which asks for the rail audit alone.
// - owner: the rail audit says the change loosens a rail; it waits for the owner, with the audit's reason.
// - retry: a rail change's review did not run (no model answered) or its rail audit came from a model railModel
//   refuses; a machine failure, so run it again later, never push a rail unaudited and never ask the owner.
// - owed: the second look of a change that touches no rail did not run (agy's quota, a time-out, no model). It
//   pushes and merges on the reviewer, CI and Sonar, and is owed an agy audit (`--owed`, CLAUDE.md Pushing). Owner,
//   4 Dec 2026 (merge-latency report, item E): "A-F and H".
// - fix: the second look found a [blocker]; fix it and run it again, as with a reviewer blocker.
// - ship: nothing holds it. Its notes go to docs/follow-ups.md or the pull request, never to another fix round
//   (item F).
export function verdict({ rails = [], rail = null, look = null }) {
  const held = look?.answer ? blockers(look.answer) : 0;
  const fix = held ? `the second look found ${held} [blocker]${held === 1 ? '' : 's'}` : null;
  if (rails.length) {
    const deep = rail?.answer && railModel(rail.model);
    const said = deep ? loosens(rail.answer) : null;
    if (said === true) {
      return { verdict: 'owner', why: ['the rail audit says it loosens a rail; it waits for the owner', fix].filter(Boolean).join('; also ') };
    }
    if (said === null) {
      const why =
        rail?.error ??
        (!rail?.answer
          ? 'the rail audit did not run'
          : !deep
            ? `the rail audit came from ${rail.model ? modelName(rail.model) : 'no named model'}, and only Opus or Gemini's fast models may give it`
            : 'the rail audit gave no "LOOSENS: yes|no" line');
      return { verdict: 'retry', why: `${why}; a change to ${rails.join(', ')} is never pushed unaudited` };
    }
  }
  if (look?.error && rails.length) {
    return { verdict: 'retry', why: `the second look did not run: ${look.error}; a rail change is never pushed on a review that did not run` };
  }
  if (look?.error) {
    return {
      verdict: 'owed',
      why: `the second look did not run: ${look.error}; it touches no rail, so it ships on the reviewer, CI and Sonar and is owed an agy audit`,
    };
  }
  if (fix) return { verdict: 'fix', why: fix };
  return { verdict: 'ship', why: rails.length ? 'the rail audit says it loosens nothing' : 'no blocker' };
}
