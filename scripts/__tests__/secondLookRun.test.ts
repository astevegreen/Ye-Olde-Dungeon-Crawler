// scripts/second-look.mjs run whole, with git, agy, the ledger and the quota memory stood in: which changes reach agy,
// what is asked, and the verdict that decides the push (owner, 22 Dec 2026).
import { spawnSync } from 'node:child_process';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { AgyRun, LedgerLine } from '../lib/agy.mjs';
import { exitCode, type Verdict } from '../lib/second-look.mjs';
import { secondLook } from '../second-look.mjs';

// Each review makes its copy with git, which is slow on Windows under a full run.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });
// A small checkout to copy, so a test never copies this whole repository. The pre-commit hook sets git's GIT_* variables.
for (const key of Object.keys(process.env)) if (key.startsWith('GIT_')) delete process.env[key];
let tmp: string;
let root: string;
beforeAll(() => {
  tmp = mkdtempSync(path.join(os.tmpdir(), 'second-look-test-'));
  root = path.join(tmp, 'checkout');
  for (const args of [['init', '-q', root], ['-C', root, '-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'init']])
    expect(spawnSync('git', args).status).toBe(0);
});
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const BASE = 'b'.repeat(40);
const HEAD = 'a'.repeat(40);
const PRIOR = 'c'.repeat(40);
const ENGINE = 'src/engine/engine.ts';
const RAIL = '.githooks/pre-push';
const HUD = 'src/ui/hud.ts';
const BUSY = 'RESOURCE_EXHAUSTED (code 429): try later';
const HELIUM = 'gemini-helium-medium';
const OPUS = 'claude-opus-5-5-high';
const MODELS = ['gemini-helium-high', HELIUM, 'gemini-4-hydrogen-medium', OPUS, 'claude-sonnet-5-5-high'];

const diffOf = (files: string[], lines = 50) =>
  files.map((f) => `diff --git a/${f} b/${f}\n--- a/${f}\n+++ b/${f}\n${'+x\n'.repeat(lines)}`).join('');
const ok = (stdout: string): AgyRun => ({ status: 0, stdout, stderr: '' });

interface Scene {
  files: string[];
  /** The Gemini week left; undefined when the gauge can't be read. */
  left?: number;
  /** agy's answer to a review, or the error it gives. */
  answer?: string;
  error?: string;
  /** An earlier review's verdict at PRIOR, and what changed since. */
  prior?: { verdict: string; since: string[]; lines?: number };
}

function look({ files, left, answer = 'No findings.', error, prior }: Scene, railsOnly = false) {
  const asked: { model: string; prompt: string; material: string; args: string[]; cwd?: string }[] = [];
  // Each run gets a folder of its own, as main gives it.
  let dir = '';
  let gauges = 0;
  const lines: LedgerLine[] = [];
  const git = (args: string[]): AgyRun => {
    if (args[0] === 'merge-base') return ok(args[1] === '--is-ancestor' ? '' : `${BASE}\n`);
    if (args[0] === 'rev-parse') return ok(`${HEAD}\n`);
    if (args[0] === 'rev-list') return ok('');
    return ok(args.at(-1)!.startsWith(PRIOR) ? diffOf(prior!.since, prior!.lines) : diffOf(files));
  };
  const agy = (args: string[], cwd?: string): AgyRun => {
    if (args[0] === 'models') return ok(MODELS.map((m) => `${m}\t${m}\n`).join(''));
    if (args[1] === '/usage') {
      gauges++;
      if (left === undefined) return { status: 1, stdout: '', stderr: 'unknown command' };
      return ok(JSON.stringify({ command: { data: { groups: [{ buckets: [{ id: 'gemini-weekly', remaining_fraction: left }] }] } } }));
    }
    asked.push({ model: args[args.indexOf('--model') + 1]!, prompt: args[1]!, material: readFileSync(path.join(dir, 'material.md'), 'utf8'), args, cwd });
    return ok(JSON.stringify(error ? { status: 'ERROR', error } : { status: 'SUCCESS', response: answer }));
  };
  // The earlier line carries the request's own hash, read back from a first run.
  let request = '';
  const run = (ledger: LedgerLine[]) => {
    dir = mkdtempSync(path.join(tmp, 'run-'));
    return secondLook('do it', { railsOnly }, dir, {
      run: (cmd, args, _timeout, cwd) => (cmd === 'git' ? git(args) : agy(args, cwd)),
      read: () => ledger,
      append: (entry) => {
        lines.push(entry);
        request = String(entry.request);
      },
      store: { outUntil: () => null, markOut: () => {} },
      root,
    });
  };
  if (prior) {
    run([]);
    asked.length = 0;
    lines.length = 0;
    gauges = 0;
  }
  const result = run(prior ? [{ repo: 'yodc', request, verdict: prior.verdict, mode: 'full', sha: PRIOR }] : []);
  return { ...result, verdict: result.decided.verdict, asked, gauges, ledger: lines, dir };
}

it('never asks agy about an ordinary change, whatever its size: the reviewer, CI and Sonar decide', () => {
  for (const files of [[HUD], ['CLAUDE.md', HUD], ['docs/a.md'], ['package-lock.json']]) {
    const r = look({ files, left: 1 });
    expect([r.verdict, r.asked.length, r.gauges], files.join()).toEqual(['ship', 0, 0]);
    expect(r.text).toBe('Second look skipped: it touches no rail and none of the high-risk paths; the reviewer, CI and Sonar decide.');
    expect(r.ledger).toMatchObject([{ mode: 'skip', verdict: 'ship', model: null }]);
  }
});

it('asks Helium about a high-risk change above 40% of the Gemini week, and when the gauge cannot be read', () => {
  for (const left of [0.41, undefined]) {
    const r = look({ files: [ENGINE], left });
    expect([r.verdict, r.gauges, r.asked.map((a) => a.model)], String(left)).toEqual(['ship', 1, [HELIUM]]);
    expect(r.asked[0]!.prompt).not.toContain('LOOSENS');
  }
  expect(look({ files: [ENGINE], left: 0.41, answer: '- [blocker] a.ts:1 wrong' }).verdict).toBe('fix');
});

it('hands a high-risk change to a second reviewer at 40%, without asking agy, and records it', () => {
  const r = look({ files: [ENGINE], left: 0.4 });
  expect(r.decided).toEqual({
    verdict: 'second-review',
    why: '40% of the Gemini week is left, and agy reads high-risk code only above 40%; a second, fresh reviewer reads it instead',
  });
  expect(r.asked).toEqual([]);
  expect(r.ledger).toMatchObject([{ mode: 'skip', verdict: 'second-review' }]);
});

it('gives a second review when agy fails on high-risk code, and retry on a rail', () => {
  const deep = look({ files: [ENGINE], left: 0.9, error: BUSY });
  expect(deep.verdict).toBe('second-review');
  expect(deep.asked.map((a) => a.model)).toEqual([HELIUM]);
  const rail = look({ files: [RAIL, ENGINE], left: 0.9, error: BUSY });
  expect(rail.verdict).toBe('retry');
  expect(rail.asked.map((a) => a.model)).toEqual([HELIUM, OPUS]);
});

it('asks about a rail whatever is left of the week, without reading the gauge, with the rail question in the call', () => {
  const r = look({ files: [RAIL], left: 0, answer: 'LOOSENS: no\nIt adds a check.\nFindings:\nNo findings.' });
  expect([r.verdict, r.gauges, r.asked.length]).toEqual(['ship', 0, 1]);
  expect(r.asked[0]!.prompt).toContain('LOOSENS: yes');
  expect(r.asked[0]!.prompt).toContain('Findings: start each with [blocker]');
  expect(r.asked[0]!.material).toContain(`- ${RAIL}`);
  expect(look({ files: [RAIL], answer: 'LOOSENS: yes\nx' }).verdict).toBe('owner');
});

it('runs agy in a copy of the committed files, under settings that refuse the rest, and prints no PC path', () => {
  const r = look({ files: [RAIL], answer: `LOOSENS: no\nIt adds a check.\nFindings:\n[note] ${root}/a.ts:1 x` });
  const { args, cwd } = r.asked[0]!;
  expect(cwd).toBe(path.join(r.dir, 'repo'));
  expect(args[args.indexOf('--add-dir') + 1]).toBe(r.dir);
  expect(JSON.parse(args[args.indexOf('--settings') + 1]!)).toMatchObject({ agentMode: '', allowNonWorkspaceAccess: false });
  expect(r.text).toContain('[note] a.ts:1 x');
  // The prompt has to name the material's folder; the answer and an error never do.
  const failed = look({ files: [RAIL], error: `cannot open ${root}/a.ts` });
  expect(failed.decided.why).toContain('cannot open a.ts');
});

it('carries a pass over a small fix without agy or the gauge', () => {
  const r = look({ files: [ENGINE], left: 0.1, prior: { verdict: 'ship', since: [HUD], lines: 5 } });
  expect([r.verdict, r.gauges, r.asked.length]).toEqual(['ship', 0, 0]);
  expect(r.ledger).toMatchObject([{ mode: 'carry', from: PRIOR }]);
});

it("reads a fix to a high-risk change as high-risk, though the fix's own files are not", () => {
  const prior = { verdict: 'fix', since: [HUD] };
  const read = look({ files: [ENGINE, HUD], left: 0.9, prior });
  expect([read.verdict, read.asked.length]).toEqual(['ship', 1]);
  expect(read.asked[0]!.material).toContain('Review only the changes since cccccccc');
  expect(look({ files: [ENGINE, HUD], left: 0.4, prior }).verdict).toBe('second-review');
});

it("never gives a rail change's later fix a second review: agy failing on it is still retry", () => {
  const r = look({ files: [RAIL, HUD], left: 0, error: BUSY, prior: { verdict: 'fix', since: [HUD] } });
  expect([r.verdict, r.gauges]).toEqual(['retry', 0]);
});

it('asks nothing under --rails-only when no rail is touched, or none has changed since a pass', () => {
  expect(look({ files: [HUD] }, true)).toMatchObject({ verdict: 'ship', asked: [], gauges: 0 });
  const later = look({ files: [RAIL, HUD], prior: { verdict: 'ship', since: [HUD], lines: 60 } }, true);
  expect(later).toMatchObject({ verdict: 'ship', asked: [] });
  expect(later.decided.why).toContain('whose rail answer stands');
});

it('ignores --rails-only for high-risk code off the rails, which always gets a whole second reading', () => {
  expect(look({ files: [ENGINE], left: 0.4 }, true).verdict).toBe('second-review');
  const answer = 'LOOSENS: no\nIt adds a check.\nFindings:\n[blocker] src/engine/engine.ts:1 wrong';
  const both = look({ files: [RAIL, ENGINE], answer }, true);
  expect(both.verdict).toBe('fix');
  expect(both.asked[0]!.prompt).toContain('Findings: start each with [blocker]');
  // Engine code added after a pass is read, not carried on the rail answer.
  const later = look({ files: [RAIL, ENGINE], answer, prior: { verdict: 'ship', since: [ENGINE], lines: 5 } }, true);
  expect([later.verdict, later.asked.length]).toEqual(['fix', 1]);
  // A pass that answered the rail question alone is filed apart, so a whole reading never builds on it.
  const railAlone = look({ files: [RAIL], answer: 'LOOSENS: no' }, true).ledger[0]!.request;
  expect(both.ledger[0]!.request).not.toBe(railAlone);
  // A rail that is itself on a high-risk path (.githooks/) still gets the rail question alone.
  const rail = look({ files: [RAIL], answer: 'LOOSENS: no\nIt adds a check.' }, true);
  expect(rail.verdict).toBe('ship');
  expect(rail.asked[0]!.prompt).not.toContain('Findings: start each with [blocker]');
});

it('exits 0 for ship alone, and refuses the retired --owed as a usage error', () => {
  const code = (verdict: Verdict['verdict']) => exitCode({ verdict, why: '' });
  expect(code('ship')).toBe(0);
  for (const held of ['fix', 'owner', 'retry', 'second-review'] as const) expect(code(held), held).toBe(1);
  const script = path.join(import.meta.dirname, '..', 'second-look.mjs');
  const r = spawnSync(process.execPath, [script, '--owed'], { encoding: 'utf8' });
  expect([r.status, r.stderr.startsWith('usage:')]).toEqual([2, true]);
});

it('is run again when git fails: nothing is pushed unreviewed', () => {
  const run = () => ({ status: 128, stdout: '', stderr: 'fatal: bad revision' });
  expect(secondLook('do it', {}, tmp, { run, read: () => [], append: () => {} }).decided.verdict).toBe('retry');
});
