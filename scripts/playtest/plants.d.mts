import type { Dossier, Finding } from './triage.mjs';

export interface Plant {
  about: string;
  css?: string;
  relabel?: Record<string, string>;
  swapHelpKeys?: boolean;
  detect: RegExp;
  perception?: string;
}
export interface PlantRecall {
  id: string;
  about: string;
  planted: number | null;
  raised: { runs: number; of: number; testers: string[] };
  inFindings: string[];
  found: boolean;
  misread: { field: string; wrong: number; answered: number } | null;
}
export declare const PLANTS: Record<string, Plant>;
export declare function getPlant(id: string): Plant;
export declare function plantScript(id: string): string;
export declare function plantRecall(id: string, dossier: Dossier, findings: Finding[], opts?: { planted?: number | null }): PlantRecall;
