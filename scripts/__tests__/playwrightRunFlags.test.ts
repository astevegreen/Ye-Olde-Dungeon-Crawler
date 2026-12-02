import { describe, expect, it } from 'vitest';
import { runFlags } from '../lib/gate-playwright-flags';

/**
 * playwright.config.ts decides from the command line whether the soak or the recording demo runs. A
 * worktree whose folder name held "soak" put it into the CLI's own path and ran the soak in every
 * pre-push (2 Dec 2026), so only what the user typed counts.
 */
const NODE = 'C:\\Program Files\\nodejs\\node.exe';
const cliIn = (folder: string) => `C:\\Antigravity\\YODC\\.claude\\worktrees\\${folder}\\node_modules\\@playwright\\test\\cli.js`;
const run = (folder: string, ...args: string[]) => runFlags([NODE, cliIn(folder), 'test', ...args], {});

describe('runFlags', () => {
  it('ignores a folder named soak or gameplay-record: the CLI path is not what was asked for', () => {
    expect(run('overnight-yodc-soak-0acef6', '--retries=1')).toEqual({ isRecordingRun: false, isSoakRun: false });
    expect(run('gameplay-record-demo')).toEqual({ isRecordingRun: false, isSoakRun: false });
  });

  it('ignores a folder in an argument too: a positional spec path or an --output folder', () => {
    expect(run('x', 'C:/work/soak-trials/e2e/gameplay.spec.ts').isSoakRun).toBe(false);
    expect(run('x', '--output=C:\\work\\soak-out\\results').isSoakRun).toBe(false);
  });

  it('runs the soak for a soak spec named as an argument, the way npm run soak starts it', () => {
    expect(run('x', 'e2e/soak.spec.ts', '--project=chromium').isSoakRun).toBe(true);
    expect(run('overnight-soak', 'e2e\\soak.spec.ts:146').isSoakRun).toBe(true);
    expect(run('x', 'soak').isSoakRun).toBe(true);
  });

  it('runs the soak for --grep @soak, spaced or with an equals sign', () => {
    expect(run('x', '--grep', '@soak').isSoakRun).toBe(true);
    expect(run('x', '-g', '@soak').isSoakRun).toBe(true);
    expect(run('x', '--grep=@soak').isSoakRun).toBe(true);
  });

  it('runs the soak for SOAK=1, and only for 1', () => {
    expect(runFlags([NODE, cliIn('x'), 'test'], { SOAK: '1' }).isSoakRun).toBe(true);
    expect(runFlags([NODE, cliIn('x'), 'test'], { SOAK: '0' }).isSoakRun).toBe(false);
  });

  it('runs the recording demo for its spec, --grep @record, or RECORD_DURATION_MS', () => {
    expect(run('x', 'e2e/gameplay-record.spec.ts', '--project=chromium').isRecordingRun).toBe(true);
    expect(run('x', '--grep', '@record').isRecordingRun).toBe(true);
    expect(runFlags([NODE, cliIn('x'), 'test'], { RECORD_DURATION_MS: '5000' }).isRecordingRun).toBe(true);
    expect(run('x', 'e2e/soak.spec.ts').isRecordingRun).toBe(false);
  });

  it("leaves the gate's own command alone: no soak, no recording", () => {
    expect(runFlags([NODE, cliIn('y37-bot-potions'), 'test', '--retries=1'], { PW_ALL_BROWSERS: '1' })).toEqual({
      isRecordingRun: false,
      isSoakRun: false,
    });
  });
});
