/** Types for `second-look.mjs`, which runs under plain node; the test runs it with git, agy and the ledger stood in. */
import type { AgyRun, LedgerLine, QuotaStore } from './lib/agy.mjs';
import type { Verdict } from './lib/second-look.mjs';

export interface Outside {
  run?: (cmd: string, args: string[], timeout?: number, cwd?: string) => AgyRun;
  read?: () => LedgerLine[];
  append?: (entry: LedgerLine) => void;
  store?: QuotaStore;
  /** The checkout agy's copy is made of. */
  root?: string;
}
/** Reviews the commits about to be pushed, writing its material in `tmp`; returns the report and the verdict. */
export function secondLook(
  request: string,
  options: { railsOnly?: boolean; range?: string },
  tmp: string,
  outside?: Outside,
): { text: string; decided: Verdict };
