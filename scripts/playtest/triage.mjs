#!/usr/bin/env node
// Triage of a finished round: one `claude -p` on the owner's subscription,
// run in the repo with Read, Grep and Glob only, groups what the testers
// complained about, checks each group against the code and the logged game
// state, and sorts it: real, by-design or tester-limit.
//
//   node scripts/playtest/triage.mjs <roundDir> [--model opus] [--timeout-min 20]
//   (or run.mjs --triage, after the round)
//
// The agent never counts. Every complaint gets an id here (t2.n14 for a note,
// t2.stuck.0 for a debrief answer); the agent groups ids, and this file works
// out how many runs each group came from, and its evidence (tester, step, shot).
// Output, in the round folder: dossier.json (what the agent was given),
// triage-transcript.jsonl, findings.json and findings.md. A round played with
// --plant gets the plant's recall too (plants.mjs); the agent is never told.

import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { plantRecall } from './plants.mjs';
import { log, parseDebrief } from './session.mjs';
import { runClaude } from './runners/claudeCli.mjs';

const repo = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

export const VERDICTS = ['real', 'by-design', 'tester-limit'];
const DEBRIEF_LISTS = ['confusing', 'stuck', 'frustrating'];
const DEBRIEF_TEXTS = ['one_change', 'keep_playing_why'];
const TOOLS = 'Read,Grep,Glob';

const clip = (s, n) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

function readJson(file) {
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null;
}

function readJsonl(file) {
  if (!existsSync(file)) return [];
  return readFileSync(file, 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}

/** The logged state an agent needs to check a complaint, without the noise. */
function brief(t) {
  if (!t) return null;
  if (!t.inGame) return { inGame: false, screen: t.screen ?? null };
  return {
    inGame: true,
    screen: t.screen ?? null,
    floor: t.floor,
    turn: t.turn,
    hp: t.hp,
    maxHp: t.maxHp,
    level: t.level,
    gold: t.gold,
    status: t.status ?? null,
    lastMessages: (t.lastMessages ?? []).slice(-3),
  };
}

/** The input a note was written beside: the logged action of that step that is not itself a note. */
function actionAt(actions, step) {
  const a = actions.find((x) => x.step === step && x.tool !== 'note' && x.tool !== 'stall-stop');
  if (!a) return null;
  return { tool: a.tool, args: a.args ?? undefined, shot: a.shot ?? null, truth: brief(a.truth) };
}

/**
 * Read a round folder: round.json, and each tester folder holding a
 * summary.json (with its signals.json and actions.jsonl).
 */
export function loadRound(roundDir) {
  const round = readJson(join(roundDir, 'round.json'));
  if (!round) throw new Error(`no round.json in ${roundDir}`);
  const testers = readdirSync(roundDir, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(roundDir, d.name, 'summary.json')))
    .map((d) => d.name)
    .sort()
    .map((name) => ({
      name,
      summary: readJson(join(roundDir, name, 'summary.json')),
      signals: readJson(join(roundDir, name, 'signals.json')),
      actions: readJsonl(join(roundDir, name, 'actions.jsonl')),
    }));
  return { round, testers };
}

/**
 * What the agent reads: per tester, its run in numbers and each complaint
 * with an id; and what the round's runs agree on. Pure, so tests build it
 * from fixtures.
 */
export function buildDossier({ round, testers }) {
  const out = [];
  testers.forEach((t, i) => {
    const id = `t${i + 1}`;
    const s = t.summary ?? {};
    const d = s.debrief ?? {};
    const complaints = [];
    for (const n of s.notes ?? []) {
      complaints.push({ id: `${id}.n${n.step}`, kind: 'note', step: n.step, text: clip(n.text, 400), at: actionAt(t.actions, n.step) });
    }
    for (const key of DEBRIEF_LISTS) {
      (Array.isArray(d[key]) ? d[key] : []).forEach((text, k) => complaints.push({ id: `${id}.${key}.${k}`, kind: key, text: clip(text, 400) }));
    }
    for (const key of DEBRIEF_TEXTS) {
      if (d[key]) complaints.push({ id: `${id}.${key}`, kind: key, text: clip(d[key], 400) });
    }
    if (s.quitReason) complaints.push({ id: `${id}.quit`, kind: 'quit', text: clip(s.quitReason, 400) });
    out.push({
      id,
      folder: t.name,
      model: s.model ?? null,
      persona: s.persona ?? null,
      ended: s.ended ?? null,
      keepPlaying: d.keep_playing ?? null,
      rating: d.rating ?? null,
      understood: d.what_the_game_is ? clip(d.what_the_game_is, 300) : null,
      arc: t.signals?.arc ?? s.arc ?? null,
      stalls: (t.signals?.stalls ?? []).slice(0, 8),
      noEffect: (t.signals?.noEffect ?? []).slice(0, 8),
      perception: t.signals?.perception ?? null,
      lastState: brief(s.lastTruth),
      complaints,
    });
  });
  return { runs: out.length, arc: round.arc ?? null, agreement: round.agreement ?? null, testers: out };
}

export const FINDINGS_SCHEMA = {
  type: 'object',
  required: ['findings'],
  additionalProperties: false,
  properties: {
    findings: {
      type: 'array',
      items: {
        type: 'object',
        required: ['title', 'sources', 'verdict', 'backedBySignals', 'signals', 'explanation', 'code'],
        additionalProperties: false,
        properties: {
          title: { type: 'string', description: 'the problem, in a player’s terms, one line' },
          sources: { type: 'array', items: { type: 'string' }, description: 'complaint ids from the dossier' },
          verdict: { enum: VERDICTS },
          backedBySignals: { type: 'boolean' },
          signals: { type: 'string', description: 'which logged signals back it or contradict it; empty when none bear on it' },
          explanation: { type: 'string', description: 'what the code and the logged state show, two or three sentences' },
          code: {
            type: 'array',
            items: {
              type: 'object',
              required: ['path', 'why'],
              additionalProperties: false,
              properties: { path: { type: 'string' }, line: { type: 'integer' }, why: { type: 'string' } },
            },
          },
        },
      },
    },
  },
};

export const TRIAGE_SYSTEM = [
  'You triage the results of an AI playtest of this repository’s game. You can read the repository, and nothing else.',
  'The dossier holds each tester’s run: complaints with ids (their notes while playing, the debrief’s confusing, stuck',
  'and frustrating answers, why they quit), and what the harness logged without their words: the milestones they reached',
  '(arc), stalls (inputs in a row that changed nothing), inputs that did nothing, and the perception check (what they said',
  'about where they stopped against the logged state). A note’s "at" is the input it was written beside and the logged',
  'state after it.',
  '',
  'Do this:',
  '1. Group complaints that describe the same problem, across testers. A complaint about nothing wrong (praise, a plan,',
  '   a narration of play) belongs to no group. Groups of one are fine.',
  '2. Check each group against the code under src/ (the game) and the logged state. Find what the player saw and why.',
  '3. Give each group a verdict:',
  '   - real: the game has a problem a player would meet; the code shows it.',
  '   - by-design: the game does what it means to, and the complaint is about that choice (a hard rule, a slow start).',
  '   - tester-limit: the game showed it and the tester missed it, or the tester misread the screen (the perception',
  '     check and the logged state show this), or it comes from playing through a tool rather than as a person.',
  '4. Say whether the logged signals back the group (a stall or no-effect input where the complaint is, a misread field)',
  '   and name them; and cite the code that settles it, as path and line.',
  'Cite only ids that are in the dossier. Do not count runs; the harness does that from the ids.',
].join('\n');

export function triagePrompt(dossier) {
  return ['Here is the round’s dossier, as JSON. Triage it as your instructions say.', '', JSON.stringify(dossier, null, 1)].join('\n');
}

/** The `claude` arguments for the triage call: the repo, read-only, no hooks or MCP, a JSON answer. */
export function triageArgs({ model, maxTurns = 60 }) {
  return [
    '-p',
    '--model', model,
    '--append-system-prompt', TRIAGE_SYSTEM,
    '--tools', TOOLS,
    '--allowedTools', TOOLS,
    '--permission-mode', 'dontAsk',
    '--strict-mcp-config',
    '--disable-slash-commands',
    '--setting-sources', 'project,local',
    '--settings', JSON.stringify({ disableAllHooks: true, autoMemoryEnabled: false }),
    '--json-schema', JSON.stringify(FINDINGS_SCHEMA),
    '--max-turns', String(maxTurns),
    '--output-format', 'stream-json',
    '--verbose',
  ];
}

/** Each complaint id in the dossier, with its tester and where it was logged. */
function complaintIndex(dossier) {
  const index = new Map();
  for (const t of dossier.testers) {
    for (const c of t.complaints) {
      index.set(c.id, { source: c.id, tester: t.folder, kind: c.kind, step: c.step ?? null, shot: c.at?.shot ?? null, text: c.text });
    }
  }
  return index;
}

/**
 * The agent's groups, checked and counted: unknown ids dropped (and named in
 * warnings), runs counted from the testers behind the ids, ranked by runs, then
 * by whether signals back it, then real before the rest.
 */
export function normalizeFindings(answer, dossier) {
  const index = complaintIndex(dossier);
  const warnings = [];
  const findings = [];
  for (const f of Array.isArray(answer?.findings) ? answer.findings : []) {
    const known = [...new Set(f.sources ?? [])].filter((id) => {
      if (index.has(id)) return true;
      warnings.push(`"${clip(f.title, 60)}": unknown complaint id ${id}`);
      return false;
    });
    if (!known.length) {
      warnings.push(`"${clip(f.title, 60)}": dropped, no known complaint ids`);
      continue;
    }
    const verdict = VERDICTS.includes(f.verdict) ? f.verdict : null;
    if (!verdict) warnings.push(`"${clip(f.title, 60)}": unknown verdict ${f.verdict}`);
    const evidence = known.map((id) => index.get(id));
    const testers = [...new Set(evidence.map((e) => e.tester))];
    findings.push({
      title: String(f.title ?? ''),
      verdict,
      runs: testers.length,
      of: dossier.runs,
      testers,
      backedBySignals: f.backedBySignals === true,
      signals: String(f.signals ?? ''),
      explanation: String(f.explanation ?? ''),
      code: (Array.isArray(f.code) ? f.code : []).map((c) => ({ path: String(c.path), line: c.line ?? null, why: String(c.why ?? '') })),
      evidence,
    });
  }
  const rank = (f) => [-f.runs, f.backedBySignals ? 0 : 1, f.verdict === 'real' ? 0 : 1];
  findings.sort((a, b) => {
    const ra = rank(a);
    const rb = rank(b);
    for (let i = 0; i < ra.length; i++) if (ra[i] !== rb[i]) return ra[i] - rb[i];
    return 0;
  });
  findings.forEach((f, i) => (f.id = `F${i + 1}`));
  const cited = new Set(findings.flatMap((f) => f.evidence.map((e) => e.source)));
  return { runs: dossier.runs, findings, ungrouped: [...index.keys()].filter((id) => !cited.has(id)).length, warnings };
}

/** A table cell: backslashes first, so an escaped pipe can't be undone by the text before it. */
export const cell = (s) =>
  String(s ?? '')
    .replaceAll('\\', String.raw`\\`)
    .replaceAll('|', String.raw`\|`)
    .replace(/\r?\n/g, ' ');
const verdictOf = (f) => f.verdict ?? '?';
const codeRef = (c) => (c.line ? `${c.path}:${c.line}` : c.path);

function evidenceLine(e) {
  const at = e.step === null ? e.kind : `step ${e.step}`;
  return `- ${[e.tester, at, e.shot].filter(Boolean).join(', ')}: "${e.text}"`;
}

function tableLines(findings) {
  if (!findings.length) return [];
  const rows = findings.map((f) => `| ${f.id} | ${cell(f.title)} | ${verdictOf(f)} | ${f.runs} of ${f.of} | ${f.backedBySignals ? 'yes' : 'no'} |`);
  return ['| # | Finding | Verdict | Runs | Signals back it |', '|---|---|---|---|---|', ...rows, ''];
}

function findingLines(f) {
  const lines = [`## ${f.id}. ${f.title}`, '', `**${verdictOf(f)}**, ${f.runs} of ${f.of} runs (${f.testers.join(', ')}).`, ''];
  if (f.explanation) lines.push(f.explanation, '');
  if (f.signals) lines.push(`Signals: ${f.signals}`, '');
  lines.push('Evidence:', ...f.evidence.map(evidenceLine));
  if (f.code.length) lines.push('', 'Code:', ...f.code.map((c) => `- \`${codeRef(c)}\`: ${c.why}`));
  lines.push('');
  return lines;
}

function plantLines(p) {
  const found = p.found ? `found, in ${p.inFindings.join(', ')}` : 'not found by triage';
  const lines = [`- **${p.id}** (${p.about}): ${found}; raised in ${p.raised.runs} of ${p.raised.of} runs' own words.`];
  if (p.misread) lines.push(`  - ${p.misread.field} misread in ${p.misread.wrong} of ${p.misread.answered} perception answers.`);
  if (p.planted === 0) lines.push('  - planted: 0 changes, so the plant never reached the page: check its target in plants.mjs.');
  return lines;
}

/** findings.md: a ranked table, then each finding with its evidence and code. */
export function findingsMarkdown(result, { round = '', model = '' } = {}) {
  const title = round ? `# Playtest findings: ${round}` : '# Playtest findings';
  const by = model ? `, triaged by ${model}` : '';
  const lines = [title, '', `${result.findings.length} findings from ${result.runs} runs${by}; ${result.ungrouped} complaints in no group.`, ''];
  lines.push(...tableLines(result.findings));
  for (const f of result.findings) lines.push(...findingLines(f));
  if (result.plants?.length) lines.push('## Planted problems', '', ...result.plants.flatMap(plantLines), '');
  if (result.warnings.length) lines.push('## Warnings', '', ...result.warnings.map((w) => `- ${w}`), '');
  return lines.join('\n');
}

/** The agent's JSON answer: the structured output when the CLI gives one, else the JSON in its last text. */
export function triageAnswer(run) {
  const r = run?.result ?? {};
  if (r.structured_output && typeof r.structured_output === 'object') return r.structured_output;
  return parseDebrief(typeof r.result === 'string' && r.result ? r.result : run?.lastText);
}

/** The plants a round's testers played with, and the most changes each made on any page. */
export function roundPlants(testers) {
  const byId = new Map();
  for (const t of testers) {
    const p = t.summary?.plant;
    if (p?.id) byId.set(p.id, Math.max(byId.get(p.id) ?? 0, p.planted ?? 0));
  }
  return [...byId].map(([id, planted]) => ({ id, planted }));
}

/** Triage a round folder; writes dossier.json, findings.json and findings.md there. */
export async function triageRound(roundDir, { model = 'opus', timeoutMin = 20 } = {}) {
  const loaded = loadRound(roundDir);
  const dossier = buildDossier(loaded);
  writeFileSync(join(roundDir, 'dossier.json'), JSON.stringify(dossier, null, 2));
  const complaints = dossier.testers.reduce((n, t) => n + t.complaints.length, 0);
  log(`triage: ${complaints} complaints from ${dossier.runs} runs, ${model}`);
  const run = await runClaude({
    args: triageArgs({ model }),
    prompt: triagePrompt(dossier),
    cwd: repo,
    transcript: join(roundDir, 'triage-transcript.jsonl'),
    timeoutMs: timeoutMin * 60_000,
    checkIsolation: false,
  });
  const answer = triageAnswer(run);
  if (!answer) {
    const why = String(run.killed ?? run.result?.subtype ?? `exit ${run.code}`);
    throw new Error(`triage gave no JSON answer (${why}); see triage-transcript.jsonl`);
  }
  const result = { model, ...normalizeFindings(answer, dossier), costUsd: run.result?.total_cost_usd ?? null };
  result.plants = roundPlants(loaded.testers).map(({ id, planted }) => plantRecall(id, dossier, result.findings, { planted }));
  writeFileSync(join(roundDir, 'findings.json'), JSON.stringify(result, null, 2));
  writeFileSync(join(roundDir, 'findings.md'), findingsMarkdown(result, { round: basename(roundDir), model }));
  log(`triage done: ${result.findings.length} findings, ${result.warnings.length} warnings: ${join(roundDir, 'findings.md')}`);
  return result;
}

const TRIAGE_USAGE = 'usage: triage.mjs <roundDir> [--model opus] [--timeout-min 20]';

function setTriageFlag(opts, flag, v) {
  if (v === undefined || v.startsWith('--')) throw new Error(`${flag} needs a value`);
  if (flag === '--model') opts.model = v;
  else if (/^\d+$/.test(v) && Number(v) > 0) opts.timeoutMin = Number(v);
  else throw new Error(`--timeout-min must be a whole number above 0 (got "${v}")`);
}

export function parseTriageArgs(argv) {
  const opts = { roundDir: null, model: 'opus', timeoutMin: 20 };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--model' || a === '--timeout-min') setTriageFlag(opts, a, argv[++i]);
    else if (a.startsWith('--')) throw new Error(`Unknown argument: ${a}`);
    else if (opts.roundDir) throw new Error(`One round folder only (got "${opts.roundDir}" and "${a}")`);
    else opts.roundDir = a;
  }
  if (!opts.roundDir) throw new Error(TRIAGE_USAGE);
  return opts;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    const { roundDir, ...opts } = parseTriageArgs(process.argv.slice(2));
    await triageRound(resolve(roundDir), opts);
  } catch (err) {
    process.stderr.write(`${err?.stack ?? err}\n`);
    process.exit(1);
  }
}
