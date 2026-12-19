import type { Truth } from './signals.mjs';

export declare const SETTLE_MS: number;
export declare const FIRST_SETTLE_MS: number;
export declare function nextFrames(page: unknown, n?: number): Promise<void>;
export declare function settle(page: unknown, ms?: number): Promise<void>;
export declare function openGame(opts: {
  gameUrl: string;
  plant?: string | null;
  start?: 'title' | 'dungeon';
  headless?: boolean;
  pending: { dialogs: string[]; pageErrors: string[]; blocked: string[] };
  beforeLoad?: (context: unknown) => Promise<void>;
}): Promise<{ browser: unknown; context: unknown; page: unknown }>;
export declare function startInDungeon(page: unknown): Promise<void>;
export declare function readTruth(page: unknown): Promise<Truth & { planted?: number }>;
