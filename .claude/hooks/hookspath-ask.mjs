// PreToolUse (Bash|PowerShell): refuses a command that could point git's hooks elsewhere.
// Permission rules match `core.hooksPath` only as spelled (and a trailing ` *` also caught the plain read), so since
// 30 Nov 2026 no rule names the key and this hook alone guards it. Git reads config keys in any case
// (`core.hookspath`), the shells can build a key out of pieces (`core.hooks""Path`, `core.hooks$''Path`,
// `('core.hooks'+'Path')`, PowerShell's curly quotes and `@` splatting), and git also takes config from aliases,
// included files, hand-edited config files and the environment. So this hook refuses:
// - git config, -c or --config-env that names core.hooksPath, include.path, includeIf.<cond>.path, alias.* or
//   help.autocorrect in any spelling, or that holds anything it can't read (quotes, escapes, `$`, `@`, brackets,
//   globs), including a git call that a substitution or a block starts later in the line;
// - a line naming git and holding the key that it can't read in full, or a control character or an odd space;
// - a git config file (.git/config, ~/.gitconfig, any path ending in /config) touched by anything but a reader, and
//   any write (a redirect, tee, cp, mv, xargs, Set-Content, …) on a line naming .git, gitconfig, git's own paths
//   (`rev-parse --git-path`), or into a target with a glob;
// - include.path, includeIf, an [include] section, GIT_CONFIG_*, XDG_CONFIG_HOME, or setting HOME.
// A plain read, `git [-C dir] config [--get] core.hooksPath` in any case, runs as before. So does every other line.
// Input it can't parse is refused. The reason tells Claude how to rewrite a harmless command so the hook can read
// it. Until 30 Nov 2026 the hook asked instead, and every line it couldn't read waited for the owner's click.
// A heredoc with a quoted delimiter (`<<'EOF'`, so the shell expands nothing in it) fed to cat, tee, python or node
// is file content or another language, not shell: its body is left out, so a test file's `=> r?.unmount()` is not
// taken for a redirect into a glob. The body is still checked when it names the key, a git config place or an
// include, when the delimiter is unquoted, or when anything on the line could run it (`cat <<'EOF' | sh`).
// Out of its reach: a line where neither git nor the key is written out (`G=gi; ${G}t config …`), an alias already
// in a config file, a git option it doesn't know that takes the next word, a script file or heredoc body that runs
// git without naming the key or a git place, and a config file reached in another call (`cd .git` in one call,
// `echo … >> config` in the next). There, the checks the hooks would have run are still waiting in CI.
// One copy per repo, identical in all of them: the root keeps them in step (YODC, Terminal Dusk, the course,
// flashcards, Diagnoser).
import path from 'node:path';

const KEY = /hookspath(?![\w-])/i; // not this hook's own file or branch name
const RISKY_KEY = /^(?:core\.hookspath|include\.path|includeif\..*|alias\..*|help\.autocorrect)$/i;
// git's include keys and sections and the variables that point it at other config; then setting HOME, which moves
// ~/.gitconfig.
const INDIRECT = [
  /\binclude\.path\b|\bincludeif\.|\[\s*include|\bGIT_CONFIG\w*|\bXDG_CONFIG_HOME\b/i,
  /(?:^|[\s;&|(])(?:\$env:)?HOME\s*=|\bsetx\s+HOME\b|SetEnvironmentVariable\W+HOME\b/i,
];
const indirect = (s) => INDIRECT.some((pattern) => pattern.test(s));
// Characters a shell keeps inside a word but a reader takes for a space or skips: control characters, a lone
// carriage return, and Unicode spaces and marks such as U+00A0 and U+FEFF.
const span = (a, b = a) => `${String.fromCharCode(a)}-${String.fromCharCode(b)}`;
const ODD_CHAR = new RegExp(
  `[\x00-\x08\x0b\x0c\x0e-\x1f\x7f${[
    span(0xa0),
    span(0x1680),
    span(0x2000, 0x200f),
    span(0x2028, 0x202f),
    span(0x205f, 0x2060),
    span(0x3000),
    span(0xfeff),
  ].join('')}]|\r(?!\n)`,
);
// .git/config, ~/.gitconfig, /etc/gitconfig, or any path whose last part is config (`.gi?/config`, XDG's git/config).
const CONFIG_FILE =
  /\.git[\\/]+config\b|gitconfig\b|[\\/]config(?![\w.\\/-])|>>?\s*config(?![\w.\\/-])/i;
// No pattern here may read on to the end of a line from each of many places it could start: on a long enough line
// that outlasts the hook's timeout.
// Where git keeps its config: .git (not .github or .gitignore), gitconfig, git's own path queries, or a glob next to
// `.g` (`.g*/c*`). DOT_G takes a path segment from its first `.g`, and the glob is looked for in that.
const GIT_PLACE =
  /\.git(?![\w-])|gitconf|--(?:git-path|git-dir|git-common-dir|absolute-git-dir)\b/i;
const DOT_G = /\.g[^\s\\/]*/gi;
const GLOB = /[?*[]/;
// A redirect into a word that holds a glob. It reads no further than the next `>`, which starts a match of its own.
const GLOB_REDIRECT = />\s*[^\s>?*[]*[?*[]/;
const wholeWord = (list) => new RegExp(String.raw`\b(?:${list.join('|')})\b`, 'i');
// Commands that write to a path they are given, so a glob after one may be its target. The other writers count only
// on a line that names a git place.
const COPIERS =
  'tee cp copy mv move ln install ac sc add-content set-content out-file copy-item move-item'.split(
    ' ',
  );
const COPIER = wholeWord(COPIERS);
const WRITER = wholeWord([...COPIERS, 'xargs', 'dd', 'ni', 'new-item', 'rename-item']);
const IO_FILE = /\[(?:system\.)?io\.file\]/i;
// Redirects that write nothing: 2>&1, >/dev/null, 2>$null, >nul. Their digits are taken from the first one only.
const NULL_REDIRECT = /(?:(?<!\d)\d+)?>>?\s*(?:&\d+|\/dev\/null|\$null|nul)(?![\w./\\-])/gi;
const READERS = new Set(
  'cat type get-content gc head tail less more grep rg select-string sls ls dir get-childitem gci cd set-location sl test-path stat wc file get-item gi'.split(
    ' ',
  ),
);
const NAMES_GIT = /\bgit(?:config)?\b/i; // git, .git/config, ~/.gitconfig
// The git command as one word: git, git.exe, a path to it, or the start of `$(git`, `(git` or `{git`.
const GIT = /(?:^|[\\/({])git(?:\.exe)?$/i;
// git glued to a variable or a substitution, such as `git${IFS}config`: nobody can read what it runs.
const GIT_GLUED = /(?:^|[\\/({])git(?:\.exe)?[$`{@]/i;
// git's options that take the next word: -C dir, -c key=value, --git-dir dir, and so on.
const GIT_OPTION_ARG =
  /^(?:-C|-c|--git-dir|--work-tree|--namespace|--super-prefix|--config-env|--attr-source)$/;
// After every spelling of the key becomes `core.hooksPath`, a read is git, optional `-C dir`, config, read-only
// options or the `get` subcommand, then the key last. Case matters here: `-c core.hooksPath=x` sets it.
const READ_OPTIONS =
  'get --get --get-all --show-origin --show-scope --local --global --system --worktree --includes --no-includes --null -z'.split(
    ' ',
  );
const READ = new RegExp(
  String.raw`^git(?:\s+-C\s+[^\s-]\S*)*\s+config(?:\s+(?:${READ_OPTIONS.join('|')}))*\s+core\.hooksPath$`,
);
// Redirects whose target can't hide a command: 2>&1, 2>/dev/null, 2>$null, > out.txt.
const SAFE_REDIRECT = /\s\d*>>?\s*(?:&\d+|\$null|[\w./\\:~-]+)(?=$|[\s;|&])/gi;
const UNREADABLE = /["'`$@(){}[\]<>^?*‘-‟]/;
const PARTS = /&&|\|\||[;|&\n\r]/;
const PARTS_ALL = new RegExp(PARTS.source, 'g');
const WORDS = /[ \t]+/;
// Line continuations, then the quotes and escapes the shells drop from a word: Bash's quotes and backslash,
// PowerShell's backtick and curly quotes, cmd's caret.
const joinLines = (s) => s.replace(/[\\`^]\r?\n/g, '');
const unquoted = (s) => s.replace(/["'`\\^‘-‟]/g, '');
const dequoted = (s) => s.replace(/["'`‘-‟]/g, '');
const isRead = (s) =>
  READ.test(
    s
      .trim()
      .replace(/[ \t]+/g, ' ')
      .replace(/\bcore\.hookspath\b/gi, 'core.hooksPath'),
  );

// A git config file touched by a command other than a reader, or written through a redirect.
function touchesConfigFile(line) {
  for (const part of line.split(PARTS)) {
    if (!CONFIG_FILE.test(unquoted(part)) && !CONFIG_FILE.test(dequoted(part))) continue;
    const first = unquoted(part.trim().split(WORDS)[0] ?? '').toLowerCase();
    const writes = />/.test(part.replace(NULL_REDIRECT, ''));
    if (writes || (!READERS.has(first) && !GIT.test(first))) return true;
  }
  return false; // git's own options (`git config --file …`) are judged by gitAsks
}

// `sed -i`: a word ending in `sed`, then option words, one of which holds an `i`.
function sedInPlace(text) {
  let options = false;
  for (const word of text.split(/\s+/)) {
    if (options && word.length > 1 && word.startsWith('-')) {
      if (/i/i.test(word)) return true;
    } else options = /\bsed$/i.test(word);
  }
  return false;
}

const writes = (text) =>
  text.includes('>') || WRITER.test(text) || IO_FILE.test(text) || sedInPlace(text);

const namesGitPlace = (text) =>
  GIT_PLACE.test(text) || (text.match(DOT_G) ?? []).some((segment) => GLOB.test(segment));

// A write whose target holds a glob: `>> .g*/c*`, `tee -a x/conf?g`, `cp h .gi?/config`.
function writesGlob(line) {
  if (GLOB_REDIRECT.test(line)) return true;
  return line.split(/[|;&\n]/).some((command) => {
    const copier = COPIER.exec(command);
    return copier !== null && GLOB.test(command.slice(copier.index));
  });
}

// A write on a line that names where git keeps its config, or into a path with a glob.
function writesGitPlace(line) {
  if (!writes(line.replace(NULL_REDIRECT, ''))) return false;
  return namesGitPlace(unquoted(line)) || namesGitPlace(line) || writesGlob(line);
}

// A word holding quotes, an escape or an expansion can't be vouched for, whatever it spells.
const unsure = (w) => UNREADABLE.test(w) || w.includes('\\');
const setsRisky = (raw) => unsure(raw) || RISKY_KEY.test(unquoted(raw).split('=')[0]);

// True when one of git's own options sets config that the hook can't vouch for: `raw` is the word as written,
// `option` the same without quotes and escapes, `next` the word after it.
function optionAsks(raw, option, next) {
  const attached = /^-c(.+)$/.exec(option) ?? /^--config-env=(.+)$/.exec(option);
  if (attached) return unsure(raw) || setsRisky(attached[1]);
  return (option === '-c' || option === '--config-env') && setsRisky(next);
}

// True when the git call at `words[at]` sets config that the hook can't vouch for.
function callAsks(words, at) {
  let i = at + 1;
  // Options are read as git gets them, quotes and escapes taken out: `\-c` is -c.
  for (; i < words.length && unquoted(words[i]).startsWith('-'); i++) {
    const option = unquoted(words[i]);
    if (optionAsks(words[i], option, words[i + 1] ?? '')) return true;
    if (GIT_OPTION_ARG.test(option)) i++;
  }
  const sub = words[i];
  if (sub === undefined) return false;
  if (unsure(sub)) return true; // `git $(…)`, `git co""nfig`, PowerShell's `git @args`
  if (sub.toLowerCase() !== 'config') return false;
  const rest = words.slice(i + 1);
  if (rest.some((w) => unsure(w) || /^(?:--edit|-e)$/.test(w))) return true;
  return rest.some((w) => RISKY_KEY.test(w)) && !isRead(words.slice(at).join(' '));
}

// The first git call in `part`, and any later one that a substitution or a block starts (`git status $(git …)`).
// A later `git` inside a quoted commit message starts nothing, so it is left alone.
function gitAsks(part) {
  const words = part.trim().split(WORDS);
  if (words.some((w) => GIT_GLUED.test(w))) return true;
  const isGit = (w) => GIT.test(dequoted(w)) || GIT.test(unquoted(w));
  const first = words.findIndex(isGit);
  if (first < 0) return false;
  return words.some(
    (w, i) => (i === first || (i > first && isGit(w) && /[({`]/.test(w))) && callAsks(words, i),
  );
}

// A heredoc operator, `<<-` or `<<` (not `<<<`), and its delimiter word. As in Bash, any quote or backslash in the
// word ('EOF', "EOF", \EOF, E'O'F) makes the body literal, and the delimiter is the word without them.
const HEREDOC = /(?<!<)<<(-?)[ \t]*([^\s;&|<>()]+)/g;
const QUOTING = /['"\\]/;
// The programs whose heredoc is data to them: written to a file (cat, tee) or read as Python or JavaScript.
const DATA_TAKER = /^(?:cat|tee|python[\d.]*|py|node)$/;
// A shell, or a program that starts one, anywhere on the line could run the body (`cat <<'EOF' | sh`,
// `cat > f <<'EOF' && bash f`), so the body is read as shell.
const RUNNERS = new Set(
  'bash sh zsh dash ksh fish pwsh powershell cmd eval source . exec xargs env sudo wsl git command builtin nohup time nice timeout watch start-process invoke-expression iex'.split(
    ' ',
  ),
);
// A body that names any of these goes through every check, whoever reads it.
const BODY_NAMES_GIT =
  /hookspath(?![\w-])|\.git(?![\w-])|gitconf|--(?:git-path|git-dir|git-common-dir|absolute-git-dir)\b/i;

// A program word as a bare lower-case name: no quotes, path or .exe.
function programName(word) {
  const name = dequoted(word).replace(/\\/g, '/');
  return name
    .slice(name.lastIndexOf('/') + 1)
    .replace(/\.exe$/i, '')
    .toLowerCase();
}

// The program a part of a line runs: its first word after `(`, `{` and VAR=value, as a bare lower-case name.
function programOf(part) {
  const words = part
    .trim()
    .replace(/^[({\s]+/, '')
    .split(WORDS)
    .filter(Boolean);
  return programName(words.find((w) => !/^\w+=/.test(w)) ?? '');
}

// The programs the heredoc operators of one command are fed to, each the program of the text from the command's
// `start` up to the operator: `first` for the operator at `at`, then `later(index)` for each later one, in order.
// Past the first operator only the program word can change. Either a space or tab ended it, and it stays, or it runs on
// up to the later operator and only its last path segment counts, so each call reads only what is new.
function programsFed(line, start, at) {
  const part = line.slice(start, at);
  const first = programOf(part);
  const words = /[^ \t]+/g;
  words.lastIndex = /^[({\s]*/.exec(part)[0].length;
  let word = words.exec(part);
  while (word && /^\w+=/.test(word[0])) word = words.exec(part);
  if (!word) return { first, later: () => '' }; // no program word, so `first` is '' and nothing is data
  const wordStart = start + word.index;
  let fixed = wordStart + word[0].length < at ? programName(word[0]) : null;
  let pos = at; // read up to here
  let slash = wordStart + Math.max(word[0].lastIndexOf('/'), word[0].lastIndexOf('\\'));
  const later = (index) => {
    for (; fixed === null && pos < index; pos++) {
      const c = line[pos];
      if (c === ' ' || c === '\t') fixed = programName(line.slice(wordStart, pos));
      else if (c === '/' || c === '\\') slash = pos;
    }
    return fixed ?? programName(line.slice(Math.max(slash + 1, wordStart), index).trimEnd());
  };
  return { first, later };
}

// The line a heredoc body ends on, from `from` on, or -1. `<<-` lets tabs come before the delimiter.
function endLine(lines, from, delimiter, tabs) {
  for (let j = from; j < lines.length; j++) {
    const text = lines[j].replace(/\r$/, '');
    if ((tabs ? text.replace(/^\t+/, '') : text) === delimiter) return j;
  }
  return -1;
}

// The heredocs line `i` opens: the line the last body ends on (-1 when one never ends), and whether every body is
// data. Null when the line opens none.
// One pass: the operators, the separators between commands and each command's program word are read once, in order.
function heredocsAt(lines, i) {
  const line = lines[i];
  const ops = [...line.matchAll(HEREDOC)];
  if (!ops.length) return null;
  let data = !line.split(PARTS).some((part) => RUNNERS.has(programOf(part)));
  const partEnds = [...line.matchAll(PARTS_ALL)].map((sep) => sep.index + sep[0].length);
  let next = 0; // the first separator not yet passed
  let start = 0; // where the command holding the operator starts
  let fed = null; // that command's programs, once its first operator is read
  let end = i;
  for (const op of ops) {
    while (next < partEnds.length && partEnds[next] <= op.index) start = partEnds[next++];
    let name;
    if (fed?.start === start) name = data ? fed.later(op.index) : '';
    else {
      fed = { start, ...programsFed(line, start, op.index) };
      name = fed.first;
    }
    data &&= QUOTING.test(op[2]) && DATA_TAKER.test(name);
    end = endLine(lines, end + 1, op[2].replaceAll(/['"\\]/g, ''), op[1] === '-');
    if (end < 0) return { end, data: false };
  }
  return { end, data };
}

// The command with the bodies of its data heredocs taken out (see the header). Anything it can't follow, such as an
// operator with no end line, leaves the command as written.
export function withoutDataHeredocs(command) {
  const lines = command.split('\n');
  const out = [];
  let i = 0;
  while (i < lines.length) {
    out.push(lines[i]);
    const heredocs = heredocsAt(lines, i);
    if (heredocs?.end < 0) return command;
    const next = heredocs ? heredocs.end + 1 : i + 1;
    const body = lines.slice(i + 1, next);
    const text = body.join('\n');
    if (!heredocs?.data || BODY_NAMES_GIT.test(text) || indirect(text)) out.push(...body);
    i = next;
  }
  return out.join('\n');
}

// A continuation is a backslash in Bash, a backtick in PowerShell, a caret in cmd, and the hook can't tell which shell
// reads the line (`echo x^` then `git -c alias.x=y status` is two commands in Bash), so the command is read as written
// and joined, and either reading can refuse. Two linear passes.
export function verdict(command) {
  const text = withoutDataHeredocs(command);
  return inspect(text) ?? inspect(joinLines(text));
}

// 'deny', or null to leave the command to the permission rules.
function inspect(line) {
  const flat = unquoted(line);
  if (indirect(flat) || indirect(line)) return 'deny';
  if (touchesConfigFile(line) || writesGitPlace(line)) return 'deny';
  if (!NAMES_GIT.test(line) && !NAMES_GIT.test(flat)) return null;
  if (ODD_CHAR.test(line)) return 'deny';
  const plain = line.replace(SAFE_REDIRECT, ' ');
  if (KEY.test(flat)) {
    if (UNREADABLE.test(plain)) return 'deny';
    for (const part of plain.split(PARTS))
      if (KEY.test(unquoted(part)) && !isRead(part)) return 'deny';
  }
  return plain.split(PARTS).some(gitAsks) ? 'deny' : null;
}

async function readInput() {
  let raw = '';
  for await (const chunk of process.stdin) raw += chunk;
  return JSON.parse(raw);
}

// Run as the hook; imported by the tests, it only exports. The file name is compared, not the full path, so a short
// name or another drive-letter case in the path can't switch the hook off.
if (/^hookspath-ask\.mjs$/i.test(path.basename(process.argv[1] ?? ''))) {
  let decision;
  try {
    const input = await readInput();
    decision = verdict(String(input.tool_input?.command ?? ''));
  } catch {
    decision = 'deny';
  }
  if (decision === 'deny') {
    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: {
          hookEventName: 'PreToolUse',
          permissionDecision: 'deny',
          permissionDecisionReason:
            "Refused: this could point git's hooks elsewhere (core.hooksPath in some spelling, git config the hook can't read, a git config file, or config from an include or the environment). If it doesn't change git's hook path, rewrite it so the hook can read it: write file content with the Write or Edit tool instead of a heredoc or inline script, run one command per call without cd, and read the key with plain `git config --get core.hooksPath`. Changing core.hooksPath or git's config includes is the owner's: give them the exact command.",
        },
      }),
    );
  }
}
