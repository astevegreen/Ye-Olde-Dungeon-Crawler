// Tests for hookspath-ask.mjs: the edges of each check, word by word. Identical in every repo that carries the hook.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verdict } from './hookspath-ask.mjs';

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
  // clone's -c and --config set config in the new repository, so they are read like git's own -c
  'git clone -c core.hooks$X=/dev/null https://example.com/r',
  'git clone --config core.hooks$X=x u',
  'git clone --config=core.hooks$X=x u',
  'git clone -ccore.hooks$X=x u',
  'git clone -qc alias.x=y u',
  'git clone u d -c alias.x=y',
  'git -C a clone -c "x"=y u',
  'git clone -c help.autocorrect=1 u',
  // git takes any start of --config, and a word it can't read may expand to `-c key=value`
  'git clone --conf core.hooks$X=x u',
  'git clone --c=alias.x=y u',
  'git clone --confi=core.hooks$X=x u',
  'git clone $URL d',
  'git clone u "$D"',
  'git clone @a',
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
  'git clone -c user.name=a u',
  'git clone --config=user.email=a u',
  'git clone "https://example.com/r" d',
  'git clone --conf user.name=a u',
  'git clone -b main --depth 1 u d',
  'git config --list',
  'git config user.name a',
];

for (const cmd of EDGE_ASKS) test(`refuses: ${cmd}`, () => assert.equal(verdict(cmd), 'deny'));
for (const cmd of EDGE_PASSES) test(`passes: ${cmd}`, () => assert.equal(verdict(cmd), null));
