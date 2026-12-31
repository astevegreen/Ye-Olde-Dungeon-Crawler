import { describe, expect, it, vi } from 'vitest';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';

vi.setConfig({ testTimeout: 30_000 });

const ROOT = path.resolve(__dirname, '../..');

// .claude/hooks/hookspath-ask.mjs is one copy of a hook the root keeps identical in YODC, the course and flashcards,
// with its node:test suites beside it; this runs every one of them in vitest.
const SUITES = fs.readdirSync(path.join(ROOT, '.claude/hooks')).filter((f) => /^hookspath-ask\..*test\.mjs$/.test(f));
describe('hookspath-ask', () => {
  it('comes with all five suites', () => {
    expect(SUITES.sort()).toEqual(['edge.test', 'heredoc.test', 'quotes.test', 'speed.test', 'test'].map((n) => `hookspath-ask.${n}.mjs`));
  });
  // Seconds each when alone, so under a loaded host the 5 s default fails them; the nested suites get room.
  it.each(SUITES)('passes %s', { timeout: 120_000 }, (suite) => {
    const run = spawnSync(process.execPath, ['--test', '--test-reporter=tap', `.claude/hooks/${suite}`], { cwd: ROOT, encoding: 'utf8' });
    expect(run.stdout.split('\n').filter((l) => l.startsWith('not ok'))).toEqual([]);
    expect(run.status).toBe(0);
  });
  it('is wired for Bash and PowerShell', () => {
    const settings = JSON.parse(fs.readFileSync(path.join(ROOT, '.claude/settings.json'), 'utf8'));
    const wired = settings.hooks.PreToolUse.filter((h: { hooks: { command: string }[] }) => h.hooks.some((c) => c.command.includes('hookspath-ask.mjs')));
    expect(wired.map((h: { matcher: string }) => h.matcher)).toEqual(['Bash|PowerShell']);
  });
});
