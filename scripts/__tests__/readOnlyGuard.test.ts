import { describe, expect, it, vi } from 'vitest';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';

/**
 * The reviewer's guard (.claude/hooks/read-only-guard.mjs): its Bash and PowerShell run inspection commands
 * only. Exit 2 is a refusal, 0 lets the call through. The cases came with the guard from the archived sprint
 * guard's --read-only mode.
 */

const GUARD = path.resolve(__dirname, '../../.claude/hooks/read-only-guard.mjs');
// Each case spawns the guard: while other sessions load the computer, some run past 5 s.
vi.setConfig({ testTimeout: 30_000 });

function guard(command: string, tool = 'Bash'): number {
  const run = spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ tool_name: tool, tool_input: { command }, cwd: process.cwd() }),
    encoding: 'utf-8',
  });
  return run.status ?? -1;
}

describe('read-only-guard.mjs', () => {
  it('runs inspection commands only', () => {
    expect(guard('git diff origin/main...HEAD | head -50')).toBe(0);
    expect(guard('gh issue view 3 --comments')).toBe(0);
    expect(guard('npm test')).toBe(2);
    expect(guard('git diff > out.txt')).toBe(2);
    expect(guard('git log && git commit -m x')).toBe(2);
    expect(guard('curl https://example.com')).toBe(2);
  });
  it('reads quoted `>` as text and allows cd', () => {
    expect(guard('cd /w && grep -n "a > b" src/x.ts')).toBe(0);
    expect(guard("git log --format='%h > %s'")).toBe(0);
    expect(guard('cd /w && git diff >> out.txt')).toBe(2);
  });
  it('reads |, ; and & inside quotes as a search pattern, but still splits command substitutions', () => {
    expect(guard('grep -n "wantsHeal\\|repayVoidDebt" src')).toBe(0);
    expect(guard('grep -n "a\\|b;c" src')).toBe(0);
    expect(guard("grep -rn 'x|y' src")).toBe(0);
    expect(guard('grep "a" src; git commit -m x')).toBe(2);
    expect(guard('echo "$(git push)"')).toBe(2);
    expect(guard('echo "`git push`"')).toBe(2);
  });
  it('reads a backslash-escaped ; or | outside quotes as text, as bash does', () => {
    // The 22 Oct eval: this refusal hid the bug at prologue.ts:458 from the reviewer.
    expect(guard('sed -n 190,210p\\;350,490p src/content/cotw/prologue.ts')).toBe(0);
    expect(guard('grep -n wantsHeal\\|repayVoidDebt src')).toBe(0);
    // cat is handed the words `;`, `git` and `commit` to read: nothing runs git.
    expect(guard('cat x \\; git commit -m y')).toBe(0);
  });
  it('still splits at an unescaped operator next to an escaped one', () => {
    expect(guard('sed -n 1p\\; x; git commit -m y')).toBe(2);
    expect(guard('sed -n 1p\\;2p x && git commit -m y')).toBe(2);
    expect(guard('sed -n 1p\\;2p x | git commit -m y')).toBe(2);
  });
  it('reads a backslash-newline as one command line', () => {
    expect(guard('git log \\\n  --oneline -3')).toBe(0);
  });
  it('fetches origin and reads with --no-pager', () => {
    expect(guard('git fetch -q origin')).toBe(0);
    expect(guard('git --no-pager log -3')).toBe(0);
    expect(guard('git fetch origin main:main')).toBe(2);
    expect(guard('git push')).toBe(2);
  });
  it('reads PowerShell as PowerShell reads it', () => {
    expect(guard('git log -3; Remove-Item x', 'PowerShell')).toBe(2);
    expect(guard('git log -3', 'PowerShell')).toBe(0);
  });
  it('refuses a command string it cannot read', () => {
    expect(guard('sh -c "git push"')).toBe(2);
  });
});
