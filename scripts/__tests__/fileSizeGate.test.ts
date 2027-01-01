import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import { createRequire } from 'node:module';
import * as os from 'node:os';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * `npm run check:file-size` (docs/architecture/quality-gates.md, "New-file size cap"), run in a throwaway
 * repository whose main holds one file over the cap and one under it.
 */

const SCRIPT = path.resolve(__dirname, '../check-file-size.ts');
const TSX = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;
const env: NodeJS.ProcessEnv = {
  ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_') && !k.startsWith('GITHUB_'))),
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.com',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.com',
};

let repo: string;
const git = (...args: string[]) => {
  const run = spawnSync('git', args, { cwd: repo, env, encoding: 'utf8' });
  if (run.status !== 0) throw new Error(`git ${args.join(' ')}: ${run.stderr}`);
};
const lines = (n: number, tag = 'line') => Array.from({ length: n }, (_, i) => `// ${tag} ${i}\n`).join('');
const write = (file: string, text: string) => {
  fs.mkdirSync(path.dirname(path.join(repo, file)), { recursive: true });
  fs.writeFileSync(path.join(repo, file), text);
};
const commit = () => {
  git('add', '-A');
  git('commit', '-q', '-m', 'change');
};
const check = (extra: NodeJS.ProcessEnv = {}) => {
  const run = spawnSync(process.execPath, ['--import', TSX, SCRIPT], { cwd: repo, env: { ...env, ...extra }, encoding: 'utf8' });
  return { status: run.status, out: run.stdout + run.stderr };
};

beforeEach(() => {
  repo = fs.mkdtempSync(path.join(os.tmpdir(), 'file-size-gate-'));
  git('init', '-q', '-b', 'main');
  write('src/old.ts', lines(700));
  write('src/small.ts', lines(10, 'small'));
  commit();
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  git('checkout', '-q', '-b', 'work');
});
afterEach(() => fs.rmSync(repo, { recursive: true, force: true }));

describe('check:file-size', { timeout: 60_000 }, () => {
  it('fails a new source file over the cap, committed or not, naming it and its length', () => {
    write('src/committed.ts', lines(601, 'a'));
    commit();
    write('src/untracked.css', lines(650, 'b'));
    const { status, out } = check();
    expect(status).toBe(1);
    expect(out).toContain('error: src/committed.ts is new and has 601 lines');
    expect(out).toContain('error: src/untracked.css is new and has 650 lines');
  });

  it('passes a new file at the cap, and long files that are not source', () => {
    write('src/new.ts', lines(600, 'a'));
    for (const file of ['docs/long.md', 'data.json', 'tests/fixtures/big.ts', 'src/engine/__fixtures__/big.ts', 'archive/old.ts']) {
      write(file, lines(900, file));
    }
    commit();
    expect(check()).toEqual({ status: 0, out: expect.stringContaining('no new source file over 600 lines') });
  });

  it('only warns when an existing long file grows, and says nothing when it shrinks', () => {
    write('src/old.ts', lines(703));
    expect(check()).toEqual({ status: 0, out: expect.stringContaining('warning: src/old.ts grew by 3 to 703 lines') });
    write('src/old.ts', lines(690));
    expect(check()).toEqual({ status: 0, out: expect.not.stringContaining('warning') });
  });

  it('takes a renamed file for an existing one, also when it grew', () => {
    git('mv', 'src/old.ts', 'src/moved.ts');
    write('src/moved.ts', lines(705));
    write('src/small.ts', lines(12, 'small'));
    commit();
    const { status, out } = check();
    expect(status).toBe(0);
    expect(out).toContain('warning: src/moved.ts grew by 5 to 705 lines');
    expect(out).not.toContain('small.ts');
  });

  it('takes a plain, unstaged rename for an existing file, and leaves the index alone', () => {
    fs.renameSync(path.join(repo, 'src/old.ts'), path.join(repo, 'src/moved.ts'));
    write('src/new.ts', lines(601, 'new'));
    const status = () => spawnSync('git', ['status', '--porcelain'], { cwd: repo, env, encoding: 'utf8' }).stdout;
    const before = status();
    const { out } = check();
    expect(out).not.toContain('moved.ts');
    expect(out).toContain('error: src/new.ts is new and has 601 lines');
    expect(status()).toBe(before);
  });

  it("compares a pull request's merge commit with its first parent, and fails without one", () => {
    const PR = { GITHUB_EVENT_NAME: 'pull_request', GITHUB_ACTIONS: 'true' };
    write('src/mine.ts', lines(601, 'mine'));
    commit();
    expect(check(PR).status).not.toBe(0); // not a merge commit: the base is unknown
    // main gains a long file of its own, which is not this pull request's.
    git('checkout', '-q', '--detach', 'main');
    write('src/theirs.ts', lines(800, 'theirs'));
    commit();
    git('merge', '-q', '--no-ff', '-m', 'merge', 'work');
    const { status, out } = check(PR);
    expect(status).toBe(1);
    expect(out).toContain('::error::src/mine.ts is new and has 601 lines');
    expect(out).not.toContain('theirs.ts');
  });
});
