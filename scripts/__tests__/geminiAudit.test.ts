// The audit comment scripts/gemini-audit.mjs posts: the model-list note (a new Gemini family in agy, or no Helium) has to reach the comment, not only stderr, or a log nobody reads is the only place it shows.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import type { AgyRun, QuotaStore } from '../lib/agy.mjs';
import { askGemini, cleanUp, report } from '../gemini-audit.mjs';

// Each review makes its copy with git, which is slow on Windows under a full run.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 30_000 });
// A small checkout to copy, so a test never copies this whole repository. The pre-commit hook sets git's GIT_* variables.
for (const key of Object.keys(process.env)) if (key.startsWith('GIT_')) delete process.env[key];
let root: string;
beforeAll(() => {
  root = mkdtempSync(path.join(os.tmpdir(), 'gemini-audit-test-'));
  for (const args of [['init', '-q'], ['-c', 'user.name=t', '-c', 'user.email=t@example.com', 'commit', '-q', '--allow-empty', '-m', 'init']])
    expect(spawnSync('git', args, { cwd: root }).status).toBe(0);
});
afterAll(() => {
  cleanUp();
  rmSync(root, { recursive: true, force: true });
});
// askGemini prints its model-list note to stderr; the tests read it from the comment, so keep the log clean.
beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const MODELS = [
  'gemini-helium-medium\tGemini Helium (Medium)',
  'gemini-4-hydrogen-high\tGemini 4 Hydrogen (High)',
  'gemini-3.8-flash-high\tGemini 3.8 Flash (High)',
  'claude-opus-5-5-high\tClaude Opus 5.5 (High)',
  'claude-sonnet-5-5-high\tClaude Sonnet 5.5 (High)',
  '',
].join('\n');
// No model is out of quota, and nothing is written down.
const store: QuotaStore = { outUntil: () => null, markOut: () => {} };

// A fake agy: lists `listed`, and answers every review with `response`.
const agy =
  (listed: string, response: string) =>
  (args: string[]): AgyRun =>
    args[0] === 'models'
      ? { status: 0, stdout: listed, stderr: '' }
      : { status: 0, stdout: JSON.stringify({ status: 'SUCCESS', response }), stderr: '' };

it('names a new Gemini family in agy in the posted comment', () => {
  const listed = `${MODELS}gemini-5-xenon-medium\tGemini 5 Xenon (Medium)\n`;
  const answer = askGemini('weekly-audit', null, { kind: 'repo' }, agy(listed, 'All clear.'), store, root);
  const comment = report('weekly 2026-11-25', answer);
  expect(comment).toMatch(/^> New Gemini model in agy: gemini-5-xenon-medium\. .*HEAVY in scripts\/lib\/agy\.mjs/m);
  expect(comment).toMatch(/\n\nAll clear\.$/);
});

it('fails naming the list to edit when agy lists no Helium, and never asks a Claude one', () => {
  const listed = MODELS.replace(/^gemini.*\n/gm, '');
  expect(() => askGemini('weekly-audit', null, { kind: 'repo' }, agy(listed, 'Done.'), store, root)).toThrow(/check LIGHT and GEMINI_EFFORT/);
});

it('posts only the by-line and the answer when the model list needs nothing', () => {
  const answer = askGemini('weekly-audit', null, { kind: 'repo' }, agy(MODELS, 'All clear.'), store, root);
  expect(answer.note).toBe('');
  const comment = report('weekly', answer);
  expect(comment).not.toMatch(/^>/m);
  expect(comment).toMatch(/^\*\*Gemini audit: weekly\*\*\n_Gemini Helium.*_\n\nAll clear\.$/);
});

it('quotes a note of two lines line by line', () => {
  const answer = { model: 'gemini-helium-medium', depth: 'standard' as const, why: 'x', note: 'one\ntwo', response: 'r' };
  expect(report('weekly', answer)).toMatch(/\n> one\n> two\n\nr$/);
});

it('runs Gemini in a copy of the committed files, under settings that refuse the rest, and posts no PC path', () => {
  const calls: { args: string[]; cwd?: string }[] = [];
  const spy = (args: string[], cwd?: string): AgyRun => {
    calls.push({ args, cwd });
    return agy(MODELS, `[note] ${cwd}/a.ts:1 and ${root}/a.ts:2`)(args);
  };
  expect(askGemini('narrative', 'a log', { kind: 'repo' }, spy, store, root).response).toBe('[note] a.ts:1 and a.ts:2');
  const { args, cwd } = calls.at(-1)!;
  expect(cwd).toMatch(/gemini-audit-\w+[\\/]ask-\w+[\\/]repo$/);
  expect(JSON.parse(args[args.indexOf('--settings') + 1]!).allowNonWorkspaceAccess).toBe(false);
  expect(args[args.indexOf('--add-dir') + 1]).toBe(path.dirname(cwd!));
});
