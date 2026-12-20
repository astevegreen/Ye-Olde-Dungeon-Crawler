export interface Job {
  runner: string;
  model: string;
}
export interface RoundOptions {
  models: string[];
  personas: string[];
  runner: string;
  turns: number;
  concurrency: number;
  timeoutMin: number;
  probeOnly: boolean;
  imgWidth: number;
  keepScreenshots: number;
  stallLimit: number;
  repeat: number;
  probeModel: string | null;
  triage: boolean;
  triageModel: string;
  plant: string | null;
  compare: string | null;
  start: string;
  goal: string | null;
  jobs: Job[];
}
export declare const RUNNERS: string[];
export declare const STARTS: string[];
export declare function parseModel(spec: string, defaultRunner?: string): Job;
export declare function parseArgs(argv: string[]): RoundOptions;
export declare function jobName(job: Job, persona: string, play?: number, repeat?: number): string;
