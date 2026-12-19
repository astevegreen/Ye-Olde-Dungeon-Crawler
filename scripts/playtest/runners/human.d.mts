import type { PlaySessionResult } from './types';

export interface HumanInput {
  kind: 'key' | 'click' | 'scroll';
  key?: string;
  x?: number;
  y?: number;
  button?: string;
  deltaY?: number;
}
export declare const QUIET_MS: number;
export declare function collapseKeys(keys: string[]): string[];
export declare function batchAction(inputs: HumanInput[]): { tool: string; args: Record<string, unknown> };
export declare function playHuman(session: {
  dir: string;
  gameUrl: string;
  opts: { timeoutMin: number; plant?: string | null; headless?: boolean };
  drive?: (page: unknown) => Promise<void>;
}): Promise<PlaySessionResult>;
