import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';

/**
 * The reviewer's guard (.claude/hooks/read-only-guard.mjs): its Bash and PowerShell run inspection commands
 * only. Exit 2 is a refusal, 0 lets the call through. The first cases came with the guard from the archived sprint
 * guard's --read-only mode; the forms of sed, cd, git -C and git's options from Terminal Dusk's
 * tools/hooks/bash-guard.read-only.test.mjs.
 */

const GUARD = path.resolve(__dirname, '../../.claude/hooks/read-only-guard.mjs');
// Each case spawns the guard: while other sessions load the computer, some run past 5 s.
vi.setConfig({ testTimeout: 30_000, hookTimeout: 60_000 });

function guard(command: string, tool = 'Bash', cwd = process.cwd()): number {
  const run = spawnSync(process.execPath, [GUARD], {
    input: JSON.stringify({ tool_name: tool, tool_input: { command }, cwd }),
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
    expect(guard('cd src && grep -n "a > b" engine/x.ts')).toBe(0);
    expect(guard("git log --format='%h > %s'")).toBe(0);
    expect(guard('cd src && git diff >> out.txt')).toBe(2);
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
    expect(guard('sed -n 1p\\;2p x; git commit -m y')).toBe(2);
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
    expect(guard("git diff ('--out'+'put=x')", 'PowerShell')).toBe(2);
    expect(guard('git diff "--output=x"', 'PowerShell')).toBe(2);
  });
  it('refuses a command string it cannot read', () => {
    expect(guard('sh -c "git push"')).toBe(2);
  });
});

describe('read-only-guard.mjs: folders, line ranges and git options', () => {
  const posix = (p: string) => fs.realpathSync.native(p).replaceAll('\\', '/');
  // The pre-commit hook runs this suite with git's GIT_* variables set, which would point these at the real repo.
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')));
  const git = (cwd: string, ...args: string[]) => {
    const run = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, env, encoding: 'utf-8' });
    if (run.status !== 0) throw new Error(run.stderr);
  };
  let base = '';
  // <root>, <wt> and <other> in a case stand for the repository, its worktree and an unrelated repository.
  let fill = (command: string) => command;

  beforeAll(() => {
    base = fs.mkdtempSync(path.join(os.tmpdir(), 'read-only-guard-'));
    const root = path.join(base, 'repo');
    const other = path.join(base, 'other');
    for (const dir of [path.join(root, 'packages/ai'), path.join(root, 'a b'), other]) fs.mkdirSync(dir, { recursive: true });
    git(root, 'init', '-q');
    git(other, 'init', '-q');
    git(root, 'init', '-q', 'nested');
    git(root, 'init', '-q', '--bare', 'bare');
    fs.mkdirSync(path.join(root, 'broken'));
    fs.writeFileSync(path.join(root, 'broken/.git'), 'gitdir: nowhere\n');
    git(root, 'commit', '-q', '--allow-empty', '--no-gpg-sign', '-m', 'x');
    git(root, 'worktree', 'add', '-q', path.join(base, 'wt'), '-b', 'task');
    const at = { '<root>': posix(root), '<wt>': posix(path.join(base, 'wt')), '<other>': posix(other) };
    fill = (command) => Object.entries(at).reduce((s, [k, v]) => s.replaceAll(k, v), command);
  });
  afterAll(() => fs.rmSync(base, { recursive: true, force: true }));
  // Asynchronous, so the cases below run several at a time.
  const inRepo = (command: string, tool = 'Bash') =>
    new Promise<number | null>((resolve, reject) => {
      const cwd = path.join(base, 'repo');
      const run = spawn(process.execPath, [GUARD], { stdio: ['pipe', 'ignore', 'ignore'] });
      run.on('error', reject);
      run.on('close', resolve);
      run.stdin.end(JSON.stringify({ tool_name: tool, tool_input: { command: fill(command) }, cwd }));
    });

  it.concurrent.each([
    'cd packages/ai && cat x.ts',
    'cd <root>/packages/ai; git log --oneline -2',
    'cd "<wt>" && git diff',
    'cd "<root>/a b" && cat y.ts',
    'cd packages; cd <wt>',
    'git -C <wt> diff origin/main...HEAD -- packages | cut -c1-200',
    'git -C "<root>" log --format=\'%h %s\'',
    'git -C packages/ai status --short',
    'git --no-pager -C <wt> log -3',
    'git -C <wt> fetch -q origin',
    'git -C <wt> grep -n --extended-regexp "a|b" -- "*.ts" ":!*.test.ts"',
    'cd packages && git -C <wt> show HEAD',
    'git log -3 2>&1 | head -5',
    'git diff 2>/dev/null',
    'git grep -n x | cut -c1-220',
    "git grep -n 'foo$'",
    'git grep -n "foo$" -- "*.ts"',
    "git grep -n '$x'",
    'git grep -n "\\$x"',
    'cut -d: -f1,2 packages/ai/x.ts',
    'sed -n 10,40p packages/ai/x.ts',
    "sed -n '1,5p;60,99p' packages/ai/x.ts packages/x.ts",
    'sed -n "7p" packages/ai/x.ts | head -3',
    'sed -n 5,+3p packages/ai/x.ts',
    'git show HEAD:README.md | sed -n 3p',
  ])('runs: %s', async (command) => {
    expect(await inRepo(command)).toBe(0);
  });

  it.concurrent.each([
    // folders outside this repository, and words bash would read differently
    'cd <other> && git diff',
    'git -C <other> status',
    'cd nested && git status', // repositories of their own inside this one
    'git -C bare log',
    'git -C broken status', // its .git leads nowhere: the guard refuses instead of crashing
    'cd .. && git status',
    'cd',
    'cd -',
    'cd ~',
    'cd $HOME',
    'cd "$(git log -1)"',
    'cd packages$(git rev-parse x/../../..)',
    'cd packages$(echo /../..)',
    'cd packages/*',
    'cd nowhere',
    'cd -P packages',
    'cd packages ai',
    'cd .git && git status',
    'cd <root>/.git/hooks',
    'cd packages && cd ai', // a relative folder after a cd: nobody can say where it is
    '(cd packages) && git -C .. log',
    // what follows is still checked
    'cd packages && rm x.ts',
    'cd packages && node x.mjs',
    'cd packages > out.txt',
    // git -C with a subcommand or an option that isn't reading
    'git -C <wt> commit -m x',
    'git -C <wt> checkout main',
    'git -C <wt> config user.name x',
    'git -C <wt> -c core.pager=x log',
    'git -C packages -C <other> log',
    'git -C <wt> diff --output=x',
    'git -C <wt> diff --"output"=x',
    'git -C <wt> fetch origin main:main',
    'git --git-dir=.git log',
    'git diff --output x',
    "git diff -m '--output=x'", // the reader blanks a message flag's value
    'git diff 1>out.txt',
    'git grep -Ovi x',
    'git grep -nO x',
    'git grep --open-files-in-pager=vi x',
    'git grep --op=vi x',
    'git fetch --upload-pack=x origin',
    // git words that bash may turn into such an option
    'git diff {--output=x,HEAD}',
    'git diff $Z--output=x',
    'git diff -{-output=x,p}',
    'git diff --out$Z',
    'git diff HEAD$IFS--output=x',
    'git diff --format=$IFS--output=x',
    'git grep x$IFS-Ovi',
    'git diff "$Z"',
    'echo --output=x; git diff $_',
    'echo ${Zq:=--output=x}; git diff $Zq',
    'git grep $Z-Ovi x',
    'git diff $(git log -1 --format=--output=x.txt)',
    'git diff $(echo --output=x.txt)',
    'git diff `echo --output=x.txt`',
    'git diff "$(echo --output=x.txt)"',
    'git diff $(git rev-parse --output=x.txt)',
    'git diff --$(git rev-parse output)=x.txt', // rev-parse prints a name it doesn't know
    'git grep --$(git rev-parse open-files-in-pager)=vi x',
    'git diff $(git merge-base origin/main HEAD) HEAD',
    "git diff $'\\055\\055output=x.txt'",
    "git grep $'\\055Ovi' x",
    // a sed script that bash may expand
    "sed -n $p 'w out.txt' packages/ai/x.ts",
    "sed -n $p '1e touch x' packages/ai/x.ts",
    'sed -n "$p" packages/ai/x.ts',
    'sed -n 5,$p packages/ai/x.ts',
    'sed -n 5p $(echo -i) packages/ai/x.ts',
    // sed that edits, writes, runs or reads a script, and files bash would expand
    'sed -i 5p packages/ai/x.ts',
    'sed -n -i 5p packages/ai/x.ts',
    'sed -n 5p -i packages/ai/x.ts',
    'sed -n 5p packages/ai/x.ts --in-place',
    'sed 5p packages/ai/x.ts',
    "sed -n '5w out.txt' packages/ai/x.ts",
    "sed -n '1,5p;w out.txt' packages/ai/x.ts",
    "sed -n '1e touch x' packages/ai/x.ts",
    "sed -n '5p\nw out.txt' packages/ai/x.ts",
    "sed -n 's/a/b/pw out.txt' packages/ai/x.ts",
    "sed -n '/x/p' packages/ai/x.ts",
    'sed -n -f script.sed packages/ai/x.ts',
    'sed -n -e 5p packages/ai/x.ts',
    'sed -n 5p $F',
    'sed -n 5p packages/*',
    'sed -n 5p "-"i',
    'sed -n 5p > out.txt',
    'sed -n 5p .env',
    'sed -n 5p < .env',
    'sed -n',
    // cut reads, and nothing on its line writes or runs
    'cut -c1-5 .env',
    'cut -c1-5 <.env',
    'cut -c1-5 x > y',
    'cut -c1-5 x 1>y',
    'cut -c1-5 <(rm x)',
    'cut -c1-5 $(rm x)',
  ])('refuses: %s', async (command) => {
    expect(await inRepo(command)).toBe(2);
  });

  it.concurrent.each([
    'cd packages/ai; git log -2',
    'git -C <wt> diff HEAD 2>$null',
    'git grep -n x | cut -c1-9',
    "sed -n '1,5p;9p' packages/x.ts",
  ])('PowerShell runs: %s', async (command) => {
    expect(await inRepo(command, 'PowerShell')).toBe(0);
  });

  it.concurrent.each([
    'cd <other>; git diff',
    'cd $HOME',
    'git -C <other> status',
    'git -C (gl) status',
    'git diff $x',
    'git diff @x',
    'git diff "$(echo --output=x)"',
    'git diff \u2018--output=x.txt\u2019', // curly quotes, which PowerShell reads as quotes
    'git diff \u201c--output=x.txt\u201d',
    'sed -n 5p \u2018-i\u2019 x.ts',
    'echo \u201ca"; git diff --output=x; "b\u201d', // a straight quote closes a curly one
    'sed -n 5w x.ts',
    'sed -n 5p (echo -i) x.ts',
    'cut -c1-5 .env',
    'cut -c1-5 x > y',
    'cut -c1-5 x 1>y',
  ])('PowerShell refuses: %s', async (command) => {
    expect(await inRepo(command, 'PowerShell')).toBe(2);
  });
});
