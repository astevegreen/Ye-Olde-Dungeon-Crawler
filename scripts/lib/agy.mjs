// How the second look talks to agy: which model reviews what, what every prompt starts with, and how a reply is
// read. The same rules are in five copies: this one, terminal-dusk/tools/gemini/agy.mjs,
// blockchain-technology-course/tools/agy.mjs, Korean/tools/gemini/agy.mjs (the flashcards repo) and
// Bena-Tracker/tools/gemini/agy.mjs: change all five. Types: agy.d.mts.
// Where agy is not installed (a cloud session), the Gemini models are asked through the Gemini API instead.
import { appendFileSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { geminiApi } from './gemini-api.mjs';

// The effort each maker's models run at (owner, 27 Dec 2026: "only use Helium at medium effort and the Claude models at
// whatever effort it does currently"); agy names the effort in the model id.
export const GEMINI_EFFORT = 'medium';
export const CLAUDE_EFFORT = 'high';

// Which models review: Gemini Helium alone (owner, 27 Dec 2026), and on a rail agy's Opus after it. No other Gemini
// family stands in for it: when Helium cannot answer, a rail goes to Opus and anything else goes unread by agy.
//
// LIGHT is the one list to edit when the owner picks another model. It holds the families asked, in order, as agy
// names them without the effort. A version in the name is optional ("gemini-helium"). Only the family, the words
// after the version, is matched against what `agy models` lists, so a retired model drops out by itself, and a new
// version ("gemini-4.5-helium") is picked up by itself, ahead of the older version and of an id without one.
export const LIGHT = ['gemini-helium'];
// Every family that is never asked: the deep ones, with too little usage to spend on reviews, and the fast ones that
// Helium replaced. A Gemini family in neither list is new: unsorted() names it for the report.
export const HEAVY = ['argon', 'carbon', 'neon', 'hydrogen', 'flash'];

// The family is what follows the version, if there is one, and may be more than one word ("flash-lite").
const family = (base) => base.replace(/^gemini-(?:\d+(?:\.\d+)*-)?/, '');
// A Gemini model at GEMINI_EFFORT, as agy lists it: gemini-<version>-<family>-<effort>, or gemini-<family>-<effort>. The
// orchestrators ("gemini-pro-orchestrator") name no effort, so they never match.
const LISTED = new RegExp(String.raw`^gemini-(?:(\d+(?:\.\d+)*)-)?([a-z]+(?:-[a-z]+)*)-${GEMINI_EFFORT}$`);
// Versions ("3.8", "5-5") newest first, number by number, so "10" is newer than "9"; no version (undefined) is older
// than any. No localeCompare: its order depends on the locale and ICU build; a tie on every number falls back to a
// code-unit comparison.
export function newerFirst(a = '', b = '') {
  const nums = (v) => (v === '' ? [] : String(v).split(/[.-]/).map(Number));
  const [x, y] = [nums(a), nums(b)];
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (y[i] ?? -1) - (x[i] ?? -1);
    if (d) return d;
  }
  if (a === b) return 0;
  return a < b ? 1 : -1;
}

// The model ids in what `agy models` prints: one "<id><tab><name>" line per model.
export const parseModels = (stdout) => [...(stdout ?? '').matchAll(/^(\S+)\t/gm)].map((m) => m[1]);

// The models agy offers, or null when it cannot say (agy missing, as in a cloud session, or not signed in).
export function listModels(run) {
  const r = run(['models']);
  const ids = r.error || r.status !== 0 ? [] : parseModels(r.stdout);
  return ids.length > 0 ? ids : null;
}

// The Gemini models a review asks, in order: LIGHT's families as written, and within a family the newest version
// first. `listed` is listModels' answer; with none, LIGHT is asked as written, and a retired model passes to the next.
export function lightModels(listed, light = LIGHT) {
  if (!listed) return light.map((base) => `${base}-${GEMINI_EFFORT}`);
  const families = light.map(family);
  return listed
    .map((id) => ({ id, m: LISTED.exec(id) }))
    .filter(({ m }) => m && families.includes(m[2]))
    .sort((a, b) => families.indexOf(a.m[2]) - families.indexOf(b.m[2]) || newerFirst(a.m[1], b.m[1]))
    .map(({ id }) => id);
}

// The listed Gemini models whose family is in neither LIGHT nor HEAVY: released since this file was last edited.
export function unsorted(listed, light = LIGHT, heavy = HEAVY) {
  const known = [...light.map(family), ...heavy];
  return (listed ?? []).filter((id) => LISTED.test(id) && !known.includes(LISTED.exec(id)[2]));
}

// agy's Opus, as written when agy cannot list its models. With a list, its newest version is read from it
// ("claude-opus-6-high" needs no edit here); null when agy no longer offers it.
export const OPUS = 'claude-opus-5-5';
export function opusModel(listed, opus = OPUS) {
  if (!listed) return `${opus}-${CLAUDE_EFFORT}`;
  const named = new RegExp(String.raw`^claude-opus-(\d+(?:-\d+)*)-${CLAUDE_EFFORT}$`);
  const versions = listed.filter((id) => named.test(id)).sort((a, b) => newerFirst(named.exec(a)[1], named.exec(b)[1]));
  return versions[0] ?? null;
}

// Who is asked, in order, by kind of review: Gemini Helium (`light`), and on a rail, which has no other reader to
// fall back on, agy's Opus after it (owner, 22 Dec 2026).
export const ORDERS = {
  deep: ({ light }) => light,
  standard: ({ light }) => light,
  // The owner chose Helium ahead of Opus here on 22 Dec 2026, asked in this repo's own chat.
  rail: ({ light, opus }) => [...light, opus],
  gemini: ({ light }) => light,
};

// What a script asks: { models, note }. `note` is a line for the report when agy lists a Gemini family nobody has
// sorted, or none that LIGHT names. With nobody to ask, the review cannot run, and the error says which list to edit.
export function reviewModels(run, order = 'gemini') {
  const listed = listModels(run);
  const light = lightModels(listed);
  const none = `agy lists none of the Gemini models that review (${LIGHT.join(', ')}, at ${GEMINI_EFFORT} effort): check LIGHT and GEMINI_EFFORT in scripts/lib/agy.mjs`;
  const models = ORDERS[order]({ light, opus: opusModel(listed) }).filter(Boolean);
  if (models.length === 0) throw new Error(none);
  const fresh = unsorted(listed);
  const notes = [
    light.length === 0 ? `No Gemini model reviews: ${none}.` : '',
    fresh.length
      ? `New Gemini model in agy: ${fresh.join(', ')}. No review asks it: add it to HEAVY in scripts/lib/agy.mjs, or to LIGHT if the owner picks it for reviews.`
      : '',
  ];
  return { models, note: notes.filter(Boolean).join('\n') };
}

// A model's name for the report, from its id: "gemini-helium-medium" is "Gemini Helium (medium)".
export function modelName(model) {
  const m = /^(.+)-(low|medium|high|xhigh|max)$/.exec(model);
  if (!m) return model;
  const name = m[1]
    .replace(/(\d)-(?=\d)/g, '$1.')
    .split('-')
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(' ');
  return `${name} (${m[2]})`;
}

// How deep a review must be, from what it reviews, with the reason in words for the report. A deep change is a
// high-risk one, which always gets two readers (whoReads). Only the paths decide: size alone does not make a change
// high-risk (owner, 28 Nov 2026).
// kind: "spec" (a plan, before any code), "repo" (a whole-repo audit) or "change" (a diff's files and lines).
// deepPaths: the path prefixes where a mistake costs most in this repo.
export function pickDepth({ kind, files = [], lines = 0 }, deepPaths = []) {
  if (kind === 'spec') return { depth: 'deep', why: 'it is a spec, where a gap is cheapest to fix' };
  if (kind === 'repo')
    return { depth: 'standard', why: 'it reads the whole repo, which has to finish inside the time limit' };
  const hit = files.find((f) => deepPaths.some((p) => f.startsWith(p)));
  if (hit) return { depth: 'deep', why: `it touches ${hit}` };
  return { depth: 'standard', why: `it changes ${lines} lines and touches none of the high-risk paths` };
}

// The files a unified diff changes, and how many lines it adds or removes. A rename or copy names both paths, the
// old one first (from the `rename from` / `copy from` and `... to` lines, else the header's `a/` and `b/` paths):
// moving a rail or a high-risk file out of its folder removes it there, so it is audited like any other change to it.
export function diffStats(diff) {
  const files = [];
  let entry = null;
  let lines = 0;
  for (const raw of diff.split('\n')) {
    const line = raw.replace(/\r$/, '');
    const head = /^diff --git a\/(.+?) b\/(.+)$/.exec(line);
    const moved = entry && !entry.changed && /^(?:rename|copy) (from|to) (.+)$/.exec(line);
    if (head) {
      entry = { file: head[2], from: head[1] === head[2] ? undefined : head[1], changed: 0 };
      files.push(entry);
    } else if (moved) entry[moved[1] === 'from' ? 'from' : 'file'] = moved[2];
    else if (/^[+-]/.test(line) && !/^(\+\+\+|---) /.test(line)) {
      lines++;
      if (entry) entry.changed++;
    }
  }
  return { files: files.flatMap(({ file, from }) => (from && from !== file ? [from, file] : [file])), lines };
}

// How long agy may run before it is cut off (its --print-timeout); the prompt tells the model so it can pace itself.
export const TIMEOUT = '10m';

// agy runs headless, so it cannot ask before a command; it blocks anything its settings don't allow and the
// model then ends with an empty answer. Its settings allow reading files but almost no commands (on 24 Oct 2026,
// only an exact `git status`; Opus was blocked running one), so the material carries what git would show.
// Each file read takes about 20 seconds, and a model that keeps following references never gets to answer.
export const HEADLESS =
  'You are running headless. You can read any file in the repository, but you cannot run any command, ' +
  'not even git: every command is blocked, and a blocked command ends your turn with no answer, ' +
  "so never try one: read files instead (for example, to count a file's lines). " +
  `You have ${TIMEOUT} in total and each file read takes about 20 seconds. Read the material first, then ` +
  'at most 15 other files, choosing the ones that matter most, and leave time to write your answer. ' +
  'An answer that is not finished in time is thrown away.';

export function buildPrompt(text, materialFile) {
  let prompt = `${HEADLESS}\n\n${text.trim()}`;
  if (materialFile) prompt += `\nThe material is in ${materialFile}. Read all of it before answering.\n`;
  return prompt;
}

// Reads one `agy -p ... --output-format json` run (a spawnSync result) and returns the model's answer, or throws why not.
export function parseReply(r) {
  if (r.error)
    throw new Error(
      r.error.code === 'ENOENT' ? 'agy is not installed, and GEMINI_API_KEY is not set for the Gemini API' : r.error.message,
    );
  let out;
  try {
    out = JSON.parse(r.stdout);
  } catch {
    throw new Error(`agy exited ${r.status}: ${(r.stderr || r.stdout || '').trim().split('\n')[0]}`);
  }
  // Past --print-timeout agy returns whatever the model had written so far; never post that as a finished audit.
  // The conversation keeps what the model read, so askModel can resume it for an answer.
  const timedOut =
    /print timeout after (\S+)/i.exec(r.stderr ?? '')?.[1] ??
    (out.finished_reason === 'print_timeout' ? (/after (\S+)/.exec(out.error ?? '')?.[1] ?? 'its limit') : null);
  if (timedOut)
    throw Object.assign(new Error(`the model ran out of time (${timedOut}) before finishing its answer`), {
      conversation: out.conversation_id,
      timedOut: true,
    });
  if (out.status === 'SUCCESS' && out.response?.trim()) return out.response.trim();
  if (out.error) throw new Error(out.error);
  const denied = (out.denied_actions ?? []).map((a) => a.display_name ?? a.action);
  if (denied.length)
    throw Object.assign(
      new Error(`the model gave no answer after trying something it is not allowed to do (${denied.join(', ')})`),
      { conversation: out.conversation_id },
    );
  throw new Error(`the model gave no answer (agy status ${out.status})`);
}

// What a model is told when its conversation is resumed after a refused command.
const REFUSED =
  'Your command was refused: no command can run here, so do not try another. From what you have read, and ' +
  'reading files if you must, write your answer now, in the format the task asked for.';

// What a model is told when its conversation is resumed after it ran out of time.
const LATE =
  'Your time is up: read nothing more and run no command. From what you have already read, write your answer ' +
  'now, in the format the task asked for.';

// How long a resumed run may take. A resume that reads nothing still took about 4 minutes on Flash (5 Nov 2026).
export const RESUME_TIMEOUT = '6m';

const agyArgs = (prompt, model, extra, timeout = TIMEOUT) => [
  '-p',
  prompt,
  '--output-format',
  'json',
  '--model',
  model,
  '--print-timeout',
  timeout,
  ...extra,
];

// Asks one model through `run(args)` (agy, run to the end) and returns its answer, or throws why not; `extra`
// adds flags such as --add-dir. A model can be cut off with no answer though it read everything: by trying a
// command (Opus ended a rail audit on `echo blocked`, 28 Oct), or by running out of time (Flash on a 401-line deep
// review, 5 Nov). Either way its conversation is resumed once, told why, so the reading is not thrown away.
// Where agy is not installed and GEMINI_API_KEY is set, `api` asks the model instead (see geminiApi).
// `meter`, when given, adds up the tokens agy reports for every run (the first and a resume) in meter.tokens.
export function askModel(run, prompt, model, extra = [], api = geminiApi(), meter = null) {
  const counted = (args) => {
    const r = run(args);
    const tokens = replyTokens(r);
    if (meter && tokens !== null) meter.tokens = (meter.tokens ?? 0) + tokens;
    return r;
  };
  const first = counted(agyArgs(prompt, model, extra));
  if (first.error?.code === 'ENOENT' && api) return api(prompt, model);
  try {
    return parseReply(first);
  } catch (err) {
    if (!err.conversation) throw err;
    const resume = [...extra, '--conversation', err.conversation];
    if (err.timedOut) return parseReply(counted(agyArgs(LATE, model, resume, RESUME_TIMEOUT)));
    return parseReply(counted(agyArgs(REFUSED, model, resume)));
  }
}

// The tokens one agy run used (its JSON's usage.total_tokens), or null when it reports none.
export function replyTokens(r) {
  try {
    const n = JSON.parse(r?.stdout ?? '')?.usage?.total_tokens;
    return Number.isFinite(n) ? n : null;
  } catch {
    return null;
  }
}

// agy says when a used-up quota comes back ("Resets in 151h45m8s"); without that, the model is tried again in an hour.
export function resetsAt(message, now) {
  const m = /resets in (?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?/i.exec(message);
  const [h, min, s] = [m?.[1], m?.[2], m?.[3]].map((n) => Number(n ?? 0));
  return new Date(now + (((h * 60 + min) * 60 + s) * 1000 || 3_600_000));
}

// Remembers which models are out of usage and until when, so a review skips them instead of spending about
// 40 seconds finding out again. One file serves every repo on this PC, because the quota is the account's.
export const QUOTA_FILE = path.join(os.tmpdir(), 'agy-quota.json');

export function quotaFile(file = QUOTA_FILE) {
  const read = () => {
    try {
      return JSON.parse(readFileSync(file, 'utf8'));
    } catch {
      return {};
    }
  };
  return {
    outUntil(model, now) {
      const t = Date.parse(read()[model]);
      return t > now ? new Date(t) : null;
    },
    markOut(model, until) {
      // The whole file, then a rename: three repos' reviews share it, so a reader never sees half of one.
      const tmp = `${file}.${process.pid}.tmp`;
      try {
        writeFileSync(tmp, JSON.stringify({ ...read(), [model]: until.toISOString() }, null, 2));
        renameSync(tmp, file);
      } catch {
        // A review never fails because it could not write down a quota.
      }
    },
  };
}

// A used-up quota says so, or says when it resets. A per-minute rate limit can mention a quota too
// ("Quota exceeded for quota metric ... per minute"), so the word alone only means busy.
const USED_UP = /individual quota|resets in/i;
// Not used up, so tried again next time, but this model won't answer now: it is too busy, too slow for the time
// limit, it tried a command (models differ in keeping to "run no command"), or Google has retired it.
const PASS_ON = [
  [/quota|rate.?limit|resource.?exhausted|\b429\b|overloaded|capacity/i, 'was too busy'],
  [/ran out of time/, 'ran out of time'],
  [/handshake did not finish/, 'could not be reached through the proxy tunnel in time'],
  [/ran out of room/, 'ran out of room for its answer'],
  [/not allowed to do/, 'tried a command it may not run'],
  [/not on the Gemini API/, 'is not on the Gemini API'],
  // agy's words for an id it does not have (19 Nov 2026): reached only when `agy models` could not be read.
  [/not recognized as a known model/, 'is no longer offered by agy'],
];

const when = (d) =>
  d.toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const passedOver = (p) => `${modelName(p.model)} ${p.until ? `is out of usage until ${when(p.until)}` : p.why}`;

// Asks each model in turn until one answers, skipping any the store knows is out of usage. Running out of
// usage, or any reason in PASS_ON, moves on to the next model; anything else (agy missing, not signed in)
// would fail the same way on every model, so it is thrown with the model's name in front.
// Returns { model, response, passed, seconds, tokens }: passed lists the models it went past, for the report;
// seconds and tokens (null when agy reported none) cover the whole call, for the ledger. `ask(model, meter)` may add
// tokens to meter.tokens (askModel's meter). A thrown error carries seconds and tokens too.
export function askFirstAvailable(models, ask, store = quotaFile(), now = Date.now) {
  const passed = [];
  const start = now();
  const meter = { tokens: 0 };
  const spent = () => ({ seconds: Math.round((now() - start) / 100) / 10, tokens: meter.tokens || null });
  const fail = (err) => Object.assign(err, spent());
  for (const model of models) {
    const until = store.outUntil(model, now());
    if (until) {
      passed.push({ model, until });
      continue;
    }
    try {
      const response = ask(model, meter);
      return { model, response, passed, ...spent() };
    } catch (err) {
      if (err.stop) throw fail(new Error(`${modelName(model)}: ${err.message}`, { cause: err }));
      const why = PASS_ON.find(([pattern]) => pattern.test(err.message))?.[1];
      if (USED_UP.test(err.message)) {
        const reset = resetsAt(err.message, now());
        store.markOut(model, reset);
        passed.push({ model, until: reset });
      } else if (why) passed.push({ model, why });
      else throw fail(new Error(`${modelName(model)}: ${err.message}`, { cause: err }));
    }
  }
  throw fail(new Error(`no model answered: ${passed.map(passedOver).join('; ')}`));
}

// The quota ledger: one JSON line per review call, from every repo on this PC (the quota is the account's), so the
// burn rate can be read and the thresholds below tuned on data. Fields: repo, pr (or null), sha, mode (full, delta,
// carry or skip), depth, model (or null), passed (ids), seconds, tokens, verdict; callers may add more.
export const LEDGER_FILE = path.join(os.tmpdir(), 'agy-ledger.jsonl');

// Appends one line; a review never fails because it could not write one.
export function appendLedger(entry, file = LEDGER_FILE, now = Date.now) {
  try {
    appendFileSync(file, `${JSON.stringify({ at: new Date(now()).toISOString(), ...entry })}\n`);
  } catch {
    // The ledger is a record, not a gate.
  }
}

// Every line of the ledger, oldest first; a line that is not JSON is skipped, and a missing file reads as empty.
export function readLedger(file = LEDGER_FILE) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  return text.split('\n').flatMap((line) => {
    try {
      return line.trim() ? [JSON.parse(line)] : [];
    } catch {
      return [];
    }
  });
}

// How much of the Gemini week must be left for agy to read a high-risk change: more than this share (owner, 22 Dec
// 2026: "High-risk code while over 40% of the Gemini week is left").
export const GAUGE_FLOOR = 0.4;

// The share of the Gemini week that is left (0 to 1), from agy's own gauge, which costs no tokens; null when it cannot
// be read (agy missing or too old, or its JSON changed). `run` must spawn agy without a shell: Git Bash rewrites
// "/usage" into a path.
export function readGauge(run) {
  try {
    const r = run(['-p', '/usage', '--output-format', 'json']);
    if (r.error || r.status !== 0) return null;
    const groups = JSON.parse(r.stdout).command.data.groups;
    const left = groups.flatMap((g) => g.buckets ?? []).find((b) => b.id === 'gemini-weekly')?.remaining_fraction;
    return Number.isFinite(left) && left >= 0 && left <= 1 ? left : null;
  } catch {
    return null;
  }
}

// Who reads a change beside the reviewer (owner, 22 Dec 2026), as { who, why }. `deep` and `rails` say what the whole
// change touches; `gauge()` is readGauge, called only when it decides.
// - "agy": a rail always, whatever the gauge says; a high-risk change while the gauge is above GAUGE_FLOOR, or cannot
//   be read (a failure then ends in a second review anyway).
// - "second-review": a high-risk change with too little of the week left; a second, fresh reviewer reads it instead.
// - "nobody": Dependabot's updates, and everything else: the reviewer, CI and Sonar decide.
export function whoReads({ deep = false, rails = false, author = '' }, gauge) {
  if (/^dependabot(\[bot\])?$/i.test(author)) return { who: 'nobody', why: 'it is a Dependabot update' };
  if (rails) return { who: 'agy', why: 'it touches a rail' };
  if (!deep) return { who: 'nobody', why: 'it touches no rail and none of the high-risk paths' };
  const left = gauge();
  if (left === null) return { who: 'agy', why: 'it is high-risk, and the Gemini gauge could not be read' };
  const share = `${Math.round(left * 1000) / 10}% of the Gemini week is left`;
  if (left > GAUGE_FLOOR) return { who: 'agy', why: `it is high-risk, and ${share}` };
  return { who: 'second-review', why: `${share}, and agy reads high-risk code only above ${GAUGE_FLOOR * 100}%` };
}

// A pass carried across a small fix (owner, 28 Nov 2026). prior: the earlier review's { verdict, sha }; delta: the
// stats of the changes since. A passing verdict whose delta is under CARRY lines, off the high-risk paths and the
// rails, is reused (carry); a pass or a fix otherwise gets a review of the delta alone (delta); anything else, or no
// earlier review, gets the whole change reviewed again (full).
export const CARRY = 40;
export function carryOver(prior, delta, { deep = false, rails = false, pass = ['merge', 'ship'], fixable = ['fix'] } = {}) {
  if (!prior) return { mode: 'full', why: 'no earlier review to build on' };
  const at = String(prior.sha).slice(0, 8);
  if (pass.includes(prior.verdict) && delta.lines < CARRY && !deep && !rails)
    return { mode: 'carry', why: `carried over from ${at}: the ${delta.lines} lines since touch no high-risk path or rail` };
  if (pass.includes(prior.verdict) || fixable.includes(prior.verdict))
    return { mode: 'delta', why: `only the changes since ${at} (${prior.verdict}) are reviewed` };
  return { mode: 'full', why: `the earlier verdict (${prior.verdict}) is not built on` };
}

// The material's opening for a review of the delta alone: the earlier verdict, its findings, and what to check.
export function deltaPreamble(prior) {
  const at = String(prior.sha).slice(0, 8);
  const list = (title, items = []) => (items.length ? [`${title}:`, ...items.map((i) => `- ${i}`), ''] : []);
  return [
    '# Earlier review',
    '',
    `The change up to commit ${at} was reviewed already; its verdict was ${prior.verdict}.`,
    '',
    ...list('Its blockers', prior.blockers),
    ...list('Its notes', prior.notes),
    `Review only the changes since ${at}, in the diff below: check that they fix the earlier blockers and add no new problem. The rest was reviewed then.`,
    '',
  ].join('\n');
}

// One line for the report: which model answered, how deep a review it was and why, and whom it stood in for.
export function byLine({ model, depth, why, passed = [] }) {
  return [`${modelName(model)}, a ${depth} review because ${why}.`, ...passed.map((p) => `${passedOver(p)}.`)].join(
    ' ',
  );
}
