// The quota cuts of 28 Nov 2026 (owner: "I approve all your recommendations"): the ledger, the token meter, the
// carry-over of a pass across a small fix; and which changes agy reads, by path and by gauge (owner, 22 Dec 2026).
import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  CARRY,
  GAUGE_FLOOR,
  appendLedger,
  askFirstAvailable,
  askModel,
  carryOver,
  deltaPreamble,
  readGauge,
  readLedger,
  replyTokens,
  whoReads,
  type AgyRun,
  type QuotaStore,
} from '../lib/agy.mjs';
import { blockerLines, priorReview, verdict } from '../lib/second-look.mjs';

const none: QuotaStore = { outUntil: () => null, markOut: () => {} };
const reply = (response: string, tokens?: number) => ({
  status: 0,
  stdout: JSON.stringify({ status: 'SUCCESS', response, ...(tokens === undefined ? {} : { usage: { total_tokens: tokens } }) }),
});

describe('the quota ledger', () => {
  it('appends one JSON line per call and reads them back, skipping a broken line', () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'agy-ledger-'));
    try {
      const file = path.join(dir, 'ledger.jsonl');
      expect(readLedger(file)).toEqual([]);
      appendLedger({ repo: 'yodc', verdict: 'ship' }, file, () => 0);
      writeFileSync(file, `${readFileSync(file, 'utf8')}not json\n`);
      appendLedger({ repo: 'yodc', verdict: 'fix' }, file, () => 0);
      expect(readLedger(file)).toEqual([
        { at: '1970-01-01T00:00:00.000Z', repo: 'yodc', verdict: 'ship' },
        { at: '1970-01-01T00:00:00.000Z', repo: 'yodc', verdict: 'fix' },
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('never throws when the ledger cannot be written', () => {
    expect(() => appendLedger({ repo: 'yodc' }, path.join(os.tmpdir(), 'no-such-dir-agy', 'x', 'ledger.jsonl'))).not.toThrow();
  });

  it('counts the tokens agy reports, a resume included, and times the whole call', () => {
    expect(replyTokens(reply('ok', 21353))).toBe(21353);
    expect(replyTokens(reply('ok'))).toBeNull();
    expect(replyTokens({ status: 1, stdout: 'not json' })).toBeNull();
    const runs = [
      { status: 0, stdout: JSON.stringify({ status: 'ERROR', denied_actions: [{ action: 'RunCommand' }], conversation_id: 'c1', usage: { total_tokens: 100 } }) },
      reply('No findings.', 50),
    ];
    let t = 0;
    const answer = askFirstAvailable(
      ['m'],
      (model, meter) => askModel(() => runs.shift()!, 'p', model, [], null, meter),
      none,
      // The clock is read at the start, by the quota check and at the end: 1.5 s apart, 3 s in all.
      () => (t += 1500),
    );
    expect(answer).toMatchObject({ model: 'm', response: 'No findings.', tokens: 150, seconds: 3 });
  });

  it('puts the seconds spent on the error when no model answers', () => {
    let t = 0;
    const thrown = (() => {
      try {
        askFirstAvailable(['m'], () => { throw new Error('RESOURCE_EXHAUSTED (code 429)'); }, none, () => (t += 1000));
      } catch (err) {
        return err as Error & { seconds: number; tokens: number | null };
      }
    })();
    expect(thrown?.message).toMatch(/^no model answered/);
    expect(thrown).toMatchObject({ seconds: 2, tokens: null });
  });
});

// What `agy -p "/usage" --output-format json` answered on 22 Dec 2026, cut to the parts around the gauge.
const usage = (left: unknown): AgyRun => ({
  status: 0,
  stdout: JSON.stringify({
    status: 'SUCCESS',
    command: {
      name: 'usage',
      data: {
        groups: [
          { name: 'Claude and GPT models', buckets: [{ id: '3p-weekly', remaining_fraction: 0 }] },
          { name: 'Gemini Models', buckets: [{ id: 'gemini-5h', remaining_fraction: 1 }, { id: 'gemini-weekly', remaining_fraction: left }] },
        ],
      },
    },
  }),
});

describe('the gauge', () => {
  it("reads what is left of the Gemini week, and no other bucket, from agy's /usage", () => {
    const asked: string[][] = [];
    const run = (args: string[]) => {
      asked.push(args);
      return usage(0.923);
    };
    expect(readGauge(run)).toBeCloseTo(0.923, 6);
    expect(asked).toEqual([['-p', '/usage', '--output-format', 'json']]);
    expect(readGauge(() => usage(0))).toBe(0);
  });

  it('is unreadable, never an error, when agy is missing or old, or its JSON changed', () => {
    const runs: AgyRun[] = [
      { error: { code: 'ENOENT' } },
      { status: 1, stdout: '', stderr: 'unknown command' },
      { status: 0, stdout: JSON.stringify({ status: 'SUCCESS', response: 'What is /usage?' }) },
      { status: 0, stdout: JSON.stringify({ command: { data: { groups: [{ name: 'Gemini Models' }] } } }) },
      usage('92%'),
      usage(92),
      { ...usage(0.9), status: 1 },
      { ...usage(0.9), error: { code: 'ETIMEDOUT' } },
      usage(null),
    ];
    for (const r of runs) expect(readGauge(() => r), JSON.stringify(r)).toBeNull();
    expect(readGauge(() => { throw new Error('spawn failed'); })).toBeNull();
  });
});

describe('which changes agy reads (owner, 22 Dec 2026)', () => {
  const unread = () => {
    throw new Error('the gauge was read');
  };

  it('reads a rail always, without looking at the gauge, high-risk or not', () => {
    expect(whoReads({ rails: true }, unread).who).toBe('agy');
    expect(whoReads({ rails: true, deep: true }, unread).who).toBe('agy');
  });

  it('reads a high-risk change above 40% of the Gemini week, and hands it to a second review at 40% or below', () => {
    expect(GAUGE_FLOOR).toBeCloseTo(0.4, 6);
    expect(whoReads({ deep: true }, () => 0.41)).toEqual({ who: 'agy', why: 'it is high-risk, and 41% of the Gemini week is left' });
    expect(whoReads({ deep: true }, () => 0.4)).toEqual({
      who: 'second-review',
      why: '40% of the Gemini week is left, and agy reads high-risk code only above 40%',
    });
    expect(whoReads({ deep: true }, () => 0).who).toBe('second-review');
  });

  it('reads a high-risk change when the gauge cannot be read', () => {
    expect(whoReads({ deep: true }, () => null)).toEqual({ who: 'agy', why: 'it is high-risk, and the Gemini gauge could not be read' });
  });

  it('leaves every other change, and Dependabot first of all, to the reviewer, CI and Sonar', () => {
    expect(whoReads({}, unread)).toEqual({ who: 'nobody', why: 'it touches no rail and none of the high-risk paths' });
    expect(whoReads({ rails: true, deep: true, author: 'dependabot[bot]' }, unread)).toEqual({ who: 'nobody', why: 'it is a Dependabot update' });
  });
});

describe('a pass carried across a small fix', () => {
  const ship = { sha: 'abcdef1234567890', verdict: 'ship' };
  it('carries a pass over a delta under CARRY lines that touches no high-risk path or rail', () => {
    expect(carryOver(ship, { lines: CARRY - 1 })).toEqual({
      mode: 'carry',
      why: `carried over from abcdef12: the ${CARRY - 1} lines since touch no high-risk path or rail`,
    });
    expect(carryOver({ ...ship, verdict: 'merge' }, { lines: 1 }).mode).toBe('carry');
  });

  it('reviews the delta alone after a bigger fix, a rail, a high-risk path or a fix verdict', () => {
    expect(carryOver(ship, { lines: CARRY }).mode).toBe('delta');
    expect(carryOver(ship, { lines: 1 }, { rails: true }).mode).toBe('delta');
    expect(carryOver(ship, { lines: 1 }, { deep: true }).mode).toBe('delta');
    expect(carryOver({ ...ship, verdict: 'fix' }, { lines: 1 }).mode).toBe('delta');
  });

  it('reviews the whole change with no earlier review or one that held or did not run', () => {
    expect(carryOver(null, { lines: 1 }).mode).toBe('full');
    for (const v of ['owner', 'hold', 'retry']) expect(carryOver({ ...ship, verdict: v }, { lines: 1 }).mode, v).toBe('full');
  });

  it('tells the delta review what was found before and to read only the delta', () => {
    const text = deltaPreamble({ sha: 'abcdef1234567890', verdict: 'fix', blockers: ['[blocker] a.ts:1 wrong'] });
    expect(text).toContain('commit abcdef12');
    expect(text).toContain('- [blocker] a.ts:1 wrong');
    expect(text).toMatch(/Review only the changes since abcdef12/);
  });

  it('builds only on this repo and request, a full or delta review that shipped or asked a fix, on this branch', () => {
    const line = (sha: string, more = {}) => ({ repo: 'yodc', request: 'r', verdict: 'ship', mode: 'full', sha, ...more });
    const ledger = [
      line('a'),
      line('b', { mode: 'carry' }),
      line('c', { mode: 'skip' }),
      line('d', { request: 'other' }),
      line('e', { repo: 'td' }),
      line('f', { verdict: 'owner' }),
      line('g', { mode: 'delta', verdict: 'fix' }),
      line('h'),
    ];
    expect(priorReview(ledger, 'r', (sha) => sha !== 'h')?.sha).toBe('g');
    expect(priorReview(ledger, 'r', (sha) => sha === 'a')?.sha).toBe('a');
    expect(priorReview(ledger, 'r', () => false)).toBeNull();
  });
});

describe('one call for a rail change', () => {
  it('reads the rail answer and the findings from the same reply', () => {
    const answer = { answer: 'LOOSENS: no\nIt adds a check.\nFindings:\n[blocker] scripts/x.mjs:3 no test', model: 'gemini-4-hydrogen-high' };
    expect(verdict({ rails: ['scripts/second-look.mjs'], rail: answer, look: answer }).verdict).toBe('fix');
    expect(blockerLines(answer.answer)).toEqual(['[blocker] scripts/x.mjs:3 no test']);
    const loose = { ...answer, answer: 'LOOSENS: yes\nscripts/x.mjs:3 skips the gate\nFindings:\nNo findings.' };
    expect(verdict({ rails: ['scripts/second-look.mjs'], rail: loose, look: loose }).verdict).toBe('owner');
  });
});
