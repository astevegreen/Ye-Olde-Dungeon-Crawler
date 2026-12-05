// `<file list> | node scripts/pr-scope.mjs`, the `changes` job of .github/workflows/ci.yml and playwright.yml: reads the
// files a pull request changes, one per line, prints `docs_only=true|false` and writes it to GITHUB_OUTPUT
// (scripts/lib/pr-scope.mjs decides). The job lists them from the merge commit CI checks out (fetch-depth: 2): its
// first parent is the base branch, so the merge's own diff is exactly what the pull request changes. It runs no
// command itself. Any other event, or an empty list (no merge commit, nothing to read), gets the full run.
import { appendFileSync, readFileSync } from 'node:fs';
import { prScope } from './lib/pr-scope.mjs';

const { GITHUB_EVENT_NAME = '', GITHUB_OUTPUT } = process.env;

function changedFiles() {
  try {
    return readFileSync(0, 'utf8')
      .split('\n')
      .map((f) => f.trim())
      .filter(Boolean);
  } catch {
    return null;
  }
}

const scope = prScope(GITHUB_EVENT_NAME === 'pull_request' ? changedFiles() : null, GITHUB_EVENT_NAME || 'unknown');
console.log(`docs_only=${scope.docsOnly}: ${scope.why}`);
if (GITHUB_OUTPUT) appendFileSync(GITHUB_OUTPUT, `docs_only=${scope.docsOnly}\n`);
