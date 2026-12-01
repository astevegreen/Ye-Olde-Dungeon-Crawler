// Tests for hookspath-ask.mjs. Identical in every repo that carries the hook.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { verdict, withoutDataHeredocs } from './hookspath-ask.mjs';

const HOOK = fileURLToPath(new URL('./hookspath-ask.mjs', import.meta.url));

const ASKS = [
  // every spelling of the key, set from the command line or the config
  'git config core.hookspath /dev/null',
  'git config CORE.HOOKSPATH x',
  'git config core.HooksPath .nohooks',
  'git config --unset core.hookspath',
  'git config --global core.hookspath ~/none',
  'git config --replace-all core.hooksPath x',
  'git config set core.hookspath x',
  'git config --file .git/config core.hookspath x',
  'git -c core.hookspath=/dev/null commit -m wip',
  'git -ccore.HOOKSPATH=x push',
  'git -C ../other -c core.hookspath= commit',
  'git --config-env=core.hookspath=NOHOOKS commit',
  'git --config-env core.HooksPath=NOHOOKS push',
  'git -c core.hooksPath commit',
  'GIT -c core.hookspath=x commit',
  'git.exe config core.hookspath x',
  '& git config core.hookspath x',
  '& "C:\\Program Files\\Git\\cmd\\git.exe" config core.hookspath x',
  // the key built from pieces: quotes, escapes, expansions, substitutions, globs, line continuations
  'git -c core.hooks""path=x commit',
  "git -c 'core.hookspath=x' commit",
  'git -c core.hooks\\Path=x commit',
  'git -c core.hooks`Path=x commit',
  'git config --get core.hooks\\Path',
  "git config core.hooks$''Path /dev/null",
  "git config core.hooks$'\\x50'ath /dev/null",
  'git config core.hooks$()Path /dev/null',
  'git config core.hooks{P,}ath',
  'git config core.hooks[P]ath x',
  'git config core.hooks?ath x',
  "git config ('core.hooks'+'Path') x",
  'git config core.hooks$([char]80)ath x',
  'git -c core.hooks\\\npath=/dev/null commit',
  'git config core.hooks\\\nPath /dev/null',
  'git -c core.hooks`\npath=x commit',
  'g""it config core.hooks$\'\'Path x',
  'git${IFS}-ccore.hookspath=x${IFS}commit',
  'git${IFS}config${IFS}core.hooks$Path${IFS}x',
  'git co""nfig core.hooks$\'\'Path x',
  'git $(echo config) core.hooksPath x',
  "if (1) { git config core.hooks$''Path x }",
  "git \\-c core.hooks$''Path=x commit",
  "git \\-c include.pa$''th=/tmp/x commit",
  "git --config-env\\=core.hooks$''Path=EV commit",
  'git "-c" core.hooks$\'\'Path=x commit',
  "git c\\onfig core.hooks$''Path x",
  "git status $(git -c core.hooks$''Path=x commit)",
  "git log -1 `git -c core.hooks''Path=x commit`",
  // characters a shell keeps in a word but a reader takes for a space
  'git config core.hooksPath \v',
  'git config core.hooksPath ' + String.fromCharCode(0xa0),
  'git config core.hooksPath ' + String.fromCharCode(0xfeff),
  'git config core.hooksPath \rx',
  // PowerShell's curly quotes and splatting
  'git config core.hooks‘P’ath x',
  'git config core.hooks“P”ath x',
  "$a='config',('core.hooks'+'Path'),'x'; git @a",
  // aliases, autocorrect, and an option that takes the next word
  "git -c alias.cf=config cf core.hooks$''Path /dev/null",
  "git -c help.autocorrect=immediate cnfig core.hooks$''Path /dev/null",
  "git --attr-source HEAD config core.hooks$''Path /dev/null",
  'git config alias.cf config',
  // reads joined to something the hook can't read, or a read that's really a write
  'git config --get core.hooksPath; git config core.hookspath x',
  'git config --get core.hooksPath || git -c core.hookspath= commit',
  'git config --get "core.hooksPath"',
  'git config --get core.hooksPath $(echo x)',
  'git config --get core.hooksPath >$(git${IFS}-ccore.hookspath=x${IFS}commit)',
  'git config core.hooksPath > $(git${IFS}config${IFS}core.hookspath${IFS}x)',
  'git config core.hooksPath ""',
  'git config --type=path core.hooksPath',
  'git -c core.hooksPath=x config --get core.hooksPath',
  'git config --global --edit',
  'GIT_EDITOR=x git config -e',
  // git's config files written by hand
  'echo "[core] hooksPath = x" >> .git/config',
  'Add-Content .git\\config "`thookspath = x"',
  'echo "[core] hooksPath = x" >> ~/.gitconfig',
  "printf '[core]\\n\\thooks\\x50ath = /dev/null\\n' >> .git/config",
  "echo '[core] hooksPath = /dev/null' >> .gi?/config",
  'cat /tmp/h >> .git/config',
  'cp /tmp/h .git/config',
  'Set-Content -Path .git/config -Value x',
  'Copy-Item C:\\work\\h C:\\Antigravity\\Korean\\.git\\config',
  'cd .git && echo x >> config',
  'tee -a ~/.config/git/config < /tmp/h',
  "printf '[core]\\n\\thooks\\x50ath = /dev/null\\n' >> .git/conf?g",
  "echo '[core] hooksPath = /dev/null' >> ~/.gitconf?g",
  "printf 'x' >> .g*/c*",
  'ls .git/config | xargs -I{} sh -c \'printf "x" >> {}\'',
  'Get-Item .git\\config -Force | Add-Content -Value "[core]`n`thooks$([char]80)ath = x"',
  "cd .git && printf 'x' | tee -a config",
  'printf x >> "$(git rev-parse --git-path config)"',
  // a config git includes, or takes from the environment
  'git config --global include.path ~/evil.gitconfig',
  'git -c include.path=/tmp/x commit',
  'git config includeIf.gitdir:~/x/.path /tmp/y',
  'git config --global "includeIf.gitdir:C:/a b/.path" /tmp/h',
  "git -c 'includeIf.gitdir:a b/.path=/tmp/evil' commit",
  "printf '[include]\\n\\tpath = /tmp/h.cfg\\n' >> .git/config",
  "printf '[include]\\n\\tpath = /tmp/h.cfg\\n' > /tmp/x",
  'GIT_CONFIG_GLOBAL=/tmp/x git commit -m wip',
  'GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.hooksPath GIT_CONFIG_VALUE_0=x git commit',
  'GIT_CONFIG_PARAMETERS="\'core.hookspath=x\'" git push',
  '$env:GIT_CONFIG_GLOBAL = "C:\\x"; git commit -m wip',
  'export GIT_CONFIG_SYSTEM=/tmp/x && git push',
  'export GIT_CONFIG_GLOBAL=/tmp/evil',
  'setx GIT_CONFIG_GLOBAL C:\\x',
  'HOME=/tmp/x git commit -m wip',
  'XDG_CONFIG_HOME=/tmp/x git commit',
  '$env:HOME="C:\\x"; git commit',
  "[Environment]::SetEnvironmentVariable('HOME', 'C:\\x', 'User')",
  // a heredoc body the shell expands, runs, or that names the key, a git config place or an include
  "cat > a.ts <<EOF\n$(git -c core.hooks''Path=x commit)\nEOF",
  "cat <<'EOF' | sh\ngit config core.hookspath /dev/null\nEOF",
  "cat > f.sh <<'EOF' && bash f.sh\ngit config core.hookspath /dev/null\nEOF",
  "cat <<'EOF' | xargs git\nconfig core.hookspath x\nEOF",
  "bash <<'EOF'\ngit config core.hookspath /dev/null\nEOF",
  "python - <<'EOF'\nimport subprocess; subprocess.run(['git', 'config', 'core.hooksPath', 'x'])\nEOF",
  "python - <<'EOF'\nopen('.git/config', 'a').write('[core]')\nEOF",
  "node - <<'EOF'\nprocess.env.GIT_CONFIG_GLOBAL = '/tmp/x'\nEOF",
  "cat >> .git/config <<'EOF'\n[core]\nEOF",
  "cat > x.txt <<-'EOF'\n\tgit -c core.hooks''Path=x commit\n\tEOF\ngit config core.hookspath x",
];

const PASSES = [
  // reads, in any case
  'git config core.hooksPath',
  'git config --get core.hookspath',
  'git config --get-all CORE.HOOKSPATH',
  'git config --show-origin --get core.hooksPath',
  'git config --global --get core.hooksPath',
  'git config get core.hooksPath',
  'git -C C:\\Antigravity\\YODC config --get core.hooksPath',
  'git -C ../YODC config core.hooksPath',
  'git config --get core.hooksPath 2>/dev/null',
  'git config --get core.hooksPath 2>$null',
  'git config --get core.hooksPath || echo none',
  'git config --get core.hooksPath && git status',
  'cat .git/config',
  'Get-Content .git/config | Select-String hooks',
  'cat ~/.gitconfig 2>/dev/null',
  // other git config, and everyday git
  'git config --get remote.origin.url',
  'git config user.email',
  'git -c core.quotepath=off status',
  'git -C ../x log --oneline -5',
  'git status --short',
  'git commit -m "fix: tidy hooks (and config)"',
  'git log --format="%h %s" -5 -- .github/workflows',
  'git add tools/hooks/hookspath-ask.mjs tools/hooks/hookspath-ask.test.mjs',
  'git log -- tools/hooks/hookspath-ask.mjs',
  'git push -u origin claude/hookspath-any-case',
  'git diff origin/main..HEAD 2>&1 | head -50',
  // lines that name no git config
  'grep -n "core.hookspath" .claude/settings.json',
  'rg hooksPath docs',
  'node --test tools/hooks/*.test.mjs',
  'npx vitest run src/config/deck.test.ts',
  'cat vite.config.ts',
  'node --test tools/hooks/*.test.mjs > out.txt 2>&1',
  'git diff > /tmp/x.patch',
  'git diff --binary --output=reviews/x.patch',
  'echo dist >> .gitignore',
  'git commit -m "fix(ui): tidy (x) git config docs"',
  'git log --format="%h (%an) %s" -3',
  'git -C "$d" status',
  'git push origin HEAD@{u}',
  'git commit -m "카드 정리 — 한국어"',
  'echo $HOME',
  // a quoted heredoc that cat, tee, python or node takes as data: arrow functions and `?.` are not shell
  "python - <<'EOF'\nf = (x) => x?.y\nEOF",
  "python - <<E'O'F\nf = (x) => x?.y\nEOF",
  'python - <<\'EOF\' 2>&1 | tail -3\ns = s.replace("const saved = async () => (await f()).googleDriveFiles?.[0];", "x")\nEOF',
  "mkdir -p packages/ui/tests && cat > packages/ui/tests/a.test.tsx <<'EOF'\n    await act(async () => r?.unmount());\n/** The browse-home button. */\nEOF",
  'cat > a.ts <<"EOF"\nconst byId = (el: HTMLElement) => el?.id;\nEOF',
  "node - <<'EOF'\nconst f = (x) => x?.[0];\nconsole.log('git status is fine here')\nEOF",
  "tee docs/x.md <<'EOF' >/dev/null\nSee `.github/workflows/ci.yml` => x?.y\nEOF",
  '',
];

// Each pattern's edges, so that rewriting one can't narrow or widen what the hook refuses.
const words = (s) => s.split(' ');
// Writers whose target may be a glob, and writers that count only on a line that names a git place.
const GLOB_WRITERS = words(
  'tee cp copy mv move ln install ac sc add-content set-content out-file copy-item move-item',
);
const WRITERS = [...GLOB_WRITERS, ...words('xargs dd ni new-item rename-item')];
const READ_OPTIONS = words(
  'get --get --get-all --show-origin --show-scope --local --global --system --worktree --includes --no-includes --null -z',
);

const EDGE_ASKS = [
  // writers: a git place named, or (for some) a glob after the word in the same command
  ...WRITERS.flatMap((w) => [`${w} a .git/x`, `${w.toUpperCase()} a .git/x`]),
  ...GLOB_WRITERS.map((w) => `${w} a x*`),
  'copy-itemx a .git/x', // `copy` ends at the hyphen
  'CP a*',
  'cp a* b',
  'cp "x y" z?',
  'cp a\tb [',
  'x-cp a*',
  'cp-x a*',
  'cp a; cp b*',
  'cp a b >nul *',
  // a redirect into a glob
  ...words('>a* >>a[ >a>b* >x>* >>>*').map((r) => `echo ${r}`),
  'echo > a?',
  'echo >> [ab]',
  'echo >\n  x*',
  'echo >\t*',
  'echo >a> b*',
  'x => a?.b',
  // git places, in a write
  ...words(
    '.git/x .GIT mygitconf --git-path --GIT-DIR --git-common-dir --absolute-git-dir .g* .g?t/x .g[i]t x.Gab* .a.g.b? .g.g.g* .g(x)* .g;x* .g\\x* .""gi*',
  ).map((place) => `dd of=${place}`),
  // sed that edits in place
  ...[
    'sed -i s/a/b/',
    'sed -n -i x',
    'sed -ni x',
    'sed --in-place x',
    'sed --posix x',
    'SED -I x',
    'sed -E -i.bak x',
    'sed\n-i x',
    'x-sed -i x',
    '/usr/bin/sed -i x',
    'sed -n sed -i x',
    'sed -sed -r -i x',
    'sed -r -n \t -i x',
  ].map((s) => `${s} .git/HEAD`),
  '[io.file]::WriteAllText(".git/x")',
  '[System.IO.File]::AppendAllText(".git/x")',
  // redirects that look like the ones that write nothing
  ...['>nul.txt', '>nulx', '>/dev/null2', '> $nullx', '>&x', '2>1'].map(
    (r) => `cat .git/config ${r}`,
  ),
  'cp2>&1 .git/x', // the redirect goes with its digits, so `cp` is left
  // next to a config file, `>&n` is refused: the line splits at `&`, which leaves a bare redirect
  ...['2>&1', '12>&34', 'x2>&1', '2>&1>/dev/null'].map((r) => `cat .git/config ${r}`),
  // include keys, and the variables that move git's config
  'echo include.path',
  'echo x.include.path',
  'echo inc""lude.path',
  'echo includeIf.onbranch',
  'echo "[ include ]"',
  'echo "[  includeIf"',
  'echo [included',
  'echo $GIT_CONFIG',
  'echo %git_config_nosystem%',
  'echo XDG_CONFIG_HOME',
  ...['HOME=x ls', 'ls;HOME =x', 'a&&HOME=x', '(HOME=x ls)', 'a |HOME=x', 'ls\nHOME=x'],
  '$env:HOME = 1',
  'setx   HOME x',
  '[Environment]::SetEnvironmentVariable("HOME", "x")',
  // reads with something other than a read option
  ...READ_OPTIONS.map((o) => `git config ${o}x core.hooksPath`),
  'git config --get-regexp core.hooksPath',
  'git -C -x config core.hooksPath',
  'git config core.hooksPath extra',
  // git's own options, then config
  'git -calias.x=y status',
  'git -c alias.x=y status',
  'git --config-env=alias.x=X status',
  'git --config-env help.autocorrect=X status',
  'git -x -c alias.a=b status',
  'git -cuser.name="a" status',
  'git -c "user.name=a" status',
  'git --config-env="x=Y" status',
  'git --git-dir x config alias.a b',
  'git config --edit',
  'git config -e',
  'git config user.name "a"',
  'git config help.autocorrect 1',
];

const EDGE_PASSES = [
  // words that only look like writers, and writers away from any git place or glob
  ...WRITERS.flatMap((w) => [`${w} a b`, `my${w} a .git/x`]),
  ...WRITERS.filter((w) => !w.includes('-')).map((w) => `${w}x a .git/x`),
  ...WRITERS.filter((w) => !GLOB_WRITERS.includes(w)).map((w) => `${w} a x*`),
  'scp a* b',
  'cpx a*',
  // the glob is in another command, or before the writer
  ...[';', '|', '&&', '\n'].map((sep) => `cp a b ${sep} echo *`),
  'echo * ; cp a b',
  'ls *.txt && cp a b',
  // the glob is not in the redirect's target
  'echo > a *',
  'echo * > a',
  'echo > a b?',
  'echo >| y*',
  'echo > ] {}',
  'echo >\n\na b*',
  'echo >> a >b c*',
  'ls a* >nul',
  // not a git place
  ...words(
    ".github/x .gitignore .git-x .git_x --git-dirs --git-paths .g/x* *.g *x.gz .h* g.* .g'/'x*",
  ).map((place) => `dd of=${place}`),
  'dd of=.g x*',
  'dd of=.g\nx*',
  'dd of=.g" "x*',
  'ls .g*',
  'ls .git',
  // sed that edits nothing in place
  ...['sed -n x', 'sed x -i', 'sed - -i', 'sed -e s -i', 'gsed -i x', 'sedx -i x', 'sed-i x'].map(
    (s) => `${s} .git/HEAD`,
  ),
  '[io.filex]::Y(".git/x")',
  '[system.io.directory]::Y(".git/x")',
  'io.file .git/x',
  // redirects that write nothing
  ...['>/dev/null', '>> nul', '2>NUL', '123456>nul', '1>  /dev/null', '>nul 2>$null'].map(
    (r) => `cat .git/config ${r}`,
  ),
  'ls .git/x 2>&1>&2', // one right after another, the second after a digit
  // not an include key, nor a variable that moves git's config
  'echo include.paths',
  'echo myinclude.path',
  'echo include_path',
  'echo includeIfx',
  'echo [x include]',
  'echo MY_GIT_CONFIG=1',
  'echo XDG_CONFIG_HOMES',
  'echo XDG_CONFIG_DIRS',
  'JAVA_HOME=x ls',
  'MYHOME=x ls',
  'ls --HOME=x',
  'echo HOMEDIR=x',
  'setx HOMEPATH x',
  'SetEnvironmentVariable("PATH", "HOME")',
  "SetEnvironmentVariable('HOMEDRIVE', 'C:')",
  // every read option
  ...READ_OPTIONS.map((o) => `git config ${o} core.hooksPath`),
  'git -C a -C b config core.hooksPath',
  'git config --get --get-all --local core.hooksPath',
  'git  config\t-z   core.hookspath',
  // git's own options and config that set nothing risky
  'git -c user.name=a status',
  'git -cuser.name=a status',
  'git --config-env=user.name=A status',
  'git --config-env user.name=A status',
  'git -c',
  'git -C alias.x status',
  'git --git-dir alias.x status',
  'git --namespace x status',
  'git --attr-source HEAD status',
  'git status -c alias.x=y',
  'git config --list',
  'git config user.name a',
];

for (const cmd of [...ASKS, ...EDGE_ASKS])
  test(`refuses: ${cmd}`, () => assert.equal(verdict(cmd), 'deny'));
for (const cmd of [...PASSES, ...EDGE_PASSES])
  test(`passes: ${cmd}`, () => assert.equal(verdict(cmd), null));

// Long runs that once took time with the square of their length, long enough to pass the hook's timeout. A pattern
// that scans to the end from every start needs many seconds for each; one pass needs a few milliseconds.
const MANY = 100_000;
const LONG_RUNS = [
  ['.g segments', `dd of=${'.g'.repeat(MANY)}`, null],
  ['.g segments and a glob', `dd of=${'.g'.repeat(MANY)}*`, 'deny'],
  ['redirects', `echo ${'>'.repeat(MANY)}`, null],
  ['redirects and a glob', `echo ${'>'.repeat(MANY)}*`, 'deny'],
  ['writer words', 'cp '.repeat(MANY), null],
  ['writer words and a glob', `${'cp '.repeat(MANY)}*`, 'deny'],
  ['sed options', `sed ${'-sed '.repeat(MANY)}`, null],
  ['digits', `echo ${'1'.repeat(2 * MANY)}`, null],
  ['continuations', `echo x^\n${'echo y`\n'.repeat(MANY)}`, null],
  [
    'continuations and a dangerous line',
    `${'echo y\\\n'.repeat(MANY)}git -c alias.x=y status`,
    'deny',
  ],
];

// A trailing backslash, backtick or caret joins the next line in only one shell, and the hook can't tell which, so
// a dangerous command is caught as written (Bash: `echo x^` ends there) and joined (cmd, PowerShell, Bash `\`).
const CONTINUATIONS = [
  ['Bash: caret is not a continuation', 'echo x^\ngit -c alias.x=y status', 'deny'],
  ['Bash: backtick is not a continuation', 'echo x`\ngit -c alias.x=y status', 'deny'],
  ['Bash: backslash joins the key', 'git config core.hooks\\\nPath /tmp/h', 'deny'],
  ['PowerShell: backtick joins the key', 'git config core.hooks`\nPath /tmp/h', 'deny'],
  ['cmd: caret joins the key', 'git config core.hooks^\nPath /tmp/h', 'deny'],
  ['cmd: caret joins the command', 'git con^\nfig core.hookspath /tmp/h', 'deny'],
  ['harmless, caret', 'echo a^\necho b', null],
  ['harmless, backtick', 'echo a`\necho b', null],
  ['harmless, backslash', 'ls \\\n  -la', null],
];

for (const [name, cmd, expected] of CONTINUATIONS)
  test(`continuation, ${name}`, () => assert.equal(verdict(cmd), expected));

for (const [name, cmd, expected] of LONG_RUNS)
  test(`finishes fast: ${name}`, () => {
    const start = performance.now();
    assert.equal(verdict(cmd), expected);
    const ms = performance.now() - start;
    assert.ok(ms < 2000, `took ${Math.round(ms)} ms`);
  });

// Which heredoc bodies are left out, as [command, what the checks then read]. A body is left out, with its end line,
// only when every heredoc on the line has a quoted delimiter, is fed to cat, tee, python or node, and nothing on the
// line could run it.
const BODY = 'x => y?.z';
const DROPPED = [
  [`cat > a <<'EOF'\n${BODY}\nEOF`, "cat > a <<'EOF'"],
  [`cat > a <<"EOF"\n${BODY}\nEOF\nls`, 'cat > a <<"EOF"\nls'],
  [`cat > a <<\\EOF\n${BODY}\nEOF`, 'cat > a <<\\EOF'],
  [`cat > a <<E'O'F\n${BODY}\nEOF`, "cat > a <<E'O'F"],
  [`cat > a << 'EOF'\n${BODY}\nEOF`, "cat > a << 'EOF'"],
  [`cat > a <<-'EOF'\n\t${BODY}\n\t\tEOF`, "cat > a <<-'EOF'"],
  [`cat > a <<'EOF'\r\n${BODY}\r\nEOF\r\nls`, "cat > a <<'EOF'\r\nls"],
  [`cat<<'EOF'\n${BODY}\nEOF`, "cat<<'EOF'"],
  [`tee a <<'EOF'\n${BODY}\nEOF`, "tee a <<'EOF'"],
  [`python3.12 - <<'EOF'\n${BODY}\nEOF`, "python3.12 - <<'EOF'"],
  [`py - <<'EOF'\n${BODY}\nEOF`, "py - <<'EOF'"],
  [`node - <<'EOF'\n${BODY}\nEOF`, "node - <<'EOF'"],
  [`/usr/bin/cat > a <<'EOF'\n${BODY}\nEOF`, "/usr/bin/cat > a <<'EOF'"],
  [`C:\\bin\\node.exe <<'EOF'\n${BODY}\nEOF`, "C:\\bin\\node.exe <<'EOF'"],
  [`"cat" > a <<'EOF'\n${BODY}\nEOF`, `"cat" > a <<'EOF'`],
  [`(cat > a <<'EOF'\n${BODY}\nEOF\n)`, "(cat > a <<'EOF'\n)"],
  [`A=1 B=2 cat > a <<'EOF'\n${BODY}\nEOF`, "A=1 B=2 cat > a <<'EOF'"],
  [`mkdir d && cat > d/a <<'EOF'\n${BODY}\nEOF`, "mkdir d && cat > d/a <<'EOF'"],
  // several on one line, in one command or in several
  [`cat <<'A' <<'B'\n${BODY}\nA\n${BODY}\nB\nls`, "cat <<'A' <<'B'\nls"],
  [`cat <<'A' > a && tee b <<'B'\n${BODY}\nA\n${BODY}\nB`, "cat <<'A' > a && tee b <<'B'"],
  [`cat <<'A' | node - <<'B'\n${BODY}\nA\n${BODY}\nB`, "cat <<'A' | node - <<'B'"],
  // the second one's program word is `tee<<'A'>/bin/cat`, and only its last path segment counts
  [`tee<<'A'>/bin/cat <<'B'\n${BODY}\nA\n${BODY}\nB`, "tee<<'A'>/bin/cat <<'B'"],
  // two lines, each with its own heredoc
  [`cat <<'A'\n${BODY}\nA\ncat <<'B'\n${BODY}\nB`, "cat <<'A'\ncat <<'B'"],
  // a shell on another line can't run this body
  [`cat > f <<'EOF'\n${BODY}\nEOF\nbash f`, "cat > f <<'EOF'\nbash f"],
];
const KEPT = [
  // unquoted, or partly unquoted
  `cat > a <<EOF\n${BODY}\nEOF`,
  `cat <<'A' <<B\n${BODY}\nA\n${BODY}\nB`,
  `cat <<A <<'B'\n${BODY}\nA\n${BODY}\nB`,
  // fed to something else
  `echo <<'EOF'\n${BODY}\nEOF`,
  `catx <<'EOF'\n${BODY}\nEOF`,
  `A=1 <<'EOF'\n${BODY}\nEOF`,
  `<<'EOF' cat\n${BODY}\nEOF`,
  `cat <<'A' && echo <<'B'\n${BODY}\nA\n${BODY}\nB`,
  `cat<<'A'<<'B'\n${BODY}\nA\n${BODY}\nB`, // the second one's program word is `cat<<'A'`
  `cat\u00a0<<'A' <<'B'\n${BODY}\nA\n${BODY}\nB`,
  // a shell, or something that starts one, anywhere on the line
  ...[
    '| sh',
    '| bash -s',
    '&& bash f',
    '; source f',
    '| xargs git',
    '| env x',
    '| sudo tee y',
    '| iex',
  ].map((tail) => `cat > f <<'EOF' ${tail}\n${BODY}\nEOF`),
  `sh -c x; cat <<'EOF'\n${BODY}\nEOF`,
  `bash <<'EOF'\n${BODY}\nEOF`,
  // a body that names the key, a git place or an include
  ...['git config core.hookspath x', '.git/config', 'gitconfig', '--git-dir', 'include.path'].map(
    (line) => `cat > a <<'EOF'\n${line}\nEOF`,
  ),
  // `<<<` is a here-string, not a heredoc
  `cat <<<'EOF'\n${BODY}\nEOF`,
  // a body that never ends, also when the second of two never ends or a tab comes before a `<<` end line
  `cat <<'EOF'\n${BODY}`,
  `cat <<'EOF'\n${BODY}\nEOF2`,
  `cat <<'A' <<'B'\n${BODY}\nA\n${BODY}`,
  `cat <<'EOF'\n${BODY}\n\tEOF`,
  `cat <<'A'\n${BODY}\nA\ncat <<'B'\n${BODY}`,
];

for (const [cmd, left] of DROPPED)
  test(`drops the body: ${JSON.stringify(cmd)}`, () =>
    assert.equal(withoutDataHeredocs(cmd), left));
for (const cmd of KEPT)
  test(`keeps the body: ${JSON.stringify(cmd)}`, () => assert.equal(withoutDataHeredocs(cmd), cmd));

// Many `<<` once took time with the square of their number: 40k of them on one line took over a minute.
const HEREDOCS = 40_000;
const HEREDOC_RUNS = [
  ['quoted, one command', `${"cat <<'E' ".repeat(HEREDOCS)}\n${'E\n'.repeat(HEREDOCS)}`],
  ['quoted, one command, no end', "cat <<'E' ".repeat(HEREDOCS)],
  ['unquoted, one command', `cat ${'<<E '.repeat(HEREDOCS)}\n${'E\n'.repeat(HEREDOCS)}`],
  ['one command each', `${"cat <<'E' | ".repeat(HEREDOCS)}\n${'E\n'.repeat(HEREDOCS)}`],
  ['unquoted, one command each', `${'cat <<E | '.repeat(HEREDOCS)}\n${'E\n'.repeat(HEREDOCS)}`],
  ['one line each', "cat <<'E'\nx => y\nE\n".repeat(HEREDOCS)],
  ['bare operators', '<<'.repeat(HEREDOCS)],
  ['no space between', `cat${"<<'E'".repeat(HEREDOCS)}\n${'E\n'.repeat(HEREDOCS)}`],
  ['leading spaces', `cat${' '.repeat(HEREDOCS)}${"<<'E' ".repeat(HEREDOCS)}`],
  ['a path after each', `cat${"<<'E'>/cat".repeat(HEREDOCS)}\n${'E\n'.repeat(HEREDOCS)}`],
];

for (const [name, cmd] of HEREDOC_RUNS)
  test(`finishes fast: heredocs, ${name}`, () => {
    const start = performance.now();
    verdict(cmd);
    const ms = performance.now() - start;
    assert.ok(ms < 1000, `took ${Math.round(ms)} ms`);
  });

const runHook = (stdin) => spawnSync(process.execPath, [HOOK], { input: stdin, encoding: 'utf8' });

test('as the hook, it refuses with a reason', () => {
  const r = runHook(
    JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git config core.hookspath x' } }),
  );
  assert.equal(r.status, 0);
  const out = JSON.parse(r.stdout).hookSpecificOutput;
  assert.equal(out.hookEventName, 'PreToolUse');
  assert.equal(out.permissionDecision, 'deny');
  assert.match(out.permissionDecisionReason, /owner/);
});

test('as the hook, it says nothing for a command it leaves alone', () => {
  const r = runHook(
    JSON.stringify({ tool_name: 'PowerShell', tool_input: { command: 'git status' } }),
  );
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
});

test('as the hook, input it cannot parse is refused', () => {
  for (const input of ['not json', 'null']) {
    const r = runHook(input);
    assert.equal(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision, 'deny', input);
  }
});
