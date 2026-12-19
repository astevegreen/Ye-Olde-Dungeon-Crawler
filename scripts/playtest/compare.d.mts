import type { PlantRecall } from './plants.mjs';

export interface Reach {
  testers: number;
  of: number;
  medianStep: number | null;
}
export interface CompareFinding {
  id?: string;
  title: string;
  explanation?: string;
  runs?: number;
  of?: number;
  code?: { path: string; line?: number; why?: string }[];
}
export interface Similarity {
  score: number;
  sameFile: boolean;
  match: boolean;
}
export interface LoadedRound {
  name: string;
  round: { arc?: Record<string, unknown> & { reached?: Record<string, Reach> }; agreement?: Record<string, unknown>; summaries?: unknown[] };
  findings: { findings: CompareFinding[]; plants?: PlantRecall[] } | null;
}
export interface Comparison {
  now: string;
  before: string;
  runs: { now: number | null; before: number | null };
  arc: { milestone: string; before: Reach | null; now: Reach | null; change: string }[];
  deepestFloor: { now: unknown; before: unknown };
  agreement: { noEffect: Record<string, string>[]; stallScreens: Record<string, string>[] };
  findings: { rows: { now: CompareFinding; before: CompareFinding | null; similarity: Similarity | null }[]; gone: CompareFinding[] } | null;
  plants: { now: PlantRecall[]; before: PlantRecall[] };
}

export declare const MATCH: { threshold: number; sameFileBonus: number };
export declare function loadForCompare(roundDir: string): LoadedRound;
export declare function compareArc(now: unknown, before: unknown): Comparison['arc'];
export declare function compareAgreement(now: unknown, before: unknown): Comparison['agreement'];
export declare function similarity(a: CompareFinding, b: CompareFinding): Similarity;
export declare function compareFindings(now: CompareFinding[] | undefined, before: CompareFinding[] | undefined): NonNullable<Comparison['findings']>;
export declare function compareRounds(now: LoadedRound, before: LoadedRound): Comparison;
export declare function compareMarkdown(c: Comparison): string;
export declare function compareRoundDirs(roundDir: string, earlierDir: string): Comparison;
