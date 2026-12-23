// The audit comment scripts/gemini-audit.mjs posts: the model-list note (a new Gemini family in agy, or none of the
// fast ones) has to reach the comment, not only stderr, or a log nobody reads is the only place it shows.
import { afterAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AgyRun, QuotaStore } from '../lib/agy.mjs';
import { askGemini, cleanUp, report } from '../gemini-audit.mjs';

afterAll(cleanUp);
// askGemini prints its model-list note to stderr; the tests read it from the comment, so keep the log clean.
beforeEach(() => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

const MODELS = [
  'gemini-helium-high\tGemini Helium (High)',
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
  const listed = `${MODELS}gemini-5-xenon-high\tGemini 5 Xenon (High)\n`;
  const answer = askGemini('weekly-audit', null, { kind: 'repo' }, agy(listed, 'All clear.'), store);
  const comment = report('weekly 2026-11-25', answer);
  expect(comment).toMatch(/^> New Gemini model in agy: gemini-5-xenon-high\. .*LIGHT in scripts\/lib\/agy\.mjs/m);
  expect(comment).toMatch(/\n\nAll clear\.$/);
});

it('fails naming the list to edit when agy lists no fast Gemini model, and never asks a Claude one', () => {
  const listed = MODELS.replace(/^gemini.*\n/gm, '');
  expect(() => askGemini('weekly-audit', null, { kind: 'repo' }, agy(listed, 'Done.'), store)).toThrow(/add the current one to LIGHT/);
});

it('posts only the by-line and the answer when the model list needs nothing', () => {
  const answer = askGemini('weekly-audit', null, { kind: 'repo' }, agy(MODELS, 'All clear.'), store);
  expect(answer.note).toBe('');
  const comment = report('weekly', answer);
  expect(comment).not.toMatch(/^>/m);
  expect(comment).toMatch(/^\*\*Gemini audit: weekly\*\*\n_Gemini Helium.*_\n\nAll clear\.$/);
});

it('quotes a note of two lines line by line', () => {
  const answer = { model: 'gemini-4-hydrogen-high', depth: 'standard' as const, why: 'x', note: 'one\ntwo', response: 'r' };
  expect(report('weekly', answer)).toMatch(/\n> one\n> two\n\nr$/);
});
