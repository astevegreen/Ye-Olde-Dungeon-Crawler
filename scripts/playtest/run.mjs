#!/usr/bin/env node
// AI playtest round: testers, each a model x persona, play the built game
// through scripts/playtest/gameServer.mjs and nothing else.
//
//   npm run build
//   node scripts/playtest/run.mjs [--models haiku,sonnet,opus] [--personas newcomer,veteran]
//                                 [--turns 120] [--concurrency 3] [--timeout-min 60] [--probe-only]
//                                 [--img-width 960]       (the tester's screenshot width; 1366 = full size)
//                                 [--runner claude-cli]   (for models given without a prefix; human: the owner plays, see below)
//                                 [--keep-screenshots 6]  (API runners: screenshots kept in context; 0 = all)
//                                 [--probe-model sonnet]  (the isolation probe's model)
//                                 [--stall-limit 25]      (end a session after this many inputs in a row change nothing; 0 = never)
//                                 [--repeat 1]            (plays of each model x persona; agreement needs 2 or more)
//                                 [--triage] [--triage-model opus] (group and check the complaints after the round: triage.mjs)
//                                 [--plant <id>]          (a known problem put into the page: plants.mjs; triage reports its recall)
//                                 [--compare <roundDir>]  (an earlier round: compare.md sets this one beside it, compare.mjs)
//                                 [--start dungeon]       (a fresh hero on floor 1, past the prologue: page.mjs startInDungeon; default title)
//                                 [--goal "<text>"]       (added to the play prompt as the friend's ask, e.g. how deep to get)
//
// A model is run by claude-cli unless prefixed: claude:haiku, anthropic:<model>,
// openai:<model>, gemini:<model>.
//  - claude-cli (runners/claudeCli.mjs): `claude -p` on the owner's
//    subscription, sandboxed and probed for leaks before the round.
//  - anthropic-api, openai-api, gemini-api (runners/apiRunner.mjs): the
//    provider's HTTP API with ANTHROPIC_API_KEY, OPENAI_API_KEY (OPENAI_BASE_URL
//    for OpenRouter or a local server) or GEMINI_API_KEY; isolated by
//    construction, so a round with no claude-cli job skips the probe.
//  - human (runners/human.mjs): --runner human opens the game in a window for
//    the owner to play; the same signals are logged, as a baseline. Models and
//    personas don't apply; closing the window ends the run.
// Output: .prompts/playtest/<stamp>/: per tester summary.json and signals.json
// (scripts/playtest/signals.mjs), round.json with the round's arc and what the
// runs agree on, and with --triage findings.md (scripts/playtest/triage.mjs).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DEFAULT_IMG_WIDTH, MIN_IMG_WIDTH, VIEWPORT } from './coords.mjs';
import { PERSONAS, systemPrompt } from './personas.mjs';
import { log } from './session.mjs';
import { comparePerception, computeSignals, roundAgreement, roundArc } from './signals.mjs';
import { apiKeyEnv, playApi } from './runners/apiRunner.mjs';
import { playClaudeCli, verifyIsolation } from './runners/claudeCli.mjs';
import { playHuman } from './runners/human.mjs';
import { getPlant } from './plants.mjs';
import { triageRound } from './triage.mjs';
import { compareRoundDirs } from './compare.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

export const RUNNERS = ['claude-cli', 'anthropic-api', 'openai-api', 'gemini-api', 'human'];
/** Where a tester begins: the title screen, or a fresh hero on floor 1 (page.mjs startInDungeon). */
export const STARTS = ['title', 'dungeon'];
const PREFIXES = { claude: 'claude-cli', anthropic: 'anthropic-api', openai: 'openai-api', gemini: 'gemini-api' };
for (const r of RUNNERS) PREFIXES[r] = r;

/**
 * Which runner plays a model: a known prefix before the first ":" picks it,
 * anything else is the whole model name (OpenRouter names hold colons too).
 */
export function parseModel(spec, defaultRunner = 'claude-cli') {
  const s = String(spec);
  const colon = s.indexOf(':');
  const runner = colon > 0 ? PREFIXES[s.slice(0, colon)] : undefined;
  if (runner) {
    const model = s.slice(colon + 1);
    if (!model) throw new Error(`No model after the prefix in "${s}"`);
    return { runner, model };
  }
  return { runner: defaultRunner, model: s };
}

const NUMBER_FLAGS = {
  '--turns': ['turns', 1],
  '--concurrency': ['concurrency', 1],
  '--timeout-min': ['timeoutMin', 1],
  '--img-width': ['imgWidth', 1],
  '--keep-screenshots': ['keepScreenshots', 0],
  '--stall-limit': ['stallLimit', 0],
  '--repeat': ['repeat', 1],
};

function parseCount(flag, raw) {
  const [, min] = NUMBER_FLAGS[flag];
  const n = Number(raw);
  if (!/^\d+$/.test(raw.trim()) || !Number.isSafeInteger(n) || n < min) {
    throw new Error(`${flag} must be a whole number${min ? ' above 0' : ', 0 or more'} (got "${raw}")`);
  }
  return n;
}

const toList = (v) => v.split(',').map((s) => s.trim()).filter(Boolean);
const VALUE_FLAGS = {
  '--models': (o, v) => (o.models = toList(v)),
  '--personas': (o, v) => (o.personas = toList(v)),
  '--runner': (o, v) => (o.runner = v),
  '--probe-model': (o, v) => (o.probeModel = v),
  '--triage-model': (o, v) => (o.triageModel = v),
  '--plant': (o, v) => (o.plant = v),
  '--start': (o, v) => (o.start = v),
  '--goal': (o, v) => (o.goal = v),
  '--compare': (o, v) => (o.compare = v),
};

function validate(opts) {
  if (!RUNNERS.includes(opts.runner)) throw new Error(`Unknown runner: ${opts.runner} (have: ${RUNNERS.join(', ')})`);
  if (!opts.models.length) throw new Error('--models needs at least one model');
  if (opts.plant) getPlant(opts.plant);
  if (!STARTS.includes(opts.start)) throw new Error(`Unknown start: ${opts.start} (have: ${STARTS.join(', ')})`);
  if (opts.compare && !existsSync(join(opts.compare, 'round.json'))) throw new Error(`--compare: no round.json in ${opts.compare}`);
  if (opts.runner === 'human') return;
  for (const p of opts.personas) if (!PERSONAS[p]) throw new Error(`Unknown persona: ${p}`);
  if (opts.imgWidth < MIN_IMG_WIDTH || opts.imgWidth > VIEWPORT.width) {
    throw new Error(`--img-width must be a whole number from ${MIN_IMG_WIDTH} to ${VIEWPORT.width}`);
  }
}

export function parseArgs(argv) {
  const opts = {
    models: ['haiku', 'sonnet', 'opus'],
    personas: Object.keys(PERSONAS),
    runner: 'claude-cli',
    turns: 120,
    concurrency: 3,
    timeoutMin: 60,
    probeOnly: false,
    imgWidth: DEFAULT_IMG_WIDTH,
    keepScreenshots: 6,
    stallLimit: 25,
    repeat: 1,
    probeModel: null,
    triage: false,
    triageModel: 'opus',
    plant: null,
    compare: null,
    start: 'title',
    goal: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--probe-only' || a === '--triage') {
      opts[a === '--triage' ? 'triage' : 'probeOnly'] = true;
      continue;
    }
    if (!(a in NUMBER_FLAGS) && !(a in VALUE_FLAGS)) throw new Error(`Unknown argument: ${a}`);
    const v = argv[i + 1];
    if (v === undefined || String(v).startsWith('--')) throw new Error(`${a} needs a value`);
    i++;
    if (a in NUMBER_FLAGS) opts[NUMBER_FLAGS[a][0]] = parseCount(a, String(v));
    else VALUE_FLAGS[a](opts, String(v));
  }
  validate(opts);
  if (opts.runner === 'human') {
    // One player, the owner; a model or persona would mean nothing here.
    Object.assign(opts, { models: ['owner'], personas: ['owner'], concurrency: 1, jobs: [{ runner: 'human', model: 'owner' }] });
    return opts;
  }
  opts.jobs = opts.models.map((m) => parseModel(m, opts.runner));
  return opts;
}

/**
 * The tester's folder name: the bare model for claude-cli, as before; the runner
 * too otherwise; and which play it is when each is played more than once.
 */
export function jobName({ runner, model }, persona, play = 1, repeat = 1) {
  const who = runner === 'claude-cli' ? model : `${runner.replace(/-api$/, '')}-${model}`;
  const base = runner === 'human' ? 'owner' : `${who.replace(/[^\w.-]+/g, '-')}-${persona}`;
  return repeat > 1 ? `${base}-r${play}` : base;
}

function readJsonl(file) {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}

function playByHand({ name, dir, gameUrl, opts }) {
  log(`${name}: the game is open in a window; play as you would, and close the window to stop (time limit ${opts.timeoutMin} min)`);
  return playHuman({ dir, gameUrl, opts });
}

async function playModel({ name, dir, gameUrl, job, persona, opts }) {
  const system = systemPrompt(persona);
  const systemPromptFile = join(dir, 'system-prompt.txt');
  writeFileSync(systemPromptFile, system);
  log(`${name}: playing (up to ${opts.turns} turns, ${job.runner})`);
  return job.runner === 'claude-cli'
    ? playClaudeCli({ dir, gameUrl, model: job.model, systemPromptFile, opts })
    : playApi({ runner: job.runner, dir, gameUrl, model: job.model, system, opts });
}

async function playOne({ roundDir, gameUrl, job, persona, play, opts }) {
  const name = jobName(job, persona, play, opts.repeat);
  const dir = join(roundDir, name);
  mkdirSync(dir, { recursive: true });
  const started = Date.now();
  const result = job.runner === 'human' ? await playByHand({ name, dir, gameUrl, opts }) : await playModel({ name, dir, gameUrl, job, persona, opts });

  const actions = readJsonl(join(dir, 'actions.jsonl'));
  const quitEntry = actions.find((a) => a.tool === 'quit');
  const stalled = actions.some((a) => a.tool === 'stall-stop');
  const lastTruth = [...actions].reverse().find((a) => a.truth?.inGame !== undefined)?.truth ?? null;
  const planted = Math.max(0, ...actions.map((a) => a.truth?.planted ?? 0));
  let ended = result.ended;
  if (quitEntry) ended = 'quit';
  else if (stalled) ended = 'stalled';
  const signals = computeSignals(actions, { ended });
  signals.perception = comparePerception(result.debrief?.where_i_stopped, lastTruth);
  writeFileSync(join(dir, 'signals.json'), JSON.stringify(signals, null, 2));
  const summary = {
    model: job.model,
    runner: job.runner,
    persona,
    play,
    plant: opts.plant ? { id: opts.plant, planted } : undefined,
    start: opts.start === 'title' ? undefined : opts.start,
    goal: opts.goal ?? undefined,
    imgWidth: opts.imgWidth,
    keepScreenshots: job.runner.endsWith('-api') ? opts.keepScreenshots : undefined,
    minutes: Math.round((Date.now() - started) / 6000) / 10,
    ended,
    quitReason: quitEntry?.reason ?? null,
    isolation: result.isolation,
    turns: result.turns,
    estCostUsd: result.estCostUsd,
    usage: result.usage,
    actions: actions.filter((a) => a.shot).length,
    notes: actions.filter((a) => a.tool === 'note').map((a) => ({ step: a.step, text: a.text })),
    lastTruth,
    arc: signals.arc,
    stalls: signals.stalls.length,
    noEffectShare: signals.noEffectShare,
    perception: signals.perception ? `${signals.perception.correct}/${signals.perception.answered}` : null,
    debrief: result.debrief,
    debriefRaw: result.debrief ? undefined : result.debriefRaw,
    stderr: result.stderr,
  };
  writeFileSync(join(dir, 'summary.json'), JSON.stringify(summary, null, 2));
  log(`${name}: done (${summary.ended}, ${summary.actions} actions, ${summary.notes.length} notes)`);
  return { summary, signals };
}

async function pool(items, size, fn) {
  const results = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.max(1, size) }, async () => {
      while (next < items.length) {
        const i = next++;
        results[i] = await fn(items[i]);
      }
    }),
  );
  return results;
}

async function main() {
  const argv = process.argv.slice(2);
  const opts = parseArgs(argv);
  const cliJobs = opts.jobs.filter((j) => j.runner === 'claude-cli');
  for (const runner of new Set(opts.jobs.map((j) => j.runner))) {
    const env = apiKeyEnv(runner);
    if (env && !process.env[env]) throw new Error(`${runner} needs ${env} in the environment`);
  }
  const html = join(repo, 'dist', 'index.html');
  if (!existsSync(html)) throw new Error('dist/index.html is missing: run `npm run build` first');
  const gameUrl = pathToFileURL(html).href;
  const stamp = new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19);
  const roundDir = join(repo, '.prompts', 'playtest', stamp);
  mkdirSync(roundDir, { recursive: true });
  log(`round ${roundDir}`);
  if (opts.plant) log(`plant: ${opts.plant}: ${getPlant(opts.plant).about}`);
  if (opts.start !== 'title') log(`start: ${opts.start}`);
  if (opts.goal) log(`goal: ${opts.goal}`);

  if (cliJobs.length) {
    const probeModel = opts.probeModel ?? cliJobs[0].model;
    const { ok, disabledPlugins } = await verifyIsolation(roundDir, gameUrl, probeModel);
    if (!ok) {
      process.exitCode = 1;
      return;
    }
    opts.disabledPlugins = disabledPlugins;
    if (argv.includes('--keep-screenshots')) log('--keep-screenshots applies to API runners; claude -p manages its own context');
  } else {
    log('probe: skipped (no claude-cli tester; API testers are isolated by construction, and the owner needs no probe)');
  }
  if (opts.probeOnly) return;

  const plays = Array.from({ length: opts.repeat }, (_, i) => i + 1);
  const work = opts.jobs.flatMap((job) => opts.personas.flatMap((persona) => plays.map((play) => ({ job, persona, play }))));
  const results = await pool(work, opts.concurrency, ({ job, persona, play }) =>
    playOne({ roundDir, gameUrl, job, persona, play, opts }).catch((err) => ({
      summary: { model: job.model, runner: job.runner, persona, play, ended: `harness error: ${err?.message ?? err}` },
      signals: null,
    })),
  );
  const summaries = results.map((r) => r.summary);
  const arc = roundArc(results.map((r) => r.signals));
  const played = results.filter((r) => r.signals).map((r) => ({ ...r.signals, debrief: r.summary.debrief }));
  const agreement = roundAgreement(played);
  writeFileSync(join(roundDir, 'round.json'), JSON.stringify({ opts, arc, agreement, summaries }, null, 2));
  log(`round done: ${join(roundDir, 'round.json')}`);
  await afterRound(roundDir, opts);
}

/** Triage the round, then set it beside an earlier one; either failing leaves the round as it is. */
async function afterRound(roundDir, opts) {
  if (opts.triage) {
    await triageRound(roundDir, { model: opts.triageModel, timeoutMin: opts.timeoutMin }).catch((err) => {
      log(`triage failed: ${err?.message ?? err} (rerun: node scripts/playtest/triage.mjs ${roundDir})`);
      process.exitCode = 1;
    });
  }
  if (opts.compare) {
    try {
      compareRoundDirs(roundDir, resolve(opts.compare));
      log(`compared with ${opts.compare}: ${join(roundDir, 'compare.md')}`);
    } catch (err) {
      log(`compare failed: ${err?.message ?? err} (rerun: node scripts/playtest/compare.mjs ${roundDir} ${opts.compare})`);
      process.exitCode = 1;
    }
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    await main();
  } catch (err) {
    process.stderr.write(`${err?.stack ?? err}\n`);
    process.exit(1);
  }
}
