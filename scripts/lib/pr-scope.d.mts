/** Types for `pr-scope.mjs`, which `scripts/pr-scope.mjs` runs under plain node in CI. */

export const DOCS_ONLY: readonly RegExp[];
export function prScope(files: readonly string[] | null, event?: string): { docsOnly: boolean; why: string };
