// Tests for hookspath-ask.mjs: long and many-heredoc lines finish well inside the hook's timeout. Identical in every
// repo that carries the hook.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verdict } from './hookspath-ask.mjs';

// Long runs that once took time with the square of their length, long enough to pass the hook's timeout. A pattern
// that scans to the end from every start needs many seconds for each; one pass needs a few milliseconds.
const MANY = 100_000;
const LONG_RUNS = [
  ['.g segments', `dd of=${'.g'.repeat(MANY)}`, null],
  ['.g segments and a glob', `dd of=${'.g'.repeat(MANY)}*`, 'deny'],
  ['redirects', `echo ${'>'.repeat(MANY)}`, null],
  ['redirects and a glob', `echo ${'>'.repeat(MANY)}*`, 'deny'],
  ['writer words', 'cp '.repeat(MANY), null],
  ['writer words and a glob', `${'cp '.repeat(MANY)}*`, 'deny'],
  ['sed options', `sed ${'-sed '.repeat(MANY)}`, null],
  ['digits', `echo ${'1'.repeat(2 * MANY)}`, null],
  ['continuations', `echo x^\n${'echo y`\n'.repeat(MANY)}`, null],
  [
    'continuations and a dangerous line',
    `${'echo y\\\n'.repeat(MANY)}git -c alias.x=y status`,
    'deny',
  ],
];

// The hook's own work: the CPU time this process spends on one verdict, not the wall time, which other work on a busy
// PC stretches (`pnpm gate` runs suites side by side, and the heredoc runs took 1.4-2.6 s of wall time there while
// passing alone). A pattern that went back to scanning from every start would still take seconds of CPU.
function cpuMs(work) {
  const start = process.cpuUsage();
  const result = work();
  const { user, system } = process.cpuUsage(start);
  return { result, ms: (user + system) / 1000 };
}

for (const [name, cmd, expected] of LONG_RUNS)
  test(`finishes fast: ${name}`, () => {
    const { result, ms } = cpuMs(() => verdict(cmd));
    assert.equal(result, expected);
    assert.ok(ms < 2000, `took ${Math.round(ms)} ms of CPU`);
  });

// Many `<<` once took time with the square of their number: 40k of them on one line took over a minute.
const HEREDOCS = 40_000;
const HEREDOC_RUNS = [
  ['quoted, one command', `${"cat <<'E' ".repeat(HEREDOCS)}\n${'E\n'.repeat(HEREDOCS)}`],
  ['quoted, one command, no end', "cat <<'E' ".repeat(HEREDOCS)],
  ['unquoted, one command', `cat ${'<<E '.repeat(HEREDOCS)}\n${'E\n'.repeat(HEREDOCS)}`],
  ['one command each', `${"cat <<'E' | ".repeat(HEREDOCS)}\n${'E\n'.repeat(HEREDOCS)}`],
  ['unquoted, one command each', `${'cat <<E | '.repeat(HEREDOCS)}\n${'E\n'.repeat(HEREDOCS)}`],
  ['one line each', "cat <<'E'\nx => y\nE\n".repeat(HEREDOCS)],
  ['bare operators', '<<'.repeat(HEREDOCS)],
  ['no space between', `cat${"<<'E'".repeat(HEREDOCS)}\n${'E\n'.repeat(HEREDOCS)}`],
  ['leading spaces', `cat${' '.repeat(HEREDOCS)}${"<<'E' ".repeat(HEREDOCS)}`],
  ['a path after each', `cat${"<<'E'>/cat".repeat(HEREDOCS)}\n${'E\n'.repeat(HEREDOCS)}`],
];

for (const [name, cmd] of HEREDOC_RUNS)
  test(`finishes fast: heredocs, ${name}`, () => {
    const { ms } = cpuMs(() => verdict(cmd));
    assert.ok(ms < 1000, `took ${Math.round(ms)} ms of CPU`);
  });

