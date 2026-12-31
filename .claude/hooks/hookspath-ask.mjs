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
// A plain read, `git [-C dir] config [--get] core.hooksPath` in any case, runs, also next to other commands, and so
// does a search for the key (grep, cat, `git grep`). So does every other line.
// Input it can't parse is refused. The reason tells Claude how to rewrite a harmless command so the hook can read
// it. Until 30 Nov 2026 the hook asked instead, and every line it couldn't read waited for the owner's click.
// Text in quotes is no redirect, pipe or glob, so `grep '<[^>]*>'` or a `sed` script that holds `.get?.()` passes
// (30 Dec 2026: most refusals were such lines). That holds only when every program on the line is on a short list of
// known ones (TEXT_ONLY, CODE and the lists beside them) and readQuotes can follow the quotes as Bash or PowerShell
// does. On any other line everything counts as written, quoted or not. sed, awk, python and node can run what their
// quotes hold, so there the copies, git calls and key inside the quotes still count, and a redirect in them does when
// the code starts a shell. After a write or a copy command, in quotes or not, .git and the globs that usually spell
// it (SPELLS_GIT, DOT_GLOB) count in quotes too, and so does a `git config` or `git clone` call the hook can't vouch
// for. A line that names the key and could write any file is read as written (KEY_WRITERS). To allow another program,
// add it to a list only if it can never run its arguments or input, and to KEY_WRITERS if it can write a file.
// A heredoc with a quoted delimiter (`<<'EOF'`, so the shell expands nothing in it) fed to cat, tee, python or node
// is file content or another language, not shell: its body is left out, so a test file's `=> r?.unmount()` is not
// taken for a redirect into a glob. The body is still checked when it names the key, a git config place or an
// include, when the delimiter is unquoted, or when anything on the line could run it (`cat <<'EOF' | sh`).
// Out of its reach: a line where neither git nor the key is written out (`G=gi; ${G}t config …`), an alias already
// in a config file, a git option it doesn't know that takes the next word, a script file, a heredoc body or another
// language's quoted code (`python -c "…"`) that runs git without naming the key or a git place, and a config file
// reached in another call (`cd .git` in one call, `echo … >> config` in the next). There, the checks the hooks would
// have run are still waiting in CI.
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
const span = (a, b = a) => `${String.fromCodePoint(a)}-${String.fromCodePoint(b)}`;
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
// The same in quotes: .git, gitconfig, or a glob that can match them, and not `.get?.()` or `.glob("*")`.
const SPELLS_GIT = /\.git(?![\w-])|gitconf|\.g(?:i|it\w*)?[?*[{]/i;
// A path segment that starts with a dot and then a glob, which can match .git (`.[g]it`, `.?it`, `.*/config`), but not
// jq's `.[]`, `.[0]` or `.["name"]`. On a line that writes it counts in quotes too, whatever program is given it.
const DOT_GLOB = /(?:^|[\s\\/'"=({,;])\.(?:[?{]|\[(?!\]|\d+\]|["'])|\*+\/)/;
// What code calls to start a shell.
const STARTS_SHELL = /\b(?:(?:ba|z|da)?sh|system|popen|subprocess|child_process)\b/i;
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
const FIRST_WRITE = new RegExp(`>|${WRITER.source}|${IO_FILE.source}`, 'i');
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
// git glued to a variable or a substitution, such as `git${IFS}config`: nobody can read what it runs. `git@host` is
// one plain word in both shells.
const GIT_GLUED = /(?:^|[\\/({])git(?:\.exe)?(?:[$`{]|@(?!\w))/i;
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

// The programs to which quoted text is only text: none can run it, or write to a path in it. The hook reads quotes only
// on a line where every program is known, and any other line as written, so a program missing here costs a false
// refusal and never a pass.
const words = (list) => new Set(list.split(' '));
const TEXT_ONLY = words(
  ': [ [[ basename break cat cd cmp comm continue curl cut cygpath date df diff dirname done du echo esac exit false fi file for case grep head jq ls md5sum mkdir mktemp nl paste pgrep printf ps pwd read readlink realpath rm rmdir seq sha256sum sleep stat tac tail test touch tr true uniq wait wc',
);
const TEXT_ONLY_POWERSHELL = words(
  'cat dir echo else foreach-object gc gci get-childitem get-content get-item get-location if ls measure-object out-null pwd resolve-path select-object select-string sls sort-object test-path where-object write-host write-output',
);
const GIT_TEXT_ONLY = words(
  'add blame branch cat-file check-ignore checkout cherry-pick commit config describe diff for-each-ref init log ls-files ls-tree merge merge-base remote reset restore revert rev-list rev-parse rm shortlog show stash status switch tag worktree',
);
// These have an option that runs a program, so nothing in their words may be left for the shell to expand.
const GIT_WITH_RUNNER = words('fetch grep pull push');
const WITH_RUNNER = words('find rg sort');
const RUNNER_OPTION = /^(?:-[^-]*O|--(?:op|upl|rece|ex|pre|compress)|-(?:exec|ok|f))/;
const GH_TEXT_ONLY = words('api issue label pr release run search workflow');
// Programs whose quoted text is code. It may start any program, but a `>` in it is seldom a redirect.
const CODE = words('awk gawk node py python python3 sed tsx');
const SCRIPT_RUNNER = words('node py python python3 tsx');
const SED_PRINTS = /^-n ["']?[\d,+]+p(?:;[\d,+]+p)*["']?(?: [^-]|$)/; // `sed -n 10,20p file`
const CHECKERS = words('eslint mypy playwright prettier pytest ruff tsc vitest');
const PACKAGE_SCRIPTS = words(
  'add build ci format gate i install lint ls run test typecheck view why',
);
// What may come before a program, and `pnpm` with only options that leave its command in place.
const PNPM = String.raw`^p?npm (?:(?:-C|-F|--dir|--filter) [^\s-]\S* |--filter=\S+ |-r )*`;
const WRAPPERS = [
  /^time (?=[^-])/,
  /^timeout \d+[a-z]? /,
  /^uv run (?:(?:--frozen|--locked|--no-sync|-q) )*(?=[^-])/,
  /^npx (?:(?:--no|--no-install|--yes|-y) )*(?=[^-])/,
  new RegExp(`${PNPM}exec (?=[^-])`),
];
const PNPM_OPTIONS = new RegExp(PNPM);
const LEAD = words('do then else if elif while until ! { }');
// Variables that name a program or change how one is found.
const NAMES_PROGRAM =
  /^(?:GIT_|GH_|IFS|PS4|\w*(?:PAGER|EDITOR|VISUAL|COMMAND|SHELL|ENV|PATH|OPEN|OPTIONS)\+?=)/i;
// Whether `for`, `read` or `printf -v` may set such a variable: one it names, or a name the shell has yet to expand.
function setsProgram(name, args) {
  if (name === 'read' && args.some((word) => EXPANDABLE.test(word))) return true;
  if (name === 'printf' && /^["']*[$`{]/.test(args[0] ?? '')) return true;
  if (
    name === 'printf' &&
    /^["']*-/.test(args[0] ?? '') &&
    EXPANDABLE.test(args.slice(0, 2).join(' '))
  )
    return true;
  if (!['for', 'printf', 'read'].includes(name)) return false;
  return args.some((word) => NAMES_PROGRAM.test(`${unquoted(word).replace(/^-[a-z]/, '')}=`));
}
const ASSIGNS = /^\w+\+?=/;
const COMPARES = /^\$_[\w.]*$/; // PowerShell's `$_ -match …`
const EXPANDABLE = /[$`]|^["']*(?:-.*)?[*?[{]/; // to a word that may be an option

// What git may be given before its subcommand: a folder, no pager, or config that names no program.
const FOLDER = /[^\s$`{*?[-][^\s$`{*?[]*/.source; // nothing the shell may turn into more words
const LEADS = [
  String.raw`-C (?:"[^\s"]*"|${FOLDER})`,
  String.raw`-c (?:user|init)\.\S+`,
  String.raw`-c core\.quote[pP]ath=\w+`,
  '--no-pager',
  '--no-optional-locks',
];
const GIT_LEAD = new RegExp(`^(?:(?:${LEADS.join('|')}) )*`);
function knownGit(all) {
  if (all.some((word) => unquoted(word).includes('ext::'))) return false; // a URL that names a program
  const args = all.join(' ').replace(GIT_LEAD, '').split(' ');
  return GIT_TEXT_ONLY.has(args[0]) || (GIT_WITH_RUNNER.has(args[0]) && noRunner(args.slice(1)));
}
const noRunner = (args) =>
  !args.some((word) => RUNNER_OPTION.test(unquoted(word)) || EXPANDABLE.test(word));

// The words of a command from its program on, without the shell's own words, assignments and wrappers before it: none
// for a line of assignments, null when an assignment may change what runs.
function fromProgram(command) {
  const all = command.split(/[ \t]+/).filter(Boolean);
  let i = all.findIndex((word) => !LEAD.has(word));
  if (i < 0) return [];
  const first = i;
  while (i < all.length && ASSIGNS.test(all[i])) i++;
  const assigned = all.slice(first, i);
  if (assigned.some((word) => NAMES_PROGRAM.test(word) || (i < all.length && /["']/.test(word))))
    return null;
  if (i === all.length) return [];
  const program = WRAPPERS.reduce(
    (rest, wrapper) => rest.replace(wrapper, ''),
    all.slice(i).join(' '),
  );
  return program.split(' ');
}

const literal = (args) => !args.some((word) => /["'$`]/.test(word));
function runsPackageScript(command) {
  const [name = '', ...args] = command.replace(PNPM_OPTIONS, '').split(' ');
  return (PACKAGE_SCRIPTS.has(name) || /^\w+:[\w:-]+$/.test(name)) && literal(args);
}

function knownInBash(name, args) {
  if (name === 'export')
    return args.every((word) => ASSIGNS.test(word) && !NAMES_PROGRAM.test(word));
  if (name === 'sed')
    return (
      SED_PRINTS.test(args.join(' ')) &&
      !args.slice(1).some((w) => unquoted(w).startsWith('-') || EXPANDABLE.test(w))
    );
  if (setsProgram(name, args)) return false;
  if (name === 'xargs') return TEXT_ONLY.has(/^-[r0]+$/.test(args[0]) ? args[1] : args[0]);
  return TEXT_ONLY.has(name) || (WITH_RUNNER.has(name) && noRunner(args));
}

function readsOnlyText(name, args, powershell) {
  if (name === 'git') return knownGit(args);
  if (name === 'gh') return GH_TEXT_ONLY.has(args[0]);
  if (SCRIPT_RUNNER.has(name)) return /^[\w.]/.test(args[0] ?? '') && literal(args);
  if (name === 'pnpm' || name === 'npm') return runsPackageScript([name, ...args].join(' '));
  if (CHECKERS.has(name)) return true;
  if (!powershell) return knownInBash(name, args);
  if (COMPARES.test(name)) return /^-(?:not)?(?:match|like|eq|ne|gt|lt)$/i.test(args[0]);
  return TEXT_ONLY_POWERSHELL.has(name.toLowerCase());
}

// What one command does with quoted text: 'text', 'code', or null for a program the hook doesn't know.
function reads(command, powershell) {
  const found = fromProgram(command);
  if (!found) return null;
  const [name, ...args] = found;
  if (name === undefined) return 'text';
  if (readsOnlyText(name, args, powershell)) return RUNS_FILES.has(name) ? 'files' : 'text';
  return CODE.has(name) ? 'code' : null;
}
// These run files, which the same line may just have written from quoted text.
const RUNS_FILES = new Set([...SCRIPT_RUNNER, ...CHECKERS, 'pnpm', 'npm']);
// Stands for a `$` or a backtick that quotes or an escape keep as text. Bash still runs a `$(…)` it finds in a
// subscript it works out (`[[ … ]]`, `test -v`, `$[x]`) or in a `${…}` that is more than a name or a trim, so a line
// with both is read as written.
const SUBSTITUTES = '\u00a4';
const EVALUATES = /(?:^|[\s;|&(])(?:\[\[?|test|printf|read)\s|\$\{(?!\w+[}#%])|\$\[/;

// The same for the whole line, of which `shape` has each quoted string and escape made part of one word.
const REDIRECTS = /[<>]+&?[ \t]*[^\s;|&()<>]*/g;
function readsLine(shape, powershell) {
  const commands = shape
    .replace(REDIRECTS, ' ')
    .split(powershell ? /[;|&(){}\n\r]/ : /[;|&()\n]/)
    .filter((command) => command.trim());
  const kinds = new Set(commands.map((command) => reads(command, powershell)));
  if (kinds.has(null)) return null;
  return ['code', 'files'].find((kind) => kinds.has(kind)) ?? 'text';
}

// Inside quotes these start nothing: operators in both shells, and wildcards in Bash only (PowerShell's cmdlets
// expand a quoted one).
const OPERATORS = /[<>|;&()\n\r]/g;
const WILDCARDS = /[*?[\]{}^]/g;
// A quoted phrase such as "git push" (`pgrep -f "git push"`): a program and its argument never share one string.
const GIT_PHRASE =
  /\bgit(?=\s+\(?(?:add|archive|checkout|commit|diff|fetch|init|log|merge|pull|push|repo|show|status)\b)/gi;
const SIMPLE_BRACES = /\$\{[^\s'"\\`{}$]*\}/y; // `${name}`, `${1%.*}`

// Each of these takes the index a piece of the line starts at and gives the index after it, or -1 when the hook can't
// tell where it ends or it runs commands inside a string.
function bracesEnd(line, i) {
  SIMPLE_BRACES.lastIndex = i;
  return SIMPLE_BRACES.test(line) ? SIMPLE_BRACES.lastIndex : -1;
}
function stringEnd(line, i, escape) {
  if (line[i] === "'") return line.indexOf("'", i + 1) + 1 || -1;
  let j = i + 1;
  while (j > 0 && j < line.length) {
    const two = line.slice(j, j + 2);
    if (two[0] === '"') return j + 1;
    if (two[0] === escape) j += 2;
    else if (two[0] === '`' || two === '$(') return -1;
    else j = two === '${' ? bracesEnd(line, j) : j + 1;
  }
  return -1;
}
// A `#` that starts a word starts a comment. Elsewhere Bash keeps it in the word, and PowerShell may do either.
function hashEnd(line, i, escape, wordStarts) {
  if (!wordStarts) return escape === '`' || /[<>]/.test(line[i - 1]) ? -1 : i + 1;
  const end = line.indexOf('\n', i);
  return end < 0 ? line.length : end;
}
function pieceEnd(line, i, escape, wordStarts) {
  const two = line.slice(i, i + 2);
  if (two[0] === escape) return i + 2;
  if (two[0] === "'" || two[0] === '"') return stringEnd(line, i, escape);
  if (two[0] === '#') return hashEnd(line, i, escape, wordStarts);
  if (two[0] === '`' || two === "$'") return -1;
  return two === '${' ? bracesEnd(line, i) : i + 1;
}

// A piece as part of one word of the line's shape: only what the shell still expands in it stays special.
function shapeOf(piece, escape) {
  if (piece.startsWith('#') && piece.length > 1) return ' '; // a comment
  const kept = piece.replace(/\\[$`]/g, SUBSTITUTES);
  if (piece[0] === escape) {
    if (/\n/.test(piece)) return ' ';
    return /^.[\w./:=-]/.test(piece) ? piece[1] : kept.replace(/[^\u00a4]/g, '_');
  }
  if (piece[0] === "'") return piece.replace(/[$`]/g, SUBSTITUTES).replace(/\s/g, '_');
  return piece[0] === '"' ? kept.replace(/\s/g, '_') : piece;
}

// The line with the operators and wildcards inside quotes replaced by commas (same length, quotes kept), and what the
// line does with quoted text ('text' or 'code'). The line as written and null when it holds a quote the hook can't
// follow, since a missed quote would swap what is inside and outside from there on, or a program it doesn't know.
// One pass.
function readQuotes(line, powershell) {
  const asWritten = { text: line, kind: null };
  if (powershell && /[‘-‟]|--%|\r(?!\n)/.test(line)) return asWritten;
  const escape = powershell ? '`' : '\\';
  let text = '';
  let shape = '';
  let i = 0;
  let wordStarts = true;
  while (i < line.length) {
    const end = pieceEnd(line, i, escape, wordStarts);
    if (end < 0) return asWritten;
    let piece = line.slice(i, end);
    if (/^["']/.test(piece)) {
      piece = piece.replace(GIT_PHRASE, 'g,t').replace(OPERATORS, ',');
      if (!powershell) piece = piece.replace(WILDCARDS, ',');
    }
    text += piece;
    shape += shapeOf(piece, escape);
    wordStarts = /^[\s;|&()]$/.test(piece);
    i = end;
  }
  if (shape.includes(SUBSTITUTES) && EVALUATES.test(line)) return asWritten;
  const kind = readsLine(shape, powershell);
  return kind ? { text, kind } : asWritten;
}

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

// A copy into a path that holds a glob: `tee -a x/conf?g`, `cp h .gi?/config`.
const copiesToGlob = (line) =>
  line.split(/[|;&\n]/).some((command) => {
    const copier = COPIER.exec(command);
    return copier !== null && GLOB.test(command.slice(copier.index));
  });

// Whether git's place comes after the first word that may write, or anywhere on a line that changes folder or
// keeps a path that starts with a dot in a variable.
function writesThenGit(line) {
  const text = line.replace(NULL_REDIRECT, '');
  const from =
    /\b(?:cd|chdir|pushd)\b|\w=["']?\./i.test(text) || sedInPlace(text)
      ? 0
      : text.search(FIRST_WRITE);
  const rest = from < 0 ? '' : text.slice(from);
  return SPELLS_GIT.test(rest) || DOT_GLOB.test(rest);
}

// A write on a line that names where git keeps its config, or into a path with a glob (`>> .g*/c*`). `bare` and `kind`
// are what readQuotes gives. Where all quoted text is only text, no known program writes and only a redirect counts.
// Code in quotes may write in its own ways, so there only its `>` and its `.name?` are not taken for globs.
function writesGitPlace(line, bare, kind) {
  const mayWrite = writes(line.replace(NULL_REDIRECT, ''));
  // Even in quotes, so that a program that turns out to run its text still can't write there.
  if (kind && mayWrite && [line, unquoted(line)].some(writesThenGit)) return true;
  if (kind && kind !== 'text' && STARTS_SHELL.test(line) && GLOB_REDIRECT.test(line)) return true;
  const write = kind === 'text' ? bare.replace(NULL_REDIRECT, '').includes('>') : mayWrite;
  if (!write) return false;
  if (GIT_PLACE.test(line) || GIT_PLACE.test(unquoted(line))) return true;
  if (namesGitPlace(unquoted(bare)) || namesGitPlace(bare) || GLOB_REDIRECT.test(bare)) return true;
  return kind !== 'text' && copiesToGlob(line);
}

// A word holding quotes, an escape or an expansion can't be vouched for, whatever it spells. An `@` inside a word
// (`me@host`) is plain text; one that starts a word may be PowerShell's splatting.
const unsure = (w) => UNREADABLE.test(w.replace(/(?<=\w)@(?=\w)/g, '')) || w.includes('\\');
const setsRisky = (raw) => unsure(raw) || RISKY_KEY.test(unquoted(raw).split('=')[0]);

// True when one of git's own options sets config that the hook can't vouch for: `raw` is the word as written,
// `option` the same without quotes and escapes, `next` the word after it.
function optionAsks(raw, option, next) {
  const attached = /^-c(.+)$/.exec(option) ?? /^--config-env=(.+)$/.exec(option);
  if (attached) return unsure(raw) || setsRisky(attached[1]);
  return (option === '-c' || option === '--config-env') && setsRisky(next);
}

// True when git clone's words set config in the new repository that the hook can't vouch for: `-c key=value`,
// `--config key=value` or `--config=key=value`, anywhere among them (options may follow the URL), and `-c` in a group
// of short options (`-qc`). Any `c` in a short option word counts, so `-bcheck` is read as `-c heck`: stricter, never
// looser. git takes any start of --config (`--conf`), and a word holding `$`, a backtick or an `@` that isn't inside a
// name (`git@host:o/r`) may expand to `-c key=value`, so it is refused too.
const EXPANDS = /[$`]|(?<!\w)@/;
function cloneAsks(rest) {
  return rest.some((raw, j) => {
    if (EXPANDS.test(raw)) return true;
    const option = unquoted(raw);
    const next = rest[j + 1] ?? '';
    const eq = option.indexOf('=');
    const name = eq < 0 ? option : option.slice(0, eq);
    if (name.length >= 3 && '--config'.startsWith(name))
      return eq < 0 ? setsRisky(next) : unsure(raw) || setsRisky(option.slice(eq + 1));
    const at = option.startsWith('--') ? -1 : option.indexOf('c');
    if (!option.startsWith('-') || at < 0) return false;
    const value = option.slice(at + 1);
    return value ? unsure(raw) || setsRisky(value) : setsRisky(next);
  });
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
  if (sub.toLowerCase() === 'clone') return cloneAsks(words.slice(i + 1));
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
const UV_RUN = /\buv run (?:--[\w-]+ )?(?=python\b)/g; // `uv run python` is python
// A shell, or a program that starts one, anywhere on the line could run the body (`cat <<'EOF' | sh`,
// `cat > f <<'EOF' && bash f`), so the body is read as shell. So could git (`git bisect run`), except in the
// subcommands that take no command.
const MAY_RUN_FILE = /\$\(|`|<\(|EDITOR|PAGER|COMMAND|GIT_/i;
const PLAIN_GIT = new RegExp(
  String.raw`^\s*git(?:\s+-C\s+${FOLDER})?\s+(?:add|commit|status|diff|log|show|switch|checkout|branch|rev-parse)(?!\S)`,
);
const RUNNERS = new Set(
  'git bash sh zsh dash ksh fish pwsh powershell cmd eval source . exec xargs env sudo wsl command builtin nohup time nice timeout watch start-process invoke-expression iex'.split(
    ' ',
  ),
);
// A body that names any of these goes through every check, whoever reads it.
const BODY_NAMES_GIT =
  /hookspath(?![\w-])|\.git(?![\w-])|gitconf|--(?:git-path|git-dir|git-common-dir|absolute-git-dir)\b/i;

// A program word as a bare lower-case name: no quotes, path or .exe.
function programName(word) {
  const name = dequoted(word).replaceAll('\\', '/');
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
  const line = lines[i].replace(UV_RUN, '');
  const ops = [...line.matchAll(HEREDOC)];
  if (!ops.length) return null;
  const plainGit = (part) => PLAIN_GIT.test(part) && !MAY_RUN_FILE.test(line);
  let data = !line.split(PARTS).some((part) => RUNNERS.has(programOf(part)) && !plainGit(part));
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
// operator with no end line, leaves the command as written. `kept` tells whether a body is still in it: its quotes
// aren't the shell's, so readQuotes can't follow them.
function dropDataHeredocs(command) {
  const lines = command.split('\n');
  const out = [];
  let kept = false;
  let i = 0;
  while (i < lines.length) {
    out.push(lines[i]);
    const heredocs = heredocsAt(lines, i);
    if (heredocs?.end < 0) return { text: command, kept: true };
    const next = heredocs ? heredocs.end + 1 : i + 1;
    const body = lines.slice(i + 1, next);
    const text = body.join('\n');
    // `home = …` in a body is a variable of that language, so only the include half of `indirect` counts.
    if (heredocs && (!heredocs.data || BODY_NAMES_GIT.test(text) || INDIRECT[0].test(text))) {
      out.push(...body);
      kept = true;
    }
    i = next;
  }
  return { text: out.join('\n'), kept };
}
export const withoutDataHeredocs = (command) => dropDataHeredocs(command).text;

// A continuation is a backslash in Bash, a backtick in PowerShell, a caret in cmd, and the hook can't tell which shell
// reads the line (`echo x^` then `git -c alias.x=y status` is two commands in Bash), so the command is read as written
// and joined, and either reading can refuse. Quotes differ between the shells too: `tool` is the tool that runs the
// command ('Bash' or 'PowerShell'), and for any other the command is read both ways. Up to four linear passes.
export function verdict(command, tool) {
  const { text, kept } = dropDataHeredocs(command);
  let shells = [false, true];
  if (tool === 'Bash') shells = [false];
  if (tool === 'PowerShell') shells = [true];
  const refused = (line) => shells.some((powershell) => inspect(line, powershell, kept));
  const joined = joinLines(text);
  return refused(text) || (joined !== text && refused(joined)) ? 'deny' : null;
}

// Whether a line that names the key does more than read it. Where all quoted text is only text, the known programs can
// search for the key or print it, and only a git call can set it. So a part that names git and the key must be a plain
// read or a subcommand that sets no config, and no git call may take words from a variable. On a line that runs files,
// which may hold its quoted text, every part that names the key must be a plain read.
const SETS_NO_CONFIG =
  /^\s*git(?:\s+-C\s+[^\s-]\S*)?\s+(?:add|commit|diff|grep|log|ls-files|ls-tree|show|status)(?!\S)/;
function namesKeyUnread(plain, parts, kind) {
  const setsKey = (p) => KEY.test(unquoted(p)) && !isRead(p);
  if (kind !== 'text' && parts.some(setsKey)) return true;
  if (kind !== 'text' && kind !== 'files') return UNREADABLE.test(plain);
  return plain
    .split(/&&|\|\||[;|&()\n\r]/)
    .some((p) => /\bgit\b/i.test(p) && (/[$`]/.test(p) || (setsKey(p) && !SETS_NO_CONFIG.test(p))));
}

// Whether a line names the key and could also write it to a file: it has a redirect, a known program that can write a
// file it is given (`sort -o`, `uniq a b`, `curl -o`, git's --output), or a place where git keeps its config. Such a
// line is read as written, wherever the file is. So is one with a `{`, which may spell such an option. Only the
// redirects that write nothing in both shells are left out: in Bash `$null` is a variable like any other.
const NO_FILE = />>?\s*(?:&\d+|\/dev\/null)(?![\w./\\-])/g;
const KEY_WRITERS = [
  /[>{]|\b(?:sort|uniq|curl|foreach-object)\b|--output/i,
  GIT_PLACE,
  SPELLS_GIT,
  DOT_GLOB,
  CONFIG_FILE,
];
const mayWriteKey = (line, flat) =>
  KEY.test(flat) &&
  [line, flat].some((s) => KEY_WRITERS.some((writer) => writer.test(s.replace(NO_FILE, ''))));

// True to refuse, false to leave the command to the permission rules.
function inspect(line, powershell, kept) {
  const flat = unquoted(line);
  if (indirect(flat) || indirect(line)) return true;
  const asWritten = kept || mayWriteKey(line, flat);
  const { text: bare, kind } = asWritten
    ? { text: line, kind: null }
    : readQuotes(line, powershell);
  if (touchesConfigFile(line) || writesGitPlace(line, bare, kind)) return true;
  if (!NAMES_GIT.test(line) && !NAMES_GIT.test(flat)) return false;
  if (ODD_CHAR.test(line)) return true;
  const plain = (kind === 'text' ? bare : line).replace(SAFE_REDIRECT, ' ');
  const parts = plain.split(PARTS);
  if (KEY.test(flat) && namesKeyUnread(plain, parts, kind)) return true;
  if (parts.some(gitAsks)) return true;
  if (kind !== 'text' || bare === line) return false;
  // As with writesThenGit, a git call that sets config counts in quotes too, unless it is only a phrase ("git push").
  const asks = (text) => text.replace(SAFE_REDIRECT, ' ').split(PARTS).some(gitAsks);
  return asks(line) && asks(line.replace(GIT_PHRASE, 'g,t'));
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
    decision = verdict(String(input.tool_input?.command ?? ''), input.tool_name);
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
