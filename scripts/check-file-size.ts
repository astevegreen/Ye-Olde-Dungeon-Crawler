import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { findOnPath } from './playtest/session.mjs';

/**
 * New-file size cap (ARCHITECTURE.md §7.2; docs/architecture/quality-gates.md, "New-file size cap").
 *
 * Compares the working tree with the branch's base:
 *  - a source file the change adds fails when it is over CAP lines;
 *  - a file that already existed never fails: one over CAP that grew prints a warning, so a small
 *    fix to a long file never forces a split. A renamed file already existed, as long as git still
 *    sees the rename (half of it unchanged).
 *
 * On a pull request CI checks out the merge commit, whose first parent is the base branch, so the
 * job needs `fetch-depth: 2`. Anywhere else the base is where the branch left origin/main, and
 * files not yet committed count too.
 */

const CAP = 600;

/** Code and styles; data (.json), docs, lockfiles and snapshots have other extensions. */
const SOURCE = /\.(?:[cm]?[jt]sx?|css|html)$/;
/** Not source: retired code, docs, test data, and what a build or a package manager writes. */
const NOT_SOURCE = /(?:^(?:archive|docs|dist|tests\/fixtures)|(?:^|\/)(?:__fixtures__|__snapshots__|node_modules|vendor))\//;
const isSource = (file: string): boolean => SOURCE.test(file) && !NOT_SOURCE.test(file);

const GIT = findOnPath('git');
let env = process.env;
const git = (...args: string[]): string =>
  execFileSync(GIT, args, { env, encoding: 'utf-8', maxBuffer: 1 << 26, stdio: ['ignore', 'pipe', 'pipe'] });

/** The commit to compare with, or null where there is none. On a pull request a missing base throws instead. */
function findBase(): string | null {
  if (process.env.GITHUB_EVENT_NAME === 'pull_request') {
    git('rev-parse', '--verify', 'HEAD^2'); // a merge commit, or HEAD^1 is not the base
    return git('rev-parse', '--verify', 'HEAD^1').trim();
  }
  try {
    return git('merge-base', 'origin/main', 'HEAD').trim();
  } catch {
    return null;
  }
}

function lineCount(file: string): number {
  const text = fs.readFileSync(file, 'utf-8');
  return text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
}

interface Changed {
  file: string;
  /** Lines added minus lines deleted. */
  grew: number;
}

/**
 * Runs `work` on a copy of the index that also names the untracked files: `git diff` pairs a rename only between
 * paths the index knows, so a plain `mv` would read as a new file. The real index is never written.
 */
function withUntracked<T>(work: () => T): T {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'check-file-size-'));
  const index = path.join(dir, 'index');
  try {
    fs.copyFileSync(git('rev-parse', '--git-path', 'index').trim(), index);
    env = { ...process.env, GIT_INDEX_FILE: index };
    git('add', '--intent-to-add', '--all', '.');
    return work();
  } finally {
    env = process.env;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Files that existed at the base, by their present name. `-z` prints a rename as `added deleted <empty>`, old, new. */
function changedFiles(base: string): Changed[] {
  const fields = git('diff', '--numstat', '-z', '-M', '--diff-filter=MR', base).split('\0');
  const changed: Changed[] = [];
  for (let i = 0; i < fields.length - 1; i++) {
    const [added, deleted, name] = fields[i]!.split('\t');
    if (!name) i += 2;
    changed.push({ file: name || fields[i]!, grew: Number(added) - Number(deleted) });
  }
  return changed;
}

/** On GitHub the line also shows on the pull request's checks page. */
function report(level: 'error' | 'warning', message: string): void {
  const line = message.replace(/[\r\n]/g, ' ');
  console.log(process.env.GITHUB_ACTIONS === 'true' ? `::${level}::${line}` : `${level}: ${line}`);
}

const base = findBase();
if (base === null) {
  console.log('File size: no origin/main to compare with, nothing checked (the pull request checks it).');
} else {
  const { added, changed } = withUntracked(() => ({
    added: git('diff', '--name-only', '-z', '-M', '--diff-filter=A', base).split('\0').filter(Boolean),
    changed: changedFiles(base),
  }));
  const tooLong = added.filter(isSource).map((file) => ({ file, lines: lineCount(file) })).filter((f) => f.lines > CAP);
  const grown = changed
    .filter((f) => f.grew > 0 && isSource(f.file))
    .map((f) => ({ ...f, lines: lineCount(f.file) }))
    .filter((f) => f.lines > CAP);

  for (const f of grown) report('warning', `${f.file} grew by ${f.grew} to ${f.lines} lines (over ${CAP}); allowed, since the file already existed`);
  for (const f of tooLong) report('error', `${f.file} is new and has ${f.lines} lines; a new source file may have at most ${CAP}: split it`);
  if (tooLong.length > 0) process.exitCode = 1;
  else console.log(`✓ File size: no new source file over ${CAP} lines (${added.length} new files against ${base.slice(0, 8)}).`);
}
