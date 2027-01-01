/** Types for `tracked-copy.mjs`, which the agy scripts run under plain node. */
import type { AgyRun } from './agy.mjs';

/** The checkout at `root`, and the main one when `root` is a worktree of it. */
export function checkouts(root: string): string[];
/** Writes the files committed at HEAD to `dir`/repo and returns that folder. */
export function trackedCopy(root: string, dir: string): string;
/** agy's `--settings` for one run: reads in its own folders only; no writes, commands, MCP or web. */
export function agySettings(roots: readonly string[]): string;
/** Text with every path on this PC taken out: `dirs` become repository paths, and the home folder ~. */
export function publicText(text: string, dirs: readonly string[], home?: string): string;
/** One review with agy in a fresh copy of `root`'s committed files; its answer or error comes back as public text. */
export function askInCopy<A extends { response: string }>(
  root: string,
  dir: string,
  agy: (args: string[], cwd: string) => AgyRun,
  ask: (run: (args: string[]) => AgyRun, extra: string[]) => A,
): A;
