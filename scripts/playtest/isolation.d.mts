export declare const GAME_SERVER: string;
export declare const GAME_TOOLS: string[];
export declare const ALLOWED_TOOLS: string[];
export declare function checkInit(init: unknown): string[];
export declare const LEAK_MARKERS: string[];
export declare const PROBE_SYSTEM_PROMPT: string;
export declare const PROBE_PROMPT: string;
export declare function findLeaks(text: string, extra?: string[]): string[];
export declare function instructionFilesAbove(dir: string, exists?: (path: string) => boolean): string[];
