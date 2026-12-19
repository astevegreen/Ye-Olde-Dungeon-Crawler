export declare const MIN_STALL: number;
export interface Truth {
  inGame: boolean;
  screen?: string;
  uiHash?: string;
  hudHash?: string;
  floor?: number;
  deepestFloor?: number;
  turn?: number;
  x?: number;
  y?: number;
  hp?: number;
  maxHp?: number;
  level?: number;
  xp?: number;
  gold?: number;
  items?: number | null;
  kills?: number;
  status?: string | null;
  causeOfDeath?: string | null;
  killerName?: string | null;
  lastMessages?: string[];
  error?: string;
}
export interface LoggedAction {
  step: number;
  tool: string;
  args?: Record<string, unknown>;
  truth?: Truth;
  [k: string]: unknown;
}
export interface Stall {
  from: number;
  to: number;
  length: number;
  screen: string;
  inputs: string[];
}
export interface Signals {
  arc: Record<string, number | string | null | undefined>;
  inputs: number;
  noEffectInputs: number;
  noEffectShare: number;
  stalls: Stall[];
  noEffect: { input: string; count: number }[];
  screens: Record<string, number>;
  perception?: Perception | null;
}
export interface Perception {
  fields: Record<string, { said: unknown; actual: unknown; match: boolean | null }>;
  answered: number;
  correct: number;
  goal: unknown;
}
export declare function stateKey(t: Truth | null | undefined): string | null;
export declare function inputLabel(a: LoggedAction): string;
export declare function computeSignals(actions: LoggedAction[], opts?: { ended?: string | null }): Signals;
export declare function comparePerception(perceived: unknown, truth: Truth | null | undefined): Perception | null;
export declare function roundArc(
  list: Array<{ arc?: Signals['arc']; noEffectShare?: number; stalls?: number | Stall[] } | null>,
): {
  reached: Record<string, { testers: number; of: number; medianStep: number | null }>;
  deepestFloor: { median: number | null; max: number };
  noEffectShare: { median: number | null };
  stalls: number;
};
export declare const MIN_AGREE: number;
export declare function roundAgreement(
  list: Array<(Partial<Signals> & { debrief?: Record<string, unknown> | null }) | null>,
): {
  runs: number;
  noEffect: { input: string; runs: number }[];
  stallScreens: { screen: string; runs: number }[];
  misread: Record<string, { wrong: number; answered: number }>;
  ended: Record<string, number>;
  keepPlaying: Record<string, number>;
};
