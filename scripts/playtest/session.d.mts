export declare const GAME_SERVER_SCRIPT: string;
export declare function gameServerVars(opts: {
  gameUrl: string;
  outDir: string;
  closed?: boolean;
  imgWidth?: number;
  stallLimit?: number;
  plant?: string | null;
  start?: string;
}): Record<string, string>;
export declare function parseDebrief(text: string | null | undefined): Record<string, unknown> | null;
export declare function log(msg: string): void;
export declare function findOnPath(name: string): string;
