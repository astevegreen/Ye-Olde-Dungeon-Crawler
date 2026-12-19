import type { PlaySessionResult } from './types';

export declare const DEFAULT_DISABLED_PLUGINS: string[];
export declare function claudeArgs(opts: {
  model: string;
  systemPromptFile: string;
  mcpConfigFile: string;
  maxTurns: number;
  resume?: string;
  control?: boolean;
  disabledPlugins?: string[];
}): string[];
export declare function verifyIsolation(
  roundDir: string,
  gameUrl: string,
  model: string,
): Promise<{ ok: boolean; disabledPlugins: string[] }>;
export declare function playClaudeCli(opts: {
  dir: string;
  gameUrl: string;
  model: string;
  systemPromptFile: string;
  opts: { turns: number; timeoutMin: number; imgWidth: number; stallLimit?: number; disabledPlugins?: string[] };
}): Promise<PlaySessionResult>;
export interface ClaudeRun {
  sessionId: string | null;
  isolation: string[] | null;
  result: Record<string, unknown> | null;
  lastText: string;
  stderr: string;
  killed: string | null;
  code?: number | null;
}
export declare function runClaude(opts: {
  args: string[];
  prompt: string;
  cwd: string;
  transcript: string;
  timeoutMs: number;
  checkIsolation?: boolean;
}): Promise<ClaudeRun>;
