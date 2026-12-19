export interface RoundOptions {
  models: string[];
  personas: string[];
  turns: number;
  concurrency: number;
  timeoutMin: number;
  probeOnly: boolean;
  imgWidth: number;
}
export declare function parseArgs(argv: string[]): RoundOptions;
export declare function claudeArgs(opts: {
  model: string;
  systemPromptFile: string;
  mcpConfigFile: string;
  maxTurns: number;
  resume?: string;
  control?: boolean;
  disabledPlugins?: string[];
}): string[];
export declare const DEFAULT_DISABLED_PLUGINS: string[];
export declare function testerEnv(base?: Record<string, string | undefined>): Record<string, string | undefined>;
