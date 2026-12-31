// Tests for hookspath-ask.mjs: which heredoc bodies it leaves out. Identical in every repo that carries the hook.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { withoutDataHeredocs } from './hookspath-ask.mjs';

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

