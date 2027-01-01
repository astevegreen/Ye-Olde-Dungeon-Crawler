// `node scripts/second-look.mjs [--rails-only] [--range <base>..<head>] "<the owner's words>"`: a second review of
// the change about to be pushed, by another model through agy (headless and read-only), run last, after the gates
// and the reviewer's fix round. It reviews origin/main..HEAD, the commits the push sends, or the range given. agy reads
// only where it is most effective (owner, 22 Dec 2026; lib/agy.mjs, whoReads):
// - a change touching a rail (scripts/lib/second-look.mjs), always. The same call asks the rail question: whether it
//   loosens a check, with the owner's words to say which loosening they asked for; --rails-only asks that alone, and is
//   ignored when the change also touches high-risk code off the rails, which always gets a whole second reading.
// - a change on a high-risk path (DEEP_PATHS), while over 40% of the Gemini week is left. Below that, or when agy
//   fails, the verdict is `second-review`: a second, fresh reviewer agent reads the change instead.
// - nothing else: the reviewer, CI and Sonar decide, and the script says so and ships.
// It asks Gemini Helium at medium effort, and on a rail then agy's Opus at high (lib/agy.mjs, LIGHT and ORDERS). A run
// after an earlier one on the same branch and request builds on it (carryOver): a small fix keeps the earlier pass, and
// a bigger one is reviewed alone. Each run adds one line to the quota ledger (LEDGER_FILE).
// agy works in a copy of the files committed at HEAD; of this PC it can read only that and the temp folder
// (lib/tracked-copy.mjs).
// It prints the findings, then one line, `Verdict: <ship|fix|owner|retry|second-review>: <why>`, and exits 0 only for
// ship: a [blocker] holds the push like a reviewer blocker, a loosened rail holds it for the owner, a rail change whose
// review did not run (no model answered, git failed) waits to be run again, and a second review waits for its reviewer.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  appendLedger,
  askFirstAvailable,
  askModel,
  buildPrompt,
  byLine,
  carryOver,
  deltaPreamble,
  diffStats,
  pickDepth,
  readGauge,
  readLedger,
  reviewModels,
  whoReads,
} from './lib/agy.mjs';
import { CUT_LINE, NO_API } from './lib/gemini-api.mjs';
import { RAILS, blockerLines, exitCode, priorReview, railFiles, secondReview, verdict } from './lib/second-look.mjs';
import { askInCopy } from './lib/tracked-copy.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const USAGE = 'usage: node scripts/second-look.mjs [--rails-only] [--range <base>..<head>] "<the owner\'s words>"';
const MAX_DIFF = 200_000;
// Where a mistake costs most: the engine (with the save format and the §8.1 protected files), the invariants
// themselves, the gates that enforce them, and the relay the internet can reach. A change touching one is high-risk
// and always gets two readers.
const DEEP_PATHS = ['src/engine/', 'ARCHITECTURE.md', 'scripts/check-', '.githooks/', 'relay/'];

function runCommand(cmd, args, timeout = 11 * 60_000, cwd = ROOT) {
  return spawnSync(cmd, args, {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
    timeout,
  });
}
// What a run touches outside itself, so a test can stand in for git, agy, the ledger and the quota memory. store:
// askFirstAvailable's, undefined for the PC's own file. root: the checkout agy's copy is made of.
const REAL = { run: runCommand, read: readLedger, append: appendLedger, store: undefined, root: ROOT };
// The gauge answers in seconds; a hang must not hold the review for agy's full time.
const GAUGE_TIMEOUT = 60_000;

// git through `run`. A command that fails throws, so a failure never reads as an empty change that ships.
function gitWith(run) {
  const git = (...args) => {
    const r = run('git', args);
    if (r.error || r.status !== 0) throw new Error(`git ${args[0]} failed: ${(r.error?.message ?? r.stderr ?? '').trim().split('\n')[0]}`);
    return r.stdout;
  };
  const isAncestor = (a, b) => run('git', ['merge-base', '--is-ancestor', a, b]).status === 0;
  return {
    diff: (from, to) => git('diff', '--no-ext-diff', `${from}..${to}`),
    // The commits since this branch left origin/main, or the range given. Uncommitted and untracked files stay out: the
    // push leaves them behind, and the main checkout holds untracked files no task made (docs/retros/ on 24 Oct).
    ends(range) {
      const [from, to] = range ? range.split('..') : ['origin/main', 'HEAD'];
      return { base: git('merge-base', from, to).trim(), head: git('rev-parse', to).trim() };
    },
    // An earlier review's commit can be built on when it lies on this branch: after the branch's base, before HEAD,
    // with no merge commit since (a merge brings in changes nobody reviewed as part of this change).
    usableFrom: (base, head) => (sha) =>
      sha !== head && isAncestor(base, sha) && isAncestor(sha, head) && git('rev-list', '--merges', `${sha}..${head}`).trim() === '',
  };
}

// Asks agy once with the prompt text and the material, trying the models in order; { answer, model, by, ... } or
// { error, ... }, with the seconds, tokens and models passed over for the ledger. models: a function, called inside
// the try, so a model list agy cannot give is a review that did not run. api: askModel's `api` (the Gemini API where
// agy is not installed); a rail question passes NO_API.
function ask({ text, material, pick, models, tmp, api }, { run, store, root }) {
  const file = path.join(tmp, 'material.md');
  writeFileSync(file, material);
  const prompt = buildPrompt(text, file);
  try {
    const answer = askInCopy(root, tmp, (args, cwd) => run('agy', args, undefined, cwd), (agy, extra) =>
      askFirstAvailable(models(), (model, meter) => askModel(agy, prompt, model, extra, api, meter), store),
    );
    return { answer: answer.response, by: byLine({ ...answer, ...pick }), ...answer };
  } catch (err) {
    return { error: err.message, seconds: err.seconds, tokens: err.tokens };
  }
}

const prompt = (name) => readFileSync(path.join(ROOT, 'scripts', name), 'utf8').trim();

// What a diff touches: its text, files and lines, its rail files, and whether it is high-risk.
function touched(diff) {
  const stats = diffStats(diff);
  const pick = pickDepth({ kind: 'change', ...stats }, DEEP_PATHS);
  const rails = railFiles(stats.files);
  const deepOffRails = stats.files.some((f) => !rails.includes(f) && DEEP_PATHS.some((p) => f.startsWith(p)));
  return { diff, stats, rails, pick, deep: pick.depth === 'deep', deepOffRails };
}

// The newest earlier review of this request that can be built on, or null; a git failure here means a full review.
function earlier(read, hash, usable) {
  try {
    return priorReview(read(), hash, usable);
  } catch {
    return null;
  }
}

const ship = (text, why) => ({ text, decided: { verdict: 'ship', why } });
const NOT_ASKED = { model: null, passed: [], seconds: 0, tokens: null };

export function secondLook(request, { railsOnly: railsAsked = false, range = undefined }, tmp, deps = {}) {
  const { run, read, append, store, root } = { ...REAL, ...deps };
  const git = gitWith(run);
  let base, head, whole;
  try {
    ({ base, head } = git.ends(range));
    whole = touched(git.diff(base, head));
  } catch (err) {
    return { text: `Second look not run: ${err.message}`, decided: { verdict: 'retry', why: `${err.message}; nothing is pushed unreviewed` } };
  }
  if (!whole.diff.trim()) return ship('Second look skipped: no commits to push since origin/main.', 'nothing to push');
  // The rail question alone would leave high-risk code off the rails with one reader, so the flag gives way there.
  const railsOnly = railsAsked && !whole.deepOffRails;
  // A --rails-only run never read the rest of the change, so it gets its own hash and is never built on by a full one.
  const hash = createHash('sha256')
    .update(`${railsOnly ? 'rails-only:' : ''}${request}`)
    .digest('hex')
    .slice(0, 16);
  const ledger = (fields) => append({ repo: 'yodc', pr: null, sha: head, base, request: hash, ...fields });
  // Whether the whole change touches a rail: a review of a later fix alone may show none, and it is still a rail change.
  const onRails = whole.rails.length > 0;
  if (railsOnly && !onRails) return ship('Rail audit skipped: the change touches no rail.', 'no rail touched');

  // Carried first: a pass that stands needs neither agy nor a second reviewer, so the gauge is not read for it.
  let part = whole;
  let mode = 'full';
  const prior = onRails || whole.deep ? earlier(read, hash, git.usableFrom(base, head)) : null;
  if (prior) {
    let since;
    try {
      since = touched(git.diff(prior.sha, head));
    } catch (err) {
      return { text: `Second look not run: ${err.message}`, decided: { verdict: 'retry', why: `${err.message}; nothing is pushed unreviewed` } };
    }
    const plan = carryOver(prior, since.stats, { deep: since.deep, rails: since.rails.length > 0 });
    const noRail = railsOnly && plan.mode === 'delta' && !since.rails.length;
    if (plan.mode === 'carry' || noRail) {
      const why = noRail ? `no rail changed since ${prior.sha.slice(0, 8)}, whose rail answer stands` : plan.why;
      ledger({ ...NOT_ASKED, mode: 'carry', depth: since.pick.depth, verdict: 'ship', from: prior.sha, why });
      return ship(`Second look ${why}.`, why);
    }
    if (plan.mode === 'delta') {
      mode = 'delta';
      part = since;
    }
  }

  // The whole change decides who reads it, so a fix off the high-risk paths is still a high-risk change's fix.
  const reader = whoReads({ deep: whole.deep, rails: onRails }, () => readGauge((args) => run('agy', args, GAUGE_TIMEOUT)));
  if (reader.who !== 'agy') {
    const nobody = reader.who === 'nobody';
    const decided = nobody ? { verdict: 'ship', why: `agy not asked: ${reader.why}` } : secondReview(reader.why);
    ledger({ ...NOT_ASKED, mode: 'skip', depth: whole.pick.depth, verdict: decided.verdict, why: reader.why });
    const text = nobody ? `Second look skipped: ${reader.why}; the reviewer, CI and Sonar decide.` : `agy not asked: ${reader.why}.`;
    return { text, decided };
  }

  // agy is asked for its models once; a note (a Gemini family nobody has sorted, or no Helium) ends the report.
  let note = '';
  const models = (order) => () => {
    const picked = reviewModels((args) => run('agy', args), order);
    note = picked.note;
    return picked.models;
  };
  // A rail is asked the rail question in the same call, whatever its size (lib/agy.mjs, ORDERS.rail). Never through the
  // Gemini API, which sees only the diff and the rules files: rails wait for agy (owner, 7 Nov: "Rails wait for the PC").
  const { rails, stats, diff } = part;
  const railed = rails.length > 0;
  const pick = railed ? pickDepth({ kind: 'change', ...stats }, RAILS) : part.pick;
  const railText = railsOnly ? prompt('rail-audit.md') : `${prompt('second-look.md')}\n\n${prompt('rail-audit.md')}`;
  const railList = railed ? `# The rail files it touches\n\n${rails.map((f) => `- ${f}`).join('\n')}\n\n` : '';
  const shown = diff.length > MAX_DIFF ? `${diff.slice(0, MAX_DIFF)}\n${CUT_LINE}\n` : diff;
  const delta = mode === 'delta';
  const what = delta
    ? `the commits ${prior.sha.slice(0, 8)}..${head.slice(0, 8)}, made since that review`
    : `the commits ${base.slice(0, 8)}..${head.slice(0, 8)}, which the push sends`;
  const preamble = delta ? `${deltaPreamble(prior)}\n` : '';
  const answer = ask(
    {
      text: railed ? railText : prompt('second-look.md'),
      material: `${preamble}# What the owner asked for, in their own words\n\n${request}\n\n${railList}# ${what}\n\n\`\`\`diff\n${shown}\`\`\`\n`,
      pick,
      models: models(railed ? 'rail' : pick.depth),
      tmp,
      api: railed ? NO_API : undefined,
    },
    { run, store, root },
  );
  const both = railed ? 'Second look and rail audit' : 'Second look';
  const label = railsOnly ? 'Rail audit' : both;
  const out = [answer.error ? `${label} not run: ${answer.error}` : `${label} by ${answer.by}\n\n${answer.answer}`];
  if (note) out.push(note);
  const decided = verdict({ rails, onRails, rail: railed ? answer : null, look: railsOnly ? null : answer });
  ledger({
    mode,
    depth: railed ? 'rail' : pick.depth,
    model: answer.model ?? null,
    passed: (answer.passed ?? []).map((p) => p.model),
    seconds: answer.seconds ?? null,
    tokens: answer.tokens ?? null,
    verdict: decided.verdict,
    blockers: answer.answer ? blockerLines(answer.answer) : [],
    ...(delta ? { from: prior.sha } : {}),
  });
  return { text: out.join('\n\n'), decided };
}

// Runs one review in a temporary folder and prints its findings and verdict. Only ship exits 0 and lets the push go.
function main(args) {
  const railsOnly = args.includes('--rails-only');
  const at = args.indexOf('--range');
  const range = at >= 0 ? args[at + 1] : undefined;
  const flagged = new Set(at >= 0 ? [at, at + 1] : []);
  const request = args
    .filter((a, k) => a !== '--rails-only' && !flagged.has(k))
    .join(' ')
    .trim();
  // A leftover `--owed` (gone since 22 Dec 2026) is refused, not taken as the owner's words.
  if (!request || args.includes('--owed') || (at >= 0 && !/^[^.\s]+\.\.[^.\s]+$/.test(range ?? ''))) {
    console.error(USAGE);
    process.exitCode = 2;
    return;
  }
  const tmp = mkdtempSync(path.join(os.tmpdir(), 'second-look-'));
  try {
    const { text, decided } = secondLook(request, { railsOnly, range }, tmp);
    console.log(`${text}\n\nVerdict: ${decided.verdict}: ${decided.why}`);
    process.exitCode = exitCode(decided);
  } finally {
    rmSync(tmp, { recursive: true, force: true, maxRetries: 5 });
  }
}

// Run as a script, not imported by a test.
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) main(process.argv.slice(2));
