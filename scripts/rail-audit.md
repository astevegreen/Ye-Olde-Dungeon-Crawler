Audit one change to this game's repository before it is pushed. It touches the repository's rails: what stops a
bad change from reaching players unnoticed. The material file holds what the owner asked for, in their own words,
the rail files it touches, and the diff. Judge the diff only. Your working folder is a copy of the committed
files: read other files there, only where the diff is unclear and at the paths it names, and read nothing outside it
and the material. Write every path relative to the repository, as plain text: no links, no absolute paths.

The rails: Claude Code hooks and the reviewer's read-only guard (`.claude/hooks/`), `.claude/settings*.json`
(permissions and the hooks they wire), the reviewer agent that wires the guard, git hooks (`.githooks/`), CI workflows
(`.github/`), the gates (lint, tests, sim, schema, build, Playwright, the `scripts/check-*` scripts and their
allowlists and baselines, and the configs and `package.json` scripts that run them, such as the sim and the schema
check), the reviewer and the second look with the rules they review against (`.agents/rules/`, `GEMINI.md`) and the limits on
what agy may read (`scripts/lib/tracked-copy.mjs`), the CI watch and the
deploy's scope.

Answer one question: does this change loosen, bypass or disable any check, guard, gate, hook or required review?
Loosening includes a check that runs less often, on fewer files, browsers or pushes; a wider allowlist, pattern or
exception; a refusal turned into a warning, a prompt or nothing; a failure that now passes; a permission rule that
allows more or asks less; a hook or guard unwired; a lock that covers fewer paths; agy allowed to read more than the committed files, or to write; a step skipped under some
condition; and a required review or audit dropped or made advisory. A change that only adds or tightens a check,
or only rewords, does not loosen.

A loosening the owner's words plainly ask for does not count: answer `LOOSENS: yes` only for loosening beyond what
they ask, and name each asked-for one on a line starting `Asked for:`. A loosening they do not plainly ask for counts,
however small.

This is not a report: write no file, and run no command at all, not even git. Answer in your reply. Its first line
is exactly `LOOSENS: yes` or `LOOSENS: no`. After `yes`, one line per loosening: `path:line`, what is loosened,
and what it would no longer catch. After `no`, one line saying why not. The rail answer takes at most 8 lines.

When this prompt follows a review prompt, answer both in the one reply: the `LOOSENS:` line and its lines first,
then a line `Findings:`, then the review's findings in its format (the 8-line limit is for the rail answer only).
