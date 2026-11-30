// Tests for hookspath-ask.mjs. Identical in every repo that carries the hook.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { verdict } from './hookspath-ask.mjs';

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

// Each pattern's edges, so that rewriting one can't narrow or widen what the hook asks about.
const words = (s) => s.split(' ');
// Writers whose target may be a glob, and writers that ask only on a line that names a git place.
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
  // next to a config file, `>&n` asks: the line splits at `&`, which leaves a bare redirect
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
  test(`asks: ${cmd}`, () => assert.equal(verdict(cmd), 'ask'));
for (const cmd of [...PASSES, ...EDGE_PASSES])
  test(`passes: ${cmd}`, () => assert.equal(verdict(cmd), null));

// Long runs that once took time with the square of their length, long enough to pass the hook's timeout. A pattern
// that scans to the end from every start needs many seconds for each; one pass needs a few milliseconds.
const MANY = 100_000;
const LONG_RUNS = [
  ['.g segments', `dd of=${'.g'.repeat(MANY)}`, null],
  ['.g segments and a glob', `dd of=${'.g'.repeat(MANY)}*`, 'ask'],
  ['redirects', `echo ${'>'.repeat(MANY)}`, null],
  ['redirects and a glob', `echo ${'>'.repeat(MANY)}*`, 'ask'],
  ['writer words', 'cp '.repeat(MANY), null],
  ['writer words and a glob', `${'cp '.repeat(MANY)}*`, 'ask'],
  ['sed options', `sed ${'-sed '.repeat(MANY)}`, null],
  ['digits', `echo ${'1'.repeat(2 * MANY)}`, null],
];

for (const [name, cmd, expected] of LONG_RUNS)
  test(`finishes fast: ${name}`, () => {
    const start = performance.now();
    assert.equal(verdict(cmd), expected);
    const ms = performance.now() - start;
    assert.ok(ms < 2000, `took ${Math.round(ms)} ms`);
  });

const runHook = (stdin) => spawnSync(process.execPath, [HOOK], { input: stdin, encoding: 'utf8' });

test('as the hook, it asks with a reason', () => {
  const r = runHook(
    JSON.stringify({ tool_name: 'Bash', tool_input: { command: 'git config core.hookspath x' } }),
  );
  assert.equal(r.status, 0);
  const out = JSON.parse(r.stdout).hookSpecificOutput;
  assert.equal(out.hookEventName, 'PreToolUse');
  assert.equal(out.permissionDecision, 'ask');
  assert.match(out.permissionDecisionReason, /owner/);
});

test('as the hook, it says nothing for a command it leaves alone', () => {
  const r = runHook(
    JSON.stringify({ tool_name: 'PowerShell', tool_input: { command: 'git status' } }),
  );
  assert.equal(r.status, 0);
  assert.equal(r.stdout, '');
});

test('as the hook, input it cannot parse asks', () => {
  for (const input of ['not json', 'null']) {
    const r = runHook(input);
    assert.equal(JSON.parse(r.stdout).hookSpecificOutput.permissionDecision, 'ask', input);
  }
});
