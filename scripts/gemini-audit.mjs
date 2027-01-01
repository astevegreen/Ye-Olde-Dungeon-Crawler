// Hands Gemini (agy, headless) read-only material and posts its answer to GitHub itself, as Terminal Dusk's
// tools/gemini-audit.mjs does. Gemini never gets GitHub access or write permission; a failed run posts one
// "skipped" line. Changes are reviewed by scripts/second-look.mjs before a push, so there is no pull-request mode.
// Gemini works in a copy of the files committed at HEAD; of this PC it can read only that and the temp folder
// (lib/tracked-copy.mjs).
// Usage: node scripts/gemini-audit.mjs weekly | narrative [--dry-run]. The sprint-era `specs` mode is archived in
// archive/sprints-2026-10/README.md.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { askFirstAvailable, askModel, buildPrompt, byLine, pickDepth, reviewModels } from './lib/agy.mjs';
import { apiFor } from './lib/gemini-api.mjs';
import { askInCopy } from './lib/tracked-copy.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const USAGE = 'usage: node scripts/gemini-audit.mjs weekly | narrative [--dry-run]';
// Every audit comment starts with this, so a reader of the issue can tell an audit from a person's comment.
const MARKER = '<!-- gemini-audit -->';
const PINNED = { weekly: 'Gemini weekly audit', narrative: 'How the code is organised' };

const argv = process.argv.slice(2);
const DRY = argv.includes('--dry-run');
const mode = argv.find((a) => a !== '--dry-run');
// Made on first use, so a test can import this file without leaving a folder behind.
let tmpDir;
const tmp = () => (tmpDir ??= mkdtempSync(path.join(os.tmpdir(), 'gemini-audit-')));

function run(cmd, args, cwd = ROOT) {
  return spawnSync(cmd, args, {
    cwd,
    encoding: 'utf8',
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
    timeout: 11 * 60_000,
  });
}
function gh(...args) {
  const r = run('gh', args);
  if (r.status !== 0)
    throw new Error(
      `gh ${args.slice(0, 2).join(' ')} failed: ${(r.stderr || r.error?.message || '').trim().split('\n')[0]}`,
    );
  return r.stdout;
}

// what: what is reviewed, for pickDepth. Returns { model, response, passed, depth, why, note }, so the comment can
// say which model answered, why it was chosen, and what the model list needs (a new Gemini family). agy, store and
// root (the checkout the copy is made of) are for tests.
export function askGemini(promptName, material, what, agy = (args, cwd) => run('agy', args, cwd), store = undefined, root = ROOT) {
  const text = readFileSync(path.join(ROOT, 'scripts', 'gemini-prompts', `${promptName}.md`), 'utf8');
  // A folder of its own, so agy gets this review's material and copy only.
  const dir = mkdtempSync(path.join(tmp(), 'ask-'));
  let file;
  if (material) {
    file = path.join(dir, 'material.md');
    writeFileSync(file, material);
  }
  const prompt = buildPrompt(text, file);
  const pick = pickDepth(what);
  const picked = reviewModels(agy, pick.depth);
  if (picked.note) console.error(picked.note);
  const answer = askInCopy(root, dir, agy, (inCopy, extra) =>
    askFirstAvailable(picked.models, (model) => askModel(inCopy, prompt, model, extra, apiFor(what.kind)), store),
  );
  return { ...answer, ...pick, note: picked.note };
}

function post(number, text) {
  const body = `${MARKER}\n${text}\n`;
  if (DRY) return console.log(`--- would comment on issue #${number} ---\n${body}`);
  const file = path.join(tmp(), `comment-${number}.md`);
  writeFileSync(file, body);
  gh('issue', 'comment', String(number), '--body-file', file);
}

// The by-line names the model that answered. The model-list note, when there is one, is quoted under the by-line, so the owner reads it in the comment rather than in a log.
export const report = (label, answer) =>
  [
    `**Gemini audit: ${label}**`,
    `_${byLine(answer)}_`,
    ...(answer.note ? [answer.note.split('\n').map((line) => `> ${line}`).join('\n')] : []),
    '',
    answer.response,
  ].join('\n');
const skipped = (err) => `Gemini audit skipped: ${err.message}`;

function pinnedIssue(title) {
  const found = JSON.parse(
    gh('issue', 'list', '--state', 'open', '--search', `"${title}" in:title`, '--json', 'number,title'),
  ).find((i) => i.title === title);
  if (found) return found.number;
  if (DRY) return 0;
  const url = gh(
    'issue',
    'create',
    '--title',
    title,
    '--body',
    'One comment per run from scripts/gemini-audit.mjs.',
  ).trim();
  const n = Number(url.split('/').pop());
  // GitHub pins three issues at most; an unpinned audit issue still works.
  try {
    gh('issue', 'pin', String(n));
  } catch (err) {
    console.error(err.message);
  }
  return n;
}

function repoWide(promptName, label) {
  const n = pinnedIssue(PINNED[mode]);
  const date = new Date().toISOString().slice(0, 10);
  // The model can run no command, so the narrative's "what changed since last month" reads a month of git log here.
  const log =
    mode === 'narrative'
      ? `# git log, last month\n\n${run('git', ['log', '--since=1 month ago', '--no-merges', '--date=short', '--format=%h %ad %s']).stdout}`
      : null;
  let text;
  try {
    text = report(`${label} ${date}`, askGemini(promptName, log, { kind: 'repo' }));
  } catch (err) {
    text = skipped(err);
  }
  post(n, text);
}

// Removes the folder askGemini and post write to, if they made one.
export function cleanUp() {
  if (tmpDir) rmSync(tmpDir, { recursive: true, force: true, maxRetries: 5 });
  tmpDir = undefined;
}

// Run as a script, not imported by a test.
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  try {
    if (mode === 'weekly') repoWide('weekly-audit', 'weekly');
    else if (mode === 'narrative') repoWide('narrative', 'how the code is organised,');
    else throw new Error(USAGE);
  } catch (err) {
    console.error(err.message);
    process.exitCode = 1;
  } finally {
    cleanUp();
  }
}
