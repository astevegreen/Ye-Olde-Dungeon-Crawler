// `node scripts/pr-scope.mjs`, the `changes` job of .github/workflows/ci.yml and playwright.yml: lists the files a pull
// request changes, prints `docs_only=true|false` and writes it to GITHUB_OUTPUT (scripts/lib/pr-scope.mjs decides).
// On a pull_request run, CI checks out the merge commit with its parents (fetch-depth: 2); its first parent is the
// base branch, so the merge's own diff is exactly what the pull request changes. Any other event, a HEAD that is no
// merge commit, or a git that fails gets the full run.
import { spawnSync } from 'node:child_process';
import { appendFileSync } from 'node:fs';
import { prScope } from './lib/pr-scope.mjs';

const git = (...args) => spawnSync('git', args, { encoding: 'utf8' });
const { GITHUB_EVENT_NAME = '', GITHUB_OUTPUT } = process.env;

function changedFiles() {
  const line = git('rev-list', '--parents', '-n', '1', 'HEAD');
  const parents = line.status === 0 ? line.stdout.trim().split(' ') : [];
  if (parents.length !== 3) return null;
  const r = git('diff', '--name-only', '--no-renames', parents[1], parents[0]);
  return r.status === 0 ? r.stdout.split('\n').filter(Boolean) : null;
}

const scope = prScope(GITHUB_EVENT_NAME === 'pull_request' ? changedFiles() : null, GITHUB_EVENT_NAME || 'unknown');
console.log(`docs_only=${scope.docsOnly}: ${scope.why}`);
if (GITHUB_OUTPUT) appendFileSync(GITHUB_OUTPUT, `docs_only=${scope.docsOnly}\n`);
