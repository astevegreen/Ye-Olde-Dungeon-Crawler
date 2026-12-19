#!/usr/bin/env node
// Before and after: set a round beside an earlier one, so a fix shows up as a
// change in how far testers got, where they stalled and what they raised.
//
//   node scripts/playtest/compare.mjs <roundDir> <earlierRoundDir>
//   (or run.mjs --compare <earlierRoundDir>, after the round and its triage)
//
// Reads each round's round.json (arc, agreement) and, when triage ran,
// findings.json; writes compare.md and compare.json into the first round.
// Findings are matched across rounds by the words of their titles and the
// files their code cites: two triage runs word the same problem differently,
// so a match is a pointer to check, not proof.

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const readJson = (file) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null);

/** round.json and findings.json (null when triage never ran) of a round folder. */
export function loadForCompare(roundDir) {
  const round = readJson(join(roundDir, 'round.json'));
  if (!round) throw new Error(`no round.json in ${roundDir}`);
  return { name: basename(roundDir), round, findings: readJson(join(roundDir, 'findings.json')) };
}

const rate = (r) => (r && r.of ? r.testers / r.of : null);
function reachCell(r) {
  if (!r) return '–';
  const at = r.medianStep === null ? '' : ' (step ' + r.medianStep + ')';
  return `${r.testers}/${r.of}${at}`;
}

function delta(now, before) {
  if (now === null || before === null) return '–';
  const d = Math.round((now - before) * 100);
  if (d === 0) return '=';
  return d > 0 ? `+${d} pts` : `${d} pts`;
}

/** Each milestone's reach rate in both rounds, and its change. */
export function compareArc(now, before) {
  const names = [...new Set([...Object.keys(before?.reached ?? {}), ...Object.keys(now?.reached ?? {})])];
  return names.map((name) => {
    const a = before?.reached?.[name] ?? null;
    const b = now?.reached?.[name] ?? null;
    return { milestone: name, before: a, now: b, change: delta(rate(b), rate(a)) };
  });
}

/** Shared no-effect inputs and stall screens: how many runs hit each, before and now. */
export function compareAgreement(now, before) {
  const side = (agreement, list, key) => new Map((agreement?.[list] ?? []).map((x) => [x[key], x.runs]));
  const rows = (list, key) => {
    const a = side(before, list, key);
    const b = side(now, list, key);
    return [...new Set([...a.keys(), ...b.keys()])].map((k) => ({
      [key]: k,
      before: a.has(k) ? `${a.get(k)}/${before?.runs ?? '?'}` : '–',
      now: b.has(k) ? `${b.get(k)}/${now?.runs ?? '?'}` : '–',
    }));
  };
  return { noEffect: rows('noEffect', 'input'), stallScreens: rows('stallScreens', 'screen') };
}

const STOP = new Set(
  'a an and are as at be by does for from game has in into is it its never no not nothing of on one only or player says so the then this to was what when with yet'.split(' '),
);
const stem = (w) => w.replace(/(ing|ed|es|s)$/, '');
const words = (s) => new Set((String(s ?? '').toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((w) => w.length > 2 && !STOP.has(w)).map(stem));
const files = (f) => new Set((f.code ?? []).map((c) => c.path));

function shared(a, b) {
  let n = 0;
  for (const x of a) if (b.has(x)) n++;
  return n;
}
/** Shared words over the shorter title's: a terse title inside a long one still matches. */
const titleOverlap = (a, b) => (a.size && b.size ? shared(a, b) / Math.min(a.size, b.size) : 0);
/** Shared words over all words of title and explanation together. */
const textOverlap = (a, b) => (a.size + b.size ? shared(a, b) / (a.size + b.size - shared(a, b)) : 0);

// Tuned on two triage runs of the same build: the pairs a reader would call
// the same problem scored 0.64 to 1.28, the closest different ones 0.42.
export const MATCH = { threshold: 0.55, sameFileBonus: 0.1 };

/** How alike two findings are: their titles, their whole text, and a code file in common. */
export function similarity(a, b) {
  const title = titleOverlap(words(a.title), words(b.title));
  const text = textOverlap(words(`${a.title} ${a.explanation ?? ''}`), words(`${b.title} ${b.explanation ?? ''}`));
  const sameFile = [...files(a)].some((p) => files(b).has(p));
  const score = Math.round((title + 2 * text + (sameFile ? MATCH.sameFileBonus : 0)) * 100) / 100;
  return { score, sameFile, match: score >= MATCH.threshold };
}

/**
 * Each finding now, paired with its likeliest match before: the closest pairs
 * are taken first, each finding in one pair at most. Then the earlier findings
 * no finding now matched.
 */
export function compareFindings(now, before) {
  const nowList = now ?? [];
  const left = new Set(before ?? []);
  const pairs = [];
  for (const f of nowList) for (const g of left) {
    const s = similarity(f, g);
    if (s.match) pairs.push({ f, g, s });
  }
  pairs.sort((x, y) => y.s.score - x.s.score);
  const paired = new Map();
  for (const p of pairs) {
    if (paired.has(p.f) || !left.has(p.g)) continue;
    paired.set(p.f, p);
    left.delete(p.g);
  }
  const rows = nowList.map((f) => ({ now: f, before: paired.get(f)?.g ?? null, similarity: paired.get(f)?.s ?? null }));
  return { rows, gone: [...left] };
}

/** compare.json: everything compare.md shows, as data. */
export function compareRounds(now, before) {
  return {
    now: now.name,
    before: before.name,
    runs: { now: now.round.agreement?.runs ?? now.round.summaries?.length ?? null, before: before.round.agreement?.runs ?? before.round.summaries?.length ?? null },
    arc: compareArc(now.round.arc, before.round.arc),
    deepestFloor: { now: now.round.arc?.deepestFloor ?? null, before: before.round.arc?.deepestFloor ?? null },
    agreement: compareAgreement(now.round.agreement, before.round.agreement),
    findings: now.findings && before.findings ? compareFindings(now.findings.findings, before.findings.findings) : null,
    plants: { now: now.findings?.plants ?? [], before: before.findings?.plants ?? [] },
  };
}

const runsOf = (f) => (f ? `${f.runs}/${f.of}` : '–');
const cell = (s) => String(s ?? '').replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

function arcLines(c) {
  const lines = ['## How far testers got', '', `| Milestone | ${c.before} | ${c.now} | Change |`, '|---|---|---|---|'];
  for (const r of c.arc) lines.push(`| ${r.milestone} | ${reachCell(r.before)} | ${reachCell(r.now)} | ${r.change} |`);
  const floor = (d) => (d ? `median ${d.median ?? '–'}, max ${d.max}` : '–');
  lines.push('', `Deepest floor: ${floor(c.deepestFloor.before)} before, ${floor(c.deepestFloor.now)} now.`, '');
  return lines;
}

function agreementLines(c) {
  const lines = [];
  for (const [title, list, key] of [
    ['Inputs that did nothing, in two or more runs', c.agreement.noEffect, 'input'],
    ['Screens where two or more runs stalled', c.agreement.stallScreens, 'screen'],
  ]) {
    if (!list.length) continue;
    lines.push(`## ${title}`, '', `| ${key === 'input' ? 'Input' : 'Screen'} | ${c.before} | ${c.now} |`, '|---|---|---|');
    for (const r of list) lines.push(`| ${cell(r[key])} | ${r.before} | ${r.now} |`);
    lines.push('');
  }
  return lines;
}

function findingLines(c) {
  if (!c.findings) return ['## Findings', '', 'One of the rounds has no findings.json: run triage on it to compare findings.', ''];
  const lines = [
    '## Findings',
    '',
    `Paired by the words of their titles and explanations and the files they cite (a match scores ${MATCH.threshold} or more); check a pair before trusting it.`,
    '',
  ];
  lines.push(`| Now | Runs now | Before | Runs before | Match |`, '|---|---|---|---|---|');
  for (const r of c.findings.rows) {
    const before = r.before ? cell(r.before.title) : 'new';
    lines.push(`| ${cell(r.now.title)} | ${runsOf(r.now)} | ${before} | ${runsOf(r.before)} | ${r.similarity?.score ?? '–'} |`);
  }
  for (const g of c.findings.gone) lines.push(`| gone | – | ${cell(g.title)} | ${runsOf(g)} | – |`);
  lines.push('');
  return lines;
}

function plantLines(c) {
  const all = [...c.plants.before.map((p) => ['before', p]), ...c.plants.now.map((p) => ['now', p])];
  if (!all.length) return [];
  return ['## Planted problems', '', ...all.map(([when, p]) => `- ${when}: **${p.id}** ${p.found ? 'found' : 'not found'}, raised in ${p.raised.runs} of ${p.raised.of} runs.`), ''];
}

export function compareMarkdown(c) {
  return [
    `# ${c.now} against ${c.before}`,
    '',
    `${c.runs.now ?? '?'} runs now, ${c.runs.before ?? '?'} before. A few runs move a rate a long way: read a change as a lead, not a result.`,
    '',
    ...arcLines(c),
    ...agreementLines(c),
    ...findingLines(c),
    ...plantLines(c),
  ].join('\n');
}

/** Compare a round folder with an earlier one; writes compare.json and compare.md into the first. */
export function compareRoundDirs(roundDir, earlierDir) {
  const c = compareRounds(loadForCompare(roundDir), loadForCompare(earlierDir));
  writeFileSync(join(roundDir, 'compare.json'), JSON.stringify(c, null, 2));
  writeFileSync(join(roundDir, 'compare.md'), compareMarkdown(c));
  return c;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [roundDir, earlierDir, extra] = process.argv.slice(2);
  if (!roundDir || !earlierDir || extra) {
    process.stderr.write('usage: compare.mjs <roundDir> <earlierRoundDir>\n');
    process.exit(2);
  }
  try {
    compareRoundDirs(resolve(roundDir), resolve(earlierDir));
    process.stdout.write(`${join(resolve(roundDir), 'compare.md')}\n`);
  } catch (err) {
    process.stderr.write(`${err?.stack ?? err}\n`);
    process.exit(1);
  }
}
