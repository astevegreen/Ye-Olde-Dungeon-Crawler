// PreToolUse guard for the reviewer agent's Bash and PowerShell (.claude/agents/reviewer.md): inspection
// commands only, and no redirect to a file. Permission rules match only a command's prefix; this reads every
// part of a chained command line, as the shell reads its words (bash or PowerShell, by tool), and refuses a
// command string it can't read (sh -c, pwsh -Command, cmd, eval). Split out of the sprint guard when the
// sprint machinery was archived (archive/sprints-2026-10/.claude/hooks/sprint-guard.mjs, its --read-only mode).
import { readFileSync } from 'node:fs';
import { readCommand } from './shell-reader.mjs';

const input = JSON.parse(readFileSync(0, 'utf8') || '{}');

function deny(reason) {
  process.stderr.write(`read-only-guard: ${reason}\n`);
  process.exit(2);
}

const read = readCommand(input.tool_input?.command, input.tool_name === 'PowerShell' ? 'powershell' : 'bash');
const { text, parts, words } = read;
if (read.refusal) deny(read.refusal);

// A `>` inside quotes is text (a grep pattern), not a redirect.
const unquoted = text.replace(/"[^"]*"|'[^']*'/g, '""');
if (/(^|[^0-9&])>{1,2}(?!\s*(&1|\/dev\/null))/.test(unquoted)) deny('the reviewer writes no files');
const ALLOWED = [
  ['git', 'diff'], ['git', 'log'], ['git', 'show'], ['git', 'status'], ['git', 'merge-base'],
  ['git', 'rev-parse'], ['git', 'branch', '--list'], ['git', 'ls-files'], ['git', 'grep'], ['git', 'fetch'],
  ['gh', 'issue', 'view'], ['gh', 'pr', 'view'], ['cd'],
  ['cat'], ['head'], ['tail'], ['grep'], ['rg'], ['ls'], ['wc'], ['sort'], ['uniq'], ['date'], ['echo'], ['pwd'],
];
for (const p of parts) {
  const w = words(p).filter((x, i, all) => !(x === '-C' || all[i - 1] === '-C' || x === '--no-pager'));
  // A refspec with `:` (main:main) writes a local branch; a plain fetch updates only origin's.
  if (w[0] === 'git' && w[1] === 'fetch' && w.some((x) => x.includes(':'))) deny('the reviewer fetches only origin\'s branches');
  const ok = ALLOWED.some((a) => a.every((x, i) => w[i] === x)) || (w[0] === 'sed' && w[1] === '-n');
  if (!ok) deny(`the reviewer runs inspection commands only, not \`${w.slice(0, 3).join(' ')}\``);
}

process.exit(0);
