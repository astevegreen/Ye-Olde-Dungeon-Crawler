// What agy may read and what may be printed or posted: the copy holds committed files only, the settings refuse the rest.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterAll, expect, it, vi } from 'vitest';
import type { AgyRun } from '../lib/agy.mjs';
import { agySettings, askInCopy, checkouts, publicText, trackedCopy } from '../lib/tracked-copy.mjs';

vi.setConfig({ testTimeout: 30_000 });
// The pre-commit hook runs this with git's GIT_* variables set, which would point these repositories at the real index.
for (const key of Object.keys(process.env)) if (key.startsWith('GIT_')) delete process.env[key];

const SCRIPTS = path.resolve(import.meta.dirname, '..');
const made: string[] = [];
afterAll(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
});
function tempDir(prefix: string): string {
  const dir = realpathSync.native(mkdtempSync(path.join(os.tmpdir(), prefix)));
  made.push(dir);
  return dir;
}
function git(cwd: string, ...args: string[]): string {
  const r = spawnSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd, encoding: 'utf8' });
  expect(r.status, r.stderr).toBe(0);
  return r.stdout;
}
function write(root: string, files: Record<string, string>): void {
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    writeFileSync(path.join(root, file), text);
  }
}
function tempRepo(files: Record<string, string> = { 'a.md': 'a\n' }): string {
  const root = tempDir('copy-repo-');
  git(root, 'init', '-q');
  write(root, files);
  git(root, 'add', '-A');
  git(root, 'commit', '-q', '-m', 'init');
  return root;
}
const ran: AgyRun = { status: 0, stdout: '', stderr: '' };

it('copies the committed files, and no ignored, untracked, staged or edited text', () => {
  const root = tempRepo({ '.gitignore': '/private/\n.env\n', 'src/a.ts': 'committed\n', 'docs/b.md': 'b\n' });
  write(root, { 'private/x.json': 'made up', '.env': 'KEY=made-up', 'docs/new.md': 'new', 'staged.md': 'staged', 'src/a.ts': 'edited\n' });
  git(root, 'add', 'staged.md');
  const before = git(root, 'status', '--porcelain');
  const copy = trackedCopy(root, tempDir('copy-'));
  expect(readFileSync(path.join(copy, 'src/a.ts'), 'utf8').trim()).toBe('committed');
  expect(existsSync(path.join(copy, 'docs/b.md'))).toBe(true);
  for (const file of ['private', '.env', 'docs/new.md', 'staged.md', '.git']) expect(existsSync(path.join(copy, file)), file).toBe(false);
  expect(git(root, 'status', '--porcelain'), "the checkout's own index").toBe(before);
});

it('fails the review instead of copying nothing when the folder is no repository', () => {
  expect(() => trackedCopy(tempDir('no-repo-'), tempDir('copy-'))).toThrow(/git read-tree failed/);
});

it("refuses the checkout, outside folders, writes, commands, tools and the web in agy's settings", () => {
  const s = JSON.parse(agySettings([String.raw`C:\work\game`, 'D:/wt']));
  // Auto mode, agy's default, reads anywhere.
  expect(s).toEqual({
    agentMode: '',
    allowNonWorkspaceAccess: false,
    permissions: {
      deny: ['read_file(C:/work/game)', 'read_file(D:/wt)', 'write_file(*)', 'command(*)', 'mcp(*)', 'read_url(*)', 'execute_url(*)'],
    },
  });
});

it('runs a review in the copy, under those settings, and gives back only public text', () => {
  const root = tempRepo({ 'docs/b.md': 'b\n' });
  const dir = tempDir('copy-ask-');
  const calls: { args: string[]; cwd: string }[] = [];
  const agy = (args: string[], cwd: string) => {
    calls.push({ args, cwd });
    return ran;
  };
  const answer = askInCopy(root, dir, agy, (run, extra) => {
    run(['-p', 'x', ...extra]);
    expect(existsSync(path.join(calls[0]!.cwd, 'docs/b.md'))).toBe(true);
    return { model: 'm', response: `${path.join(dir, 'repo')}/docs/b.md:1 and ${root}/docs/b.md:2` };
  });
  expect(answer).toEqual({ model: 'm', response: 'docs/b.md:1 and docs/b.md:2' });
  expect(calls).toEqual([{ args: ['-p', 'x', '--add-dir', dir, '--settings', agySettings(checkouts(root))], cwd: path.join(dir, 'repo') }]);
});

it("names no path on this PC in a failed review's error, or a failed copy's", () => {
  const root = tempRepo();
  const dir = tempDir('copy-ask-');
  const fail = (): never => {
    throw Object.assign(new Error(`cannot open ${path.join(dir, 'repo', 'a.md')}`), { seconds: 3 });
  };
  expect(() => askInCopy(root, dir, () => ran, fail)).toThrow(expect.objectContaining({ message: 'cannot open a.md', seconds: 3 }));
  const noRepo = tempDir('no-repo-');
  let message = '';
  try {
    askInCopy(noRepo, dir, () => ran, fail);
  } catch (err) {
    message = (err as Error).message;
  }
  expect(message).toMatch(/^git rev-parse failed/);
  expect(message).not.toContain(noRepo);
});

it('has every script that hands agy a prompt go through askInCopy, and none give askModel a run of its own', () => {
  const callers = readdirSync(SCRIPTS, { recursive: true, encoding: 'utf8' })
    .map((f) => f.replaceAll('\\', '/'))
    .filter((f) => /\.(mjs|ts)$/.test(f) && !f.includes('__tests__/'))
    .map((f) => [f, readFileSync(path.join(SCRIPTS, f), 'utf8')] as const)
    .filter(([f, text]) => f !== 'lib/agy.mjs' && /\baskModel\(/.test(text));
  expect(callers.map(([f]) => f).sort()).toEqual(['gemini-audit.mjs', 'second-look.mjs']);
  for (const [file, text] of callers) {
    expect(text.match(/\baskInCopy\(/g), file).toHaveLength(1);
    for (const [, first] of text.matchAll(/\baskModel\(([^,]+),/g)) expect(first, `${file}: askModel gets the run askInCopy hands it`).toMatch(/^(agy|inCopy)$/);
    expect(text, `${file}: agy starts in the copy`).toMatch(/run\('agy', \w+, (undefined, )?cwd\)/);
    expect(text, `${file}: the flags are askInCopy's`).not.toContain("'--add-dir'");
  }
});

it('names the main checkout too from a worktree, since that one can hold private files', () => {
  const main = tempRepo();
  const worktree = path.join(tempDir('copy-wt-'), 'wt');
  git(main, 'worktree', 'add', '-q', '-b', 'x', worktree);
  expect(checkouts(main)).toEqual([main]);
  expect(checkouts(worktree)).toEqual([worktree, main]);
});

it('takes every path on this PC out of the text', () => {
  const home = String.raw`C:\Users\sam`;
  const copy = String.raw`C:\Users\sam\AppData\Local\Temp\gemini-audit-x1\repo`;
  const dirs = [copy, String.raw`C:\work\game`, String.raw`C:\work\game\wt\a`];
  const url = 'file:///C:/Users/sam/AppData/Local/Temp/gemini-audit-x1/repo/src/a.ts';
  for (const [dirty, clean] of [
    [`[note] [a.ts:3](${url}#L3) is wrong`, '[note] a.ts:3 is wrong'],
    [`[blocker] ${url}:3 wrong`, '[blocker] src/a.ts:3 wrong'],
    [`[note] ${url.replace('C:', 'c%3A')}:3`, '[note] src/a.ts:3'],
    [String.raw`[note] ${copy}\src\a.ts:3`, String.raw`[note] src\a.ts:3`],
    // A label with brackets in it, a link never closed, and two links on a line.
    ['see [rows[0]](file:///D:/other/a.ts) here', 'see [rows[0] here'],
    ['see [a.ts](file:///D:/other/a.ts', 'see a.ts'],
    ['[a](file:///D:/a) and [b](file:///D:/b)', 'a and b'],
    ['- [blocker](file:///D:/other/a.ts#L3) wrong', '- [blocker] wrong'],
    ['see c:/users/SAM/notes.txt', 'see ~/notes.txt'],
    ['see /c/Users/sam/notes.txt', 'see ~/notes.txt'],
    ['file:///c%3A/Users/sam/notes.txt', '~/notes.txt'],
    [String.raw`C:\work\game\docs\b.md`, String.raw`docs\b.md`],
    [String.raw`C:\work\game\wt\a\docs\b.md`, String.raw`docs\b.md`],
    [String.raw`fatal: Unable to create 'C:\Users\sam\x\repo.index.lock'`, String.raw`fatal: Unable to create '~\x\repo.index.lock'`],
    ['C:/Users/samantha and src/c/Users/sam', 'C:/Users/samantha and src/c/Users/sam'],
    ['/home/sam/x and [docs](https://example.com)', '/home/sam/x and [docs](https://example.com)'],
  ] as const)
    expect(publicText(dirty, dirs, home)).toBe(clean);
  expect(publicText('the root package.json, /root/x and file:///root/y', [], '/root')).toBe('the root package.json, ~/x and ~/y');
  expect(publicText('at /srv/a/repo/src/a.ts:1', ['/srv/a/repo'], '/home/sam')).toBe('at src/a.ts:1');
});
