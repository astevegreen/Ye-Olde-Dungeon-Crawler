// Tests for hookspath-ask.mjs: what it makes of quoted text, comments and file names. Identical in every repo that
// carries the hook.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { verdict } from './hookspath-ask.mjs';

// Ordinary commands that were refused until 30 Dec 2026.
const PASSES = [
  // operators and wildcards in quotes
  "sed 's/<[^>]*>/ /g' a.html | grep -v '^ *$' | head",
  'grep -n -o "<h[1-4][^>]*>[^<]*" index.html | head -60',
  "python -c \"import re; t = re.sub(r'<[^>]+>', ' ', open('a.html').read())\"",
  "sed -i 's/e.map.getTile?.(x)/e.map.getEntity?.(x)/' shoot.mjs",
  'sed -i \'s/"pa").glob("\\*.json")/"pa").glob("[0-9]*.json")/\' tests/test_a.py',
  "awk '$1 > 5 && /x*/ {print $2}' a.txt",
  "gh pr list --json number --jq '.[] | select(.number > 5)' > out.txt",
  "git log --format='%h => %s*' -3",
  "node -e 'const f = (x) => x?.y; console.log([1].map(f))'",
  "echo 'a > b*' # don't",
  "echo ${x%.*} '> y*'",
  // programs and wrappers that only take text
  "sed -n 10,20p a.ts; grep -ln 'x?.y' tools/*.mjs",
  "uv run pytest -q 2>&1 | grep -E '^(a|b)' > out.txt",
  "pnpm --filter x exec vitest run | grep -E 'a > b*'",
  "timeout 60 curl -s 'https://example.com/a?b=c' > a.html",
  // a copy program's name in a file name or a pattern
  'grep -n "^## " lessons/04-CP-*.md | head',
  'wc -l lessons/0[12]-IN-*.md lessons/04-CP-*.md',
  'ls src/game/move*',
  'for f in a b; do grep -n move src/$f/copy*; done',
  'cat .git/HEAD | grep -E "setup|install"',
  // heredocs next to git, run by uv, or with a variable called home
  "git add -A && git commit -qm wip && python - <<'E'\nf = (x) => x?.y\nE",
  "uv run python - <<'E'\nf = (x) => x?.y\nE",
  "uv run --no-sync python - <<'E'\nf = (x) => x?.y\nE",
  "cat > a.py <<'E'\nhome = Path('x')\nE",
  // git named in a pattern
  'until ! pgrep -f "git push" >/dev/null; do sleep 15; done',
  'grep -n "git pull\\|git fetch" README.md docs/*.md',
  "grep -rnE 'git (checkout|init)' src",
  // reads of the key and searches for it, next to other commands
  'cd "C:/a b" && python tools/map.py | tail -1; git status --short; git config --get core.hooksPath',
  'git fetch -q origin 2>&1 | tail -2; git config core.hooksPath; ls lessons/*.md',
  'git log --oneline -1; ls tools/hooks | grep -i -E "hookspath|bash-guard"',
  'git grep -n "hooksPath" -- "*.json" ":!docs/*"',
  'git -C ../x grep -n -E "(prepare|dev)|hooksPath" main -- package.json tools/*.mjs',
  // an @ inside a word
  'git -c user.name=x -c user.email=x@example.com commit -qm base',
  'git config user.email me@example.com',
  'git clone git@github.com:o/r.git d',
];
const PASSES_POWERSHELL = [
  "Select-String -Path a.html -Pattern '<[^>]*>'",
  "Get-Content a.txt | Where-Object { $_ -match 'a > b' }",
  'git log --format="%h > %s"',
  "Write-Output 'C:\\dir\\' > a.txt; git status",
];

for (const cmd of PASSES)
  test(`Bash passes: ${cmd}`, () => assert.equal(verdict(cmd, 'Bash'), null));
for (const cmd of PASSES_POWERSHELL)
  test(`PowerShell passes: ${cmd}`, () => assert.equal(verdict(cmd, 'PowerShell'), null));

// What a line runs may be spelled in its quotes: a program held in a variable, an option or a script that takes a
// command, text that a substitution expands.
const GLOB_CONFIG = '.[g]it/conf*';
const RUN_FROM_QUOTES = [
  "X='a cat' cp /tmp/h .gi?/conf*",
  `X='cp /tmp/h ${GLOB_CONFIG}'; $X`,
  'X=cp; $X h .gi?/c*',
  "X='cp h ?git/c*'; env -i $X",
  "X='cp h ?git/c*'; timeout -k 5 60s $X",
  "X='cp h ?git/c*'; Y='a b' $X",
  "X='cp h ?git/c*'; > a $X",
  'cat(){ cp "$@"; }; cat h .gi?/c*',
  `cp h $(echo '${GLOB_CONFIG}')`,
  "cp h $(echo '.??t/c*')",
  "cp h $(echo '.[]g]it/c*')",
  "cp h $(echo '/c/Users/x/.[g]itconf*')",
  `git fetch --upload-pack='cp h ${GLOB_CONFIG};' .`,
  `git difftool -y -x 'cp h ${GLOB_CONFIG} #' HEAD~1`,
  `git rebase -x 'cp h ${GLOB_CONFIG}' HEAD~1`,
  `git grep -O'cp h ${GLOB_CONFIG};' a`,
  `sed '1e cp h ${GLOB_CONFIG}' f`,
  `awk 'BEGIN{system("cp h ${GLOB_CONFIG}")}'`,
  `awk 'BEGIN{print "x" > ".git/" "config"}'`,
  `python -c "import os; os.system('git log; git config alias.x y')"`,
  "sed '1e git tag; git config $(cat k) x' f",
  "sed '1e git tag; git config alias.x y' f",
  `awk 'BEGIN{"git tag; git config $(cat k) x" | getline}'`,
  "sed '1e cp h .[g]it/./conf*' f",
  "sed '1e cp h .[g,x]it/conf*' f",
  "sed '1e cd .[g]it; cp h conf*' f",
  "sed -n 5p -e '1e cp h x*' f",
  `echo 'import os; os.system("cp h x*")' | python`,
  `echo 'cp h ${GLOB_CONFIG}' | uv run bash`,
  `echo 'cp h ${GLOB_CONFIG}' | pnpm --filter x exec sh`,
  `echo 'cp h ${GLOB_CONFIG}' | pnpm sh`,
  `X='--upload-pack=cp h ${GLOB_CONFIG};'; git fetch "$X" .`,
  `git fetch $(echo '--upload-pack=cp h ${GLOB_CONFIG};') .`,
  `git fetch 'ext::sh -c cp% h% ${GLOB_CONFIG}'`,
  `LESSOPEN='|cp h ${GLOB_CONFIG}' less f`,
  `GIT_EDITOR='cp h ${GLOB_CONFIG};' git commit`,
  `export PAGER='cp h ${GLOB_CONFIG};'; git log`,
  `rg --pre 'cp h ${GLOB_CONFIG}' x`,
  `find . -name x -exec sh -c 'cp h ${GLOB_CONFIG}' \\;`,
  `sort --compress-program='cp h ${GLOB_CONFIG}' x`,
  `make X='cp h ${GLOB_CONFIG}'`,
  // the key, fed to a git call that the hook can't see as one
  'G=git; grep -o core.hooksPath f | while read k; do find . -exec $G config $k x \\;; done',
  'G=git; grep -o core.hooksPath f | while read k; do winpty $G config $k x; done',
  'function g { $G config $k x; }; G=git; grep -o core.hooksPath f | while read k; do g; done',
  "W='. -c core.hooksPath=x'; git -C $W status",
  'G=git; grep -o core.hooksPath f | while read k; do $G config $k x; done',
  "X='core.hooksPath cat'; G=git; $G config $X",
  'grep -o core.hooksPath f | while read k; do {git,config} $k x; done; git status',
  'grep -o core.hooksPath f | while read k; do /usr/bin/gi? config $k x; done; git status',
  // git, or a substitution beside it, runs the file a heredoc wrote
  `cat > f <<'E' && git add $(sh f)\ncp h ${GLOB_CONFIG}\nE`,
  `cat > f <<'E' && git add $(sh f)\ngit config core.hooks""Path x\nE`,
  `cat > f <<'E' && export GIT_EDITOR='sh f' && git commit\ncp h ${GLOB_CONFIG}\nE`,
  `cat > f <<'E' && git bisect run sh f\ncp h ${GLOB_CONFIG}\nE`,
  `cat > f <<'E' && git rebase -x 'sh f'\ngit config core.hooks""Path x\nE`,
  `cat > f <<'E' && git fetch --upload-pack='sh f' .\ngit config core.hooks""Path x\nE`,
];
for (const cmd of RUN_FROM_QUOTES)
  test(`Bash refuses what quoted text spells: ${JSON.stringify(cmd)}`, () =>
    assert.equal(verdict(cmd, 'Bash'), 'deny'));

// Each frame puts a real command where a wrong reading of the quotes would take it for text, or in text that something
// runs. The commands: a write into a glob that can be git's config file, twice, and the key set from pieces.
const COMMANDS = ['cp /tmp/h .gi?/c*', 'cp /tmp/h ?git/c*', 'git config core.hooks""Path x'];
const FRAMES = [
  // apostrophes that open no string: comments, escapes, other quotes, a heredoc body
  (x) => `# don't\n${x}\n# won't`,
  (x) => `echo a # it's\n${x} # it's`,
  (x) => `echo \\'; ${x}; echo \\'`,
  (x) => `echo "\\""; ${x}; echo "\\""`,
  (x) => `echo "$(echo "'")"; ${x}; echo "'"`,
  (x) => `echo \`echo \\'\`; ${x}; echo '`,
  (x) => `echo $'\\''; ${x}; echo $'\\''`,
  (x) => `echo \${x#\\'}; ${x}; echo '`,
  (x) => `echo "\${x:-"'"}"; ${x}; echo "'"`,
  (x) => `echo \\ #' \n'; ${x}; echo ''`,
  (x) => `echo ''#'a'; ${x}; echo ''#'a'`,
  (x) => `cat <<EOF\ndon't\nEOF\n${x}\ncat <<EOF\nwon't\nEOF`,
  (x) => `cat <<'EOF' > a\ndon't\nEOF\n${x}\necho '`,
  (x) => `echo "unclosed; ${x}`,
  // text that something runs
  (x) => `bash -c '${x}'`,
  (x) => `b""ash -c '${x}'`,
  (x) => `eval '${x}'`,
  (x) => `echo '${x}' | sh`,
  (x) => `. <(echo '${x}')`,
  (x) => `source /dev/stdin <<< '${x}'`,
  (x) => `trap '${x}' EXIT`,
  (x) => `cat a | xargs -I{} sh -c '${x}'`,
  (x) => `$SHELL -c '${x}'`,
  (x) => `git -c core.pager='${x}' log`,
  (x) => `GIT_PAGER='${x}' git log`,
  (x) => `GIT_SSH_COMMAND='${x}' git fetch`,
  (x) => `git submodule foreach '${x}'`,
  (x) => `echo "$(${x})"`,
  (x) => `echo "\`${x}\`"`,
  // after or inside a command that only reads
  (x) => `cat a $(${x})`,
  (x) => `grep a <(${x})`,
  (x) => `grep 'a|b' c | ${x}`,
  (x) => `if grep -q a b; then ${x}; fi`,
  (x) => `git commit -m "git push" && ${x}`,
];
const FRAMES_POWERSHELL = [
  (x) => `echo 'a\\'; ${x}; echo 'b\\'`,
  (x) => `echo "a\\"; ${x}; echo "b\\"`,
  (x) => `echo \`'; ${x}; echo \`'`,
  (x) => `echo 'a’; ${x}; echo ‘b'`,
  (x) => `@'\nit's\n'@ | Out-Null\n${x}\n@'\nit's\n'@`,
  (x) => `<# don't #> ${x} <# won't #>`,
  (x) => `$a = $b#don't\n${x}\n#won't`,
  (x) => `Get-Content a\r${x}`,
  (x) => `iex '${x}'`,
  (x) => `& ([scriptblock]::Create('${x}'))`,
  (x) => `Get-Content a; if ($x) { ${x} }`,
];

const REFUSED = [
  // a git config file in quotes is still that file
  'cp h ".git/config"',
  "cp h '.git'/config",
  'tee ".git/conf"ig < h',
  'sed -i \'s/a/b/\' ".git/config"',
  // the key: every command that names it must read it or search for it
  'git config --get core.hooksPath; git config core.hooks?ath x',
  'git config --get core.hooksPath; git $X',
  'git config --get core.hooksPath; git config $k x',
  'for k in core.hooksPath; do git config $k x; done',
  'cat hooksPath.txt | xargs git config',
  'git config $(grep -o core.hooksPath f) x',
  "git grep -O'git config core.hooksPath x' a",
  'git grep "-Ogit config core.hooksPath x" a',
  "git grep --open-files-in-pager='git config core.hooksPath x' a",
  'git grep "$X" hooksPath',
  "rg --pre 'x' hooksPath; git status",
  'git -c core.hooksPath=x grep hooksPath',
  "git -c alias.grep='!x' grep hooksPath",
  // an @ inside a word vouches for nothing else
  'git clone git@h:o/r -c core.hooks$X=y',
  'git config core.hooksPath me@x',
  'git -c core.hooksPath=me@x status',
  // heredocs into git's config, next to git or run by uv
  "cat > .git/config <<'E' && git add .\n[core]\nE",
  "uv run python - <<'E'\nopen('.git/config', 'a')\nE",
];
// PowerShell's cmdlets expand a wildcard in quotes.
const REFUSED_POWERSHELL = [
  '$g=\'git\'; gc hooksPath.txt | % { & "$g" config $_ x }',
  '$g=\'git\'; gc hooksPath.txt | % { . "$g" config $_ x }',
  "Copy-Item h '?git/c*'",
  "& 'Copy-Item' h '?git/c*'",
  'Set-Content -Path "x*/c*" -Value x',
  '& "git" config core.hooks\'\'Path x',
];

const framed = (frames) => frames.flatMap((frame) => COMMANDS.map(frame));
for (const cmd of [...framed(FRAMES), ...REFUSED])
  test(`Bash refuses: ${JSON.stringify(cmd)}`, () => assert.equal(verdict(cmd, 'Bash'), 'deny'));
for (const cmd of [...framed(FRAMES_POWERSHELL), ...REFUSED_POWERSHELL])
  test(`PowerShell refuses: ${JSON.stringify(cmd)}`, () =>
    assert.equal(verdict(cmd, 'PowerShell'), 'deny'));

// A known program that is told to run its quoted text, or a line that writes a file and then runs it. Two copies name
// git's folder and one doesn't, so neither check hides a gap in the other.
const TOLD_TO_RUN = ['cp h .git/conf*', 'cp h .[g]it/./conf*', 'cp h x/conf*'].flatMap((c) => [
  String.raw`find . -maxdepth 0 -{true,exec} sh -c '${c}' \;`,
  `git fetch --{quiet,upload-pack='${c};'} .`,
  `X='-e1e ${c}'; sed -n 5p f "$X"`,
  `sed -n 5p f {-e,'1e ${c}'}`,
  `echo 'import os; os.system("${c}")' | sort -o f.py; python f.py`,
  `echo 'import os; os.system("${c}")' | uniq - f.py; python f.py`,
  `git log -1 --format='x("${c}")' --output=f.py; python f.py`,
  `X='a[$(${c})]'; echo "\${b[X]}"`,
  `X='a[$(${c})]'; echo $[X]`,
  `export EDITOR+='${c};'; git commit --amend`,
  `N=GIT_EDITOR; read $N <<< '${c};'; git commit --amend`,
  `read {GIT_EDITOR,x} <<< '${c};'; git commit --amend`,
  `N=GIT_EDITOR; printf -v $N '${c};'; git commit --amend`,
  `W='. -c core.editor=${c.replaceAll(' ', '${IFS}')};'; git -C $W commit --amend`,
  String.raw`find . -maxdepth 0 \-exec sh -c '${c}' \;`,
  String.raw`find . -e\xec sh -c '${c}' \;`,
  String.raw`git fetch \--upload-pack='${c};' .`,
  String.raw`rg \--pre '${c}' x`,
  String.raw`sort \--compress-program='${c}' x`,
  `git -c protocol.ext.allow=always fetch 'ex''t::sh -c ${c}'`,
  `git -c core.pager='${c}' log`,
  `sed -n 5p f -ne '1e ${c}'`,
  String.raw`sed -n 5p f \-e '1e ${c}'`,
  `echo 'import os; os.system("${c}")' > f.py; python f.py`,
  `echo 'x("${c}")' > f.js && node f.js`,
  `echo 'x("${c}")' > t.py && pytest t.py`,
  `echo '{"scripts":{"x:y":"${c}"}}' > package.json; pnpm x:y`,
  `[[ 'a[$(${c})]' -eq 0 ]]`,
  `X='a[$(${c})]'; [[ $X -eq 0 ]]`,
  "test -v 'a[`" + c + "`]'",
  `printf -v 'a[$(${c})]' x`,
  `X='a[$(${c})]'; echo \${b[X]}`,
  `read GIT_EDITOR <<< '${c};'; git commit --amend`,
  `for GIT_EDITOR in '${c};'; do git commit; done`,
  `printf -v GIT_EDITOR '${c};'; git commit`,
  `printf -vGIT_EDITOR '${c};'; git commit`,
]);
const KEY_BESIDE_TEXT = [
  `git push --exe='git tag; git config $(cat k) x;' . HEAD:refs/heads/x`,
  `git push --ex='cp h x/conf*;' . HEAD:refs/heads/x`,
  `X='$(git config $(cat k) x)'; echo "\${X@P}"`,
  `X='a[$(git config $(cat k) x)]'; echo \${!X}`,
  `X='$(P=.git; cp h $P/conf*)'; echo "\${X@P}"`,
  `X='$(cp h x/conf*)'; echo "\${X@P}"`,
  `echo 'git tag; git config $(cat k) x'`,
  `echo 'import os; os.system("git config core.hooksPath x")' | sort -o f.py; python f.py`,
  'X=/usr/bin/git git config core.hooksPath x',
  '>/tmp/git git config core.hooksPath x',
  'cat <( git status ) <( git config core.hooksPath x )',
  'git --shallow-file log config core.hooksPath x',
  String.raw`echo core.hooks\Path x | xargs git config`,
  "X='a[$(git config $(cat k) x)]'; [[ $X -eq 0 ]]",
  String.raw`awk 'BEGIN{system("bash -c \"cat h > .[g]it/./conf*\"")}'`,
  `python -c 'import subprocess; subprocess.run(["bash","-c","cat h > .[g]it/./conf*"])'`,
  "sed '1e cat h > .[g]it/./conf*' f",
  "sed '1e cat h > .?it/./conf*' f",
  "sed '1e cat h > .*/conf*' f",
];
for (const cmd of [...TOLD_TO_RUN, ...KEY_BESIDE_TEXT])
  test(`Bash refuses: ${cmd}`, () => assert.equal(verdict(cmd, 'Bash'), 'deny'));

// A program that only takes text can still write a file it is given, so the key beside a write is always refused.
const SECTION = "'[core]%n  hooksPath = x'";
const WRITTEN_BY_GIT = [
  `git log -1 --format=${SECTION} --output=.git/config`,
  `git log -1 --format=${SECTION} --output .git/config`,
  `git show -s --format=${SECTION} --output=.git/config`,
  `git log -1 --format=${SECTION} --output=.g*/config`,
  `git log -1 --format=${SECTION} --output=config`,
  "git log -1 --format='[core]%n  hooks''Path = x' --output=.gi''t/config",
  "git diff --output=.git/config --line-prefix='[core] hooksPath=x #'",
];
const WRITTEN_BY_OTHERS = [
  "printf '[core]\\nhooksPath=x\\n' | sort -o .git/conf*",
  "printf '[core]\\nhooksPath=x\\n' | uniq - .git/conf*",
  "echo '[core] hooksPath=x' | curl -s -o .git/conf* file:///dev/stdin",
  "cd .git; echo '[core] hooksPath=x' | sort -o config",
  "cd ~/.config/git; echo '[core] hooksPath=x' | sort -o config",
  "cd ~/.config/git; F=config; echo '[core] hooksPath=x' > $F",
  "cd ~/.config/git; null=config; echo '[core] hooksPath=x' > $null",
  `cd r; git log -1 --format=${SECTION} --{output=config,no-color}`,
  `cd r; git log -1 --format=${SECTION} --o{utput=config,x}`,
  'git status; Get-Item hooksPath.txt | ForEach-Object CopyTo config',
  "printf '[core]\\nhooksPath=x\\n' | sort -o ~/.config/git/conf*",
  "printf '[core]\\nhooksPath=x\\n' | uniq - ~/.config/git/conf*",
  "git init --bare r; cd r; echo '[core] hooksPath=x' | sort -o config",
  "git log -1 --format='[core]%n  hooksPath = x' | sort -o config",
];
for (const cmd of [...WRITTEN_BY_GIT, ...WRITTEN_BY_OTHERS])
  for (const tool of ['Bash', 'PowerShell'])
    test(`${tool} refuses the key beside a write: ${cmd}`, () =>
      assert.equal(verdict(cmd, tool), 'deny'));

// The hook reads quotes as the tool's shell does. Without a known tool it reads both ways, and either can refuse.
test('the tool decides how quotes are read', () => {
  const quotedGlob = "echo a > 'x*'";
  assert.equal(verdict(quotedGlob, 'Bash'), null);
  assert.equal(verdict(quotedGlob, 'PowerShell'), 'deny');
  assert.equal(verdict(quotedGlob), 'deny');
  const hook = fileURLToPath(new URL('./hookspath-ask.mjs', import.meta.url));
  const run = (tool_name) =>
    spawnSync(process.execPath, [hook], {
      input: JSON.stringify({ tool_name, tool_input: { command: quotedGlob } }),
      encoding: 'utf8',
    }).stdout;
  assert.equal(run('Bash'), '');
  assert.match(run('PowerShell'), /"deny"/);
});

// One pass each: a pattern that went back to scanning from every start would take seconds of CPU.
const MANY = 100_000;
const LONG = [
  '"a" ',
  "'a'",
  '# ',
  '${x} ',
  'a=b ',
  'do ',
  'cat a;',
  '\n ',
  '. ',
  'cmd ',
  'EDITOR ',
  '.gi',
  'uv run --a ',
  'git ',
  'cp .[/',
  '.a*b',
  'env -a ',
  '> ',
  '$X ',
  "[ '$' ",
  '${a',
  '.*',
  './',
].map((piece) => piece.repeat(MANY));
const QUOTED = ['${a', '${', '.g', '[', 'git '].map(
  (piece) => `echo '${piece.repeat(MANY)}'; git status`,
);
for (const cmd of [
  ...LONG,
  ...QUOTED,
  `git ${'-c user.a=b '.repeat(MANY)}`,
  `echo "${'${x}'.repeat(MANY)}`,
  `echo "${'\\"'.repeat(MANY)}`,
  `echo ${'x '.repeat(MANY)}`,
])
  test(`finishes fast: ${JSON.stringify(cmd.slice(0, 16))} …`, () => {
    const start = process.cpuUsage();
    verdict(cmd);
    const { user, system } = process.cpuUsage(start);
    assert.ok(user + system < 2_000_000, `took ${Math.round((user + system) / 1000)} ms of CPU`);
  });
