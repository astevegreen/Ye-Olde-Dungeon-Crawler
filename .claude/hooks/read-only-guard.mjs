// PreToolUse guard for the reviewer agent's Bash and PowerShell (.claude/agents/reviewer.md): inspection
// commands only, and no redirect to a file. Permission rules match only a command's prefix; this reads every
// part of a chained command line, as the shell reads its words (bash or PowerShell, by tool), and refuses a
// command string it can't read (sh -c, pwsh -Command, cmd, eval). Split out of the sprint guard when the
// sprint machinery was archived (archive/sprints-2026-10/.claude/hooks/sprint-guard.mjs, its --read-only mode).
// The forms of sed, cd, git -C and git's options follow Terminal Dusk's tools/hooks/bash-guard.mjs --read-only.
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs';
import path from 'node:path';
import { readCommand } from './shell-reader.mjs';

const input = JSON.parse(readFileSync(0, 'utf8') || '{}');
const cwd = input.cwd ?? process.cwd();
const PS = input.tool_name === 'PowerShell';

function deny(reason) {
  process.stderr.write(`read-only-guard: ${reason}\n`);
  process.exit(2);
}
// Only exit 2 refuses: a crash (a .git link that leads nowhere) would let the command through.
process.on('uncaughtException', (e) => deny(`could not check this command (${e.message})`));

const read = readCommand(input.tool_input?.command, PS ? 'powershell' : 'bash');
const { text, parts, words } = read;

// sed prints line ranges only: `sed -n 5p`, `sed -n '10,40p;60,99p' file`. Any other script could write a file (w), run
// a command (e) or edit in place (-i), and a word the shell expands could turn into one. So no `$` for the last line:
// the quotes around a word are gone here, and `$p` without them is a variable.
const SED_RANGE = /^\d+(,\+?\d+)?p$/;
const sedPrints = (args) =>
  args[0] === '-n' && (args[1] ?? '').split(';').every((s) => SED_RANGE.test(s)) && args.slice(2).every((a) => /^[^-]/.test(a) && !/["'`$*?[{(\\]/.test(a));

// The .git folder that `dir` and its worktrees share, found as git finds it, or null outside a repository. A worktree's
// .git is a file naming its own folder, whose commondir file names the shared one. A bare repository inside this one is
// a repository of its own, with its own config.
function sharedGitDir(dir) {
  for (let at = realpathSync.native(dir); ; at = path.dirname(at)) {
    if (['HEAD', 'objects', 'refs'].every((f) => existsSync(path.join(at, f)))) return at;
    const link = path.join(at, '.git');
    if (existsSync(link)) {
      if (statSync(link).isDirectory()) return realpathSync.native(link);
      const own = path.resolve(at, readFileSync(link, 'utf8').replace(/^gitdir:/, '').trim());
      const common = path.join(own, 'commondir');
      return realpathSync.native(existsSync(common) ? path.resolve(own, readFileSync(common, 'utf8').trim()) : own);
    }
    if (path.dirname(at) === at) return null;
  }
}
let moved = false; // a cd came earlier on the line
// A folder of this repository or of one of its worktrees, written out in full: any other repository's config could name
// programs that a plain `git diff` or `git status` runs. A relative path counts only before any cd.
function ownFolder(word) {
  if (!word || /(^[-~])|["'`$*?[{]/.test(word)) return false;
  const dir = process.platform === 'win32' ? word.replace(/^\/([a-z])(?=\/|$)/i, '$1:/') : word;
  if (moved && !path.isAbsolute(dir)) return false;
  const abs = path.resolve(cwd, dir);
  if (!existsSync(abs) || !statSync(abs).isDirectory() || realpathSync.native(abs).split(/[\\/]/).some((part) => part.toLowerCase() === '.git')) return false;
  const own = sharedGitDir(cwd);
  return own !== null && sharedGitDir(abs) === own;
}

// git's words without its global options: --no-pager, and one -C into this repository.
function withoutGlobals(w) {
  let i = 1;
  let folder = false;
  while (w[i] === '--no-pager' || (w[i] === '-C' && !folder)) {
    if (w[i] === '-C') {
      folder = true;
      i++;
      if (!ownFolder(w[i])) deny(`git -C takes a folder of this repository or its worktrees, written out, not \`${w[i] ?? ''}\``);
    }
    i++;
  }
  return ['git', ...w.slice(i)];
}

// git options that write a file (--output, which git may take shortened) or run a program: grep's pager (-O,
// --open-files-in-pager) and fetch's --upload-pack.
const GIT_WRITES_OR_RUNS = /^--(ou[tpu]*(=|$)|op|upl)/;
const GREP_PAGER = /^-[^-ef]*O/;
// A git word the shell may turn into such an option: a variable or braces before a dash or in an option's name, or
// anything PowerShell computes or splats.
const MAY_BE_OPTION = PS ? /[$(]|^@/ : /^[${].*-|^-[^=]*[$`{]/s;
function checkGit(w) {
  // An empty word may be a message flag's value the reader blanked (`git diff -m '--output=x'`).
  if (w.some((x) => x === '' || (x !== '2>$null' && MAY_BE_OPTION.test(x)))) deny("git's options must be written out, not built by the shell");
  if (w.some((x) => GIT_WRITES_OR_RUNS.test(x) || (w[1] === 'grep' && GREP_PAGER.test(x)))) deny('git options that write a file or run a program are not allowed');
  // A refspec with `:` (main:main) writes a local branch; a plain fetch updates only origin's.
  if (w[1] === 'fetch' && w.some((x) => x.includes(':'))) deny('the reviewer fetches only origin\'s branches');
}

// A part with its strings emptied, so only what the shell itself reads is left.
const bare = (p) => p.replace(PS ? /"[^"]*"|'[^']*'/g : /\\["'\\]|"(?:[^"\\]|\\.)*"|'[^']*'/gs, (m) => (m.startsWith('\\') ? '' : '""'));
// Whether a part redirects to a file, whatever number stands before the >: any redirect but to &1 or the null device.
const toFile = (shell) =>
  shell.replace(/>\s*(?:&1|\/dev\/null)(?![\w./-])/g, '').replace(/(?<=[0-9&])>\$null(?![\w.])/g, '').includes('>');
const isEnvFile = (x) => /^\.env(\..*)?$/i.test(path.basename(x.replace(/^\d*<+/, '')));
if (read.refusal) deny(read.refusal);

// A `>` inside quotes is text (a grep pattern), not a redirect.
const unquoted = text.replace(/"[^"]*"|'[^']*'/g, '""');
if (/(^|[^0-9&])>{1,2}(?!\s*(&1|\/dev\/null))/.test(unquoted)) deny('the reviewer writes no files');
const ALLOWED = [
  ['git', 'diff'], ['git', 'log'], ['git', 'show'], ['git', 'status'], ['git', 'merge-base'],
  ['git', 'rev-parse'], ['git', 'branch', '--list'], ['git', 'ls-files'], ['git', 'grep'], ['git', 'fetch'],
  ['gh', 'issue', 'view'], ['gh', 'pr', 'view'],
  ['cat'], ['cut'], ['head'], ['tail'], ['grep'], ['rg'], ['ls'], ['wc'], ['sort'], ['uniq'], ['date'], ['echo'], ['pwd'],
];
const CHECKED = new Set(['git', 'sed', 'cd']); // the commands whose words are checked, so the shell may not build them
const checked = parts.some((p) => CHECKED.has(words(p)[0]));
// What the shell expands on the line: all of it but single-quoted text and escaped characters.
const ESCAPED = PS ? /`./g : /\\./gs;
const LITERAL_OR_DOUBLE = PS ? /'[^']*'|"[^"]*"/g : /\\.|'[^']*'|"(?:[^"\\]|\\.)*"/gs;
const expanded = text.replace(LITERAL_OR_DOUBLE, (m) => (m.startsWith('"') ? m.replace(ESCAPED, '') : ''));
// In bash any expansion: a variable may hold an option (`$_`, `${x:=--output=y}`) or split a word before one (`HEAD$IFS--output=y`).
if (checked && (PS ? /\$\(/ : /\$[\w{(*@#?!$-]|`/).test(expanded)) deny('no variables, $(…) or backticks on a line with git, sed or cd: write the value out');
// PowerShell reads curly quotes as quotes; the reader keeps them in the word, where they would hide a leading dash,
// and a straight quote may close one, which would hide a whole command.
if (PS && /[\u2018-\u201f]/.test(text)) deny('no curly quotes in PowerShell');

for (const p of parts) {
  const shell = bare(p);
  if (toFile(shell)) deny('the reviewer writes no files');
  if (/[<>]\(/.test(shell)) deny('no <(…) or >(…): run the command on its own');
  let w = words(p);
  const [name, ...args] = w;
  if (CHECKED.has(name) && !PS && shell.includes('$""')) deny("no $'…' or $\"…\" in a git, sed or cd command: write the text out");
  if (name === 'git') {
    w = withoutGlobals(w);
    checkGit(w);
  }
  if ((name === 'cut' || name === 'sed') && args.some(isEnvFile)) deny('.env files hold secrets and must not be read');
  if (name === 'cd') {
    if (args.length !== 1 || !ownFolder(args[0])) deny('cd takes one folder of this repository or its worktrees, written out in full after an earlier cd');
    moved = true;
    continue;
  }
  if (name === 'sed') {
    if (!sedPrints(args)) deny("sed prints line ranges only: sed -n '10,40p;60,99p' <file>");
    continue;
  }
  if (!ALLOWED.some((a) => a.every((x, i) => w[i] === x))) deny(`the reviewer runs inspection commands only, not \`${w.slice(0, 3).join(' ')}\``);
}

process.exit(0);
