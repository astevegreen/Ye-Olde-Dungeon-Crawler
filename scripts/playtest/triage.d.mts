import type { LoggedAction, Signals, Truth } from './signals.mjs';

export interface TesterFolder {
  name: string;
  summary: Record<string, any> | null;
  signals: Partial<Signals> | null;
  actions: LoggedAction[];
}
export interface Complaint {
  id: string;
  kind: string;
  text: string;
  step?: number;
  at?: { tool: string; args?: Record<string, unknown>; shot: string | null; truth: Partial<Truth> | null } | null;
}
export interface Dossier {
  runs: number;
  arc: unknown;
  agreement: unknown;
  testers: Array<{ id: string; folder: string; complaints: Complaint[]; [k: string]: unknown }>;
}
export interface Evidence {
  source: string;
  tester: string;
  kind: string;
  step: number | null;
  shot: string | null;
  text: string;
}
export interface Finding {
  id: string;
  title: string;
  verdict: string | null;
  runs: number;
  of: number;
  testers: string[];
  backedBySignals: boolean;
  signals: string;
  explanation: string;
  code: { path: string; line: number | null; why: string }[];
  evidence: Evidence[];
}
export interface TriageResult {
  runs: number;
  findings: Finding[];
  ungrouped: number;
  warnings: string[];
  model?: string;
  costUsd?: number | null;
  plants?: import("./plants.mjs").PlantRecall[];
}
export declare const VERDICTS: string[];
export declare function cell(s: unknown): string;
export declare const FINDINGS_SCHEMA: Record<string, unknown>;
export declare const TRIAGE_SYSTEM: string;
export declare function loadRound(roundDir: string): { round: Record<string, any>; testers: TesterFolder[] };
export declare function buildDossier(round: { round: Record<string, any>; testers: TesterFolder[] }): Dossier;
export declare function triagePrompt(dossier: Dossier): string;
export declare function triageArgs(opts: { model: string; maxTurns?: number }): string[];
export declare function normalizeFindings(answer: unknown, dossier: Dossier): TriageResult;
export declare function findingsMarkdown(result: TriageResult, meta?: { round?: string; model?: string }): string;
export declare function triageAnswer(run: { result?: Record<string, unknown> | null; lastText?: string } | null): Record<string, any> | null;
export declare function triageRound(roundDir: string, opts?: { model?: string; timeoutMin?: number }): Promise<TriageResult>;
export declare function parseTriageArgs(argv: string[]): { roundDir: string; model: string; timeoutMin: number };
export declare function roundPlants(testers: TesterFolder[]): { id: string; planted: number }[];
