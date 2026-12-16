// StatusType is now an open string to allow manifest-defined status effects
export type StatusType = string;

/** The statuses that take their bearer's turns. */
export const HOLD_STATUSES: readonly StatusType[] = ['stunned', 'paralysis'];

export interface StatusEffect {
  type: StatusType;
  duration: number;
  potency?: number;
  sourceEntityId?: string;
  /** Effect-specific scalar state, analogous to GameEventBase.data (ARCHITECTURE.md §4).
   * Lets a handler track extra per-instance state (e.g. the Rune of Return channel's
   * last-observed HP and whether this turn's action continued it) without every
   * status effect needing its own bespoke shape. */
  data?: Record<string, number | string | boolean | undefined>;
}

export interface SerializedStatusEffect {
  type: StatusType;
  duration: number;
  potency?: number;
  sourceEntityId?: string;
  data?: Record<string, number | string | boolean | undefined>;
}
