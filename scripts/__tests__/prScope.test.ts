import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { prScope } from '../lib/pr-scope.mjs';

vi.setConfig({ testTimeout: 60_000 });

describe('which pull requests take the docs-only fast path', () => {
  it('docs under docs/ and READMEs outside the rail folders are docs only', () => {
    expect(prScope(['docs/follow-ups.md', 'docs/architecture/quality-gates.md', 'docs/notes/x.txt', 'relay/README.md'])).toEqual({
      docsOnly: true,
      why: 'its 4 files are docs only: the fast path',
    });
  });
  it('the rails, root instructions, agy prompts and anything else get the full run', () => {
    for (const f of [
      'CLAUDE.md',
      'ARCHITECTURE.md',
      'AGENTS.md',
      '.claude/skills/handoff/SKILL.md',
      '.claude/agents/reviewer.md',
      '.claude/README.md',
      '.agents/rules/core.md',
      '.github/workflows/ci.yml',
      '.githooks/pre-push',
      'scripts/rail-audit.md',
      'docs/diagram.png',
      'src/engine/engine.ts',
      'package.json',
    ]) {
      expect(prScope(['docs/follow-ups.md', f]).docsOnly, f).toBe(false);
    }
  });
  it('an unknown file list, an empty one, or another event gets the full run', () => {
    expect(prScope(null)).toEqual({ docsOnly: false, why: 'the files this pull request changed could not be listed' });
    expect(prScope([]).docsOnly).toBe(false);
    expect(prScope(['docs/x.md'], 'push')).toEqual({ docsOnly: false, why: 'a push run always gets the full run' });
  });
});

describe("the `changes` job's file list and scripts/pr-scope.mjs, on a pull request merge commit", () => {
  const SCRIPT = path.resolve(__dirname, '../pr-scope.mjs');
  // The line both workflows run to list the files; the test runs it as they do, then pipes the list to the script.
  const LIST = `if git rev-parse -q --verify 'HEAD^2' > /dev/null; then files=$(git diff --name-only --no-renames 'HEAD^1' HEAD); fi`;
  const env: NodeJS.ProcessEnv = {
    ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_') && !k.startsWith('GITHUB_'))),
    GIT_AUTHOR_NAME: 'Test',
    GIT_AUTHOR_EMAIL: 'test@example.com',
    GIT_COMMITTER_NAME: 'Test',
    GIT_COMMITTER_EMAIL: 'test@example.com',
  };
  let work: string;
  const git = (...args: string[]) => spawnSync('git', args, { cwd: work, env, encoding: 'utf8' }).stdout.trim();
  const commit = (file: string) => {
    fs.mkdirSync(path.join(work, path.dirname(file)), { recursive: true });
    fs.writeFileSync(path.join(work, file), `${file}\n`);
    git('add', file);
    git('commit', '-q', '-m', file);
  };
  // A pull request branch with `files`, merged into a main that moved on with src/later.ts, as GitHub's merge ref is.
  const mergeOf = (branch: string, files: string[]) => {
    git('checkout', '-q', '-b', branch, 'root');
    files.forEach(commit);
    git('checkout', '-q', '--detach', 'main');
    git('merge', '-q', '--no-ff', '-m', `merge ${branch}`, branch);
  };
  // The shell lists the files as the workflows do; the list reaches the script on stdin, as through their pipe.
  const scope = (event: string, output?: string) => {
    const list = spawnSync('sh', ['-c', `files=''\n${LIST}\nprintf '%s\\n' "$files"`], { cwd: work, env, encoding: 'utf8' }).stdout;
    return spawnSync(process.execPath, [SCRIPT], {
      cwd: work,
      input: list,
      env: { ...env, GITHUB_EVENT_NAME: event, ...(output && { GITHUB_OUTPUT: output }) },
      encoding: 'utf8',
    }).stdout.trim();
  };

  beforeAll(() => {
    work = fs.mkdtempSync(path.join(os.tmpdir(), 'pr-scope-'));
    git('init', '-q', '-b', 'main');
    commit('src/a.ts');
    git('tag', 'root');
    commit('src/later.ts');
  });
  afterAll(() => fs.rmSync(work, { recursive: true, force: true }));

  it('is what both workflows run, line for line, piped to the script', () => {
    const lines = ["files=''", LIST, `printf '%s\\n' "$files" | node scripts/pr-scope.mjs`];
    for (const wf of ['ci.yml', 'playwright.yml']) {
      const text = fs.readFileSync(path.resolve(__dirname, '../../.github/workflows', wf), 'utf8');
      const run = text.split('\n').map((l) => l.trim());
      const at = run.indexOf(lines[0]!);
      expect(run.slice(at, at + 3), wf).toEqual(lines);
    }
  });
  it("reads only the pull request's own files, not main's newer ones, and writes the output", () => {
    mergeOf('docs-pr', ['docs/follow-ups.md']);
    const output = path.join(work, '..', `pr-scope-output-${process.pid}.txt`);
    expect(scope('pull_request', output)).toBe('docs_only=true: its 1 file are docs only: the fast path');
    expect(fs.readFileSync(output, 'utf8')).toBe('docs_only=true\n');
    fs.rmSync(output);
  });
  it('gives a code pull request the full run', () => {
    mergeOf('code-pr', ['docs/x.md', 'src/b.ts']);
    expect(scope('pull_request')).toBe('docs_only=false: it changes src/b.ts');
  });
  it('gives a HEAD that is no merge commit, or a push run, the full run', () => {
    git('checkout', '-q', 'main');
    expect(scope('pull_request')).toBe('docs_only=false: the pull request changed no file');
    expect(scope('push')).toBe('docs_only=false: a push run always gets the full run');
  });
});
