import type { PlaySessionResult } from './types';

export declare const OMITTED_SCREENSHOT: string;
export declare function pruneOldScreenshots<T>(messages: T[], keepLast: number): T[];
export declare const API_PROVIDERS: Record<string, { keyEnv: string }>;
export declare function apiKeyEnv(runner: string): string | undefined;
export declare function playApi(opts: {
  runner: string;
  dir: string;
  gameUrl: string;
  model: string;
  system: string;
  opts: { turns: number; timeoutMin: number; imgWidth: number; keepScreenshots: number; stallLimit?: number };
}): Promise<PlaySessionResult>;
