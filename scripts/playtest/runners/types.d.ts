export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWriteTokens?: number;
}

/** What every runner returns for one tester's session. */
export interface PlaySessionResult {
  /** 'max_turns', 'timeout', 'isolation', 'stopped: <reason>', 'api error: ...'; run.mjs sets 'quit' from actions.jsonl */
  ended: string;
  turns: number | null;
  estCostUsd: number | null;
  usage?: Usage;
  /** [] when verified isolated */
  isolation: string[];
  debriefRaw: string | null;
  debrief: Record<string, unknown> | null;
  stderr?: string;
}
