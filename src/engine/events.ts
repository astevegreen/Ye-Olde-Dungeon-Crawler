import type { LevelUpBonus } from './types/config';

/**
 * Domain events (ARCHITECTURE.md §4).
 *
 * Events are state transitions, not UI instructions. Two rules keep them usable by
 * presentation, audio, analytics, and save/replay tooling alike:
 *
 * 1. **Scalar payloads.** Events carry IDs and numbers, never live `Player`, `Entity`, or
 *    `Item` references. A live reference pins a mutable object, so a consumer reading an
 *    event later sees whatever that object became — and it cannot be serialized.
 * 2. **Open envelope.** `type` is a plain string. Content packs emit their own event types
 *    without editing this file; `BuiltInGameEventType` lists only the engine's own.
 */
export type EventScalar = string | number | boolean | null;

/** Every event carries these; specific types add their own scalar fields. */
export interface GameEventBase {
  /** Event name. Built-ins are listed in `BuiltInGameEventType`; content may use its own. */
  type: string;
  /** Turn the event was emitted on, for ordering and replay. */
  turn: number;
  /** Entity that caused the transition, by ID. */
  actorId?: string;
  /** Entity the transition happened to, by ID. */
  targetId?: string;
  /** Item involved, by ID. */
  itemId?: string;
  /** Additional scalar detail. Keep it flat and JSON-safe. */
  data?: Record<string, EventScalar | undefined>;
}

export type BuiltInGameEventType =
  | 'player_leveled_up'
  | 'chaotic_proc'
  | 'uncurse'
  | 'damage_dealt'
  | 'attack_missed'
  | 'spell_aimed'
  | 'spell_hit'
  | 'entity_killed'
  | 'level_transition'
  | 'rune_of_return_discovered'
  | 'mastery_unlocked'
  | 'mastery_perk_selected'
  // Magic systems (magic/killRites.ts, magic/altars.ts); details in the scalar `data` bag
  | 'kill_rite_performed'
  | 'altar_reached'
  | 'altar_rite_performed'
  | 'void_debt_accrued';

export interface PlayerLeveledUpEvent extends GameEventBase {
  type: 'player_leveled_up';
  level: number;
  newLevel: number;
  statPointsAwarded: number;
  unspentStatPoints: number;
  statGains?: LevelUpBonus;
}

export interface ChaoticProcEvent extends GameEventBase {
  type: 'chaotic_proc';
  procType: string;
  description: string;
  damageDealt?: number;
  teleportDestination?: { x: number; y: number };
}

export interface UncurseEvent extends GameEventBase {
  type: 'uncurse';
  removedModifiers: string[];
}

export interface DamageDealtEvent extends GameEventBase {
  type: 'damage_dealt';
  amount: number;
  element?: string;
  killed: boolean;
  /** The blow was a critical hit. */
  critical?: boolean;
}

/** A melee blow that did not land (missed or evaded): `actorId` swung at `targetId`. */
export interface AttackMissedEvent extends GameEventBase {
  type: 'attack_missed';
}

/** A creature hostile to the hero cast a spell aimed at the hero's tile, landing or not: `actorId` at `targetId`. */
export interface SpellAimedEvent extends GameEventBase {
  type: 'spell_aimed';
  spellId: string;
}

/**
 * A spell hurt a creature: `actorId`'s spell took `amount` HP off `targetId` (a spell's hit or a
 * chain's hop). Kept apart from `damage_dealt`, which is a melee blow's and plays its swing.
 */
export interface SpellHitEvent extends GameEventBase {
  type: 'spell_hit';
  amount: number;
  element: string;
  killed: boolean;
}

/**
 * A cast went short of mana and the hero's debt grew (magic/manaOverflow.ts): `actorId` owes
 * `data.deficit` more, `data.totalDebt` in all; `data.tier` is the pack's overflow tier that
 * debt has reached, 0 below the first.
 */
export interface VoidDebtAccruedEvent extends GameEventBase {
  type: 'void_debt_accrued';
  data: Record<string, EventScalar | undefined> & { deficit: number; totalDebt: number; tier: number };
}

export interface EntityKilledEvent extends GameEventBase {
  type: 'entity_killed';
  xpAwarded?: number;
}

export interface LevelTransitionEvent extends GameEventBase {
  type: 'level_transition';
  fromFloor: number;
  toFloor: number;
}

export interface RuneOfReturnDiscoveredEvent extends GameEventBase {
  type: 'rune_of_return_discovered';
}

/** Slayer's Compendium mastery reached — the player may now choose a perk. */
export interface MasteryUnlockedEvent extends GameEventBase {
  type: 'mastery_unlocked';
  /** 'species' = one monster type; 'category' = a whole `MonsterCategoryDefinition`. */
  scope: 'species' | 'category';
  /** Monster definition ID (species) or category ID. */
  masteryId: string;
  name: string;
  kills: number;
}

export interface MasteryPerkSelectedEvent extends GameEventBase {
  type: 'mastery_perk_selected';
  scope: 'species' | 'category';
  masteryId: string;
  perkId: string;
}

/**
 * Any event. The union names the built-ins for authoring convenience, and
 * `GameEventBase` keeps it open so content packs can emit their own types.
 */
export type GameEvent =
  | PlayerLeveledUpEvent
  | ChaoticProcEvent
  | UncurseEvent
  | DamageDealtEvent
  | AttackMissedEvent
  | SpellAimedEvent
  | SpellHitEvent
  | VoidDebtAccruedEvent
  | EntityKilledEvent
  | LevelTransitionEvent
  | RuneOfReturnDiscoveredEvent
  | MasteryUnlockedEvent
  | MasteryPerkSelectedEvent
  | GameEventBase;

/**
 * Narrows an event to a built-in type.
 *
 * The envelope is open (`type` is a plain string so content can add its own), which stops
 * TypeScript from discriminating the union on a literal. This restores that:
 *
 * ```ts
 * if (isGameEvent(event, 'player_leveled_up')) { event.newLevel; }
 * ```
 */
export function isGameEvent<T extends BuiltInGameEventType>(
  event: GameEvent,
  type: T
): event is Extract<GameEvent, { type: T }> {
  return event.type === type;
}
