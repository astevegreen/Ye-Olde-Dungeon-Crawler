// Whether a pull request changes docs alone (.github/workflows/ci.yml and playwright.yml, the `changes` job). A
// docs-only pull request skips the bundle, the gates and the browser runs; its required checks still report a pass,
// and the doc-reference test still runs. Owner, 4 Dec 2026 (merge-latency report, item H): "A-F and H".
// Types: pr-scope.d.mts.
//
// Docs-only means every file is Markdown or text under docs/, or a README outside the rail folders. Everything else
// gets the full run, rails above all: CLAUDE.md and ARCHITECTURE.md (the instructions every session loads), .claude/
// (skills, agents, hooks, settings), .agents/, .github/, .githooks/, and the agy prompts under scripts/.
export const DOCS_ONLY = [/^docs\/.+\.(?:md|txt)$/, /^(?!\.)(?:[^/]+\/)*README\.md$/];

// `files`: the paths the pull request changed, or null when they could not be listed. Unknown means the full run.
export function prScope(files, event = 'pull_request') {
  if (event !== 'pull_request') return { docsOnly: false, why: `a ${event} run always gets the full run` };
  if (!files) return { docsOnly: false, why: 'the files this pull request changed could not be listed' };
  if (files.length === 0) return { docsOnly: false, why: 'the pull request changed no file' };
  const other = files.filter((f) => !DOCS_ONLY.some((re) => re.test(f)));
  const more = other.length > 3 ? ' and ' + (other.length - 3) + ' more' : '';
  if (other.length) return { docsOnly: false, why: `it changes ${other.slice(0, 3).join(', ')}${more}` };
  return { docsOnly: true, why: `its ${files.length} file${files.length === 1 ? '' : 's'} are docs only: the fast path` };
}
