import type { CombatStats } from '../types';
import type { TelegraphPattern } from '../ai/intent';
import { activeMonsterStore } from '../registries/monsterRegistryStore';
import type { ElementType, ElementalAffinity } from '../magic/elements';
import type { StatusType } from '../status/types';
import type { Item } from '../items/item';

export type AiBehaviorType = string;
// Built-in behavior type constants
export const BUILTIN_AI_TYPES = {
  MELEE: 'melee',
  CASTER: 'caster',
  COWARD: 'coward',
  BRUTE: 'brute',
} as const;

export interface LootDropRule {
  chance: number; // 0.0 - 1.0 probability
  /**
   * Receives the engine's seeded PRNG delegate; never use Math.random here (ARCHITECTURE.md §7.2).
   * `floor` is the floor the monster died on. Returning null drops nothing this time.
   */
  generate: (uniqueId: string, rng: () => number, floor?: number) => Item | null;
}

/** One entry in a monster's ordered spell preference (ARCHITECTURE.md §3). */
export interface MonsterSpellPreference {
  spellId: string;
  /** Skip this choice when the target already carries the status (e.g. do not re-apply a slow). */
  skipIfTargetHasStatus?: string;
  /** Chance to take this choice when it is eligible, 0..1. Omitted: always eligible (see `spellPreferences`). */
  chance?: number;
}

/** A content-declared wind-up ability the caster AI may telegraph (ARCHITECTURE.md §3). */
export interface MonsterTelegraphedAbility {
  /** Spell the monster must know for the ability to be available. */
  requiresSpellId: string;
  /** Display name shown in the telegraph. */
  name: string;
  /** Flavour line logged when the wind-up starts. `{monster}` is replaced with its name. */
  message: string;
  pattern: TelegraphPattern;
  range: number;
  radius: number;
  multiplier: number;
  element: string;
  spawnSurface?: string;
  /** Chance to telegraph when in range and off cooldown, 0..1. */
  chance: number;
  /** Turns of spell cooldown the ability costs. */
  cooldown: number;
}

export interface MonsterDefinition {
  id: string;
  name: string;
  minFloor?: number;
  stats: CombatStats;
  /** Another base attack from `floor` down, for a monster whose early blows are tuned apart from its deep ones. */
  attackFrom?: { floor: number; attack: number };
  speed: number;
  aiType: AiBehaviorType;
  resistances?: Partial<Record<ElementType, ElementalAffinity>>;
  statusImmunities?: StatusType[];
  onHitAffliction?: {
    type: StatusType;
    chance: number;
    duration: number;
    potency?: number;
  };
  spells?: string[];
  /**
   * Spell preference for the caster AI: entries with a condition or a chance are tried in order,
   * and the first that holds is cast; else one of the rest that reaches, in even shares (`ai/casterRules.ts`).
   * With no entry that applies the AI falls back to the known spells. Content decides what a
   * monster favours — the engine no longer names specific spells (ARCHITECTURE.md §3).
   */
  spellPreferences?: MonsterSpellPreference[];
  /**
   * A telegraphed, wind-up ability. Declaring it here keeps the name, flavour text, and
   * shape in the content pack instead of the engine's AI (§3, No Engine Creep).
   */
  telegraphedAbility?: MonsterTelegraphedAbility;
  /** Its own turns from one cast to the next (2 when omitted); a telegraphed ability has its own `cooldown`. */
  spellCooldown?: number;
  /**
   * Never drawn at random (floor population, vault fill, wandering spawns): the
   * monster appears only where content places it, e.g. a vault's `minibossId`.
   */
  placedOnly?: boolean;
  fleeHealthPercent: number;
  xpValue: number;
  lootTable: LootDropRule[];
  hooks?: import('../hooks/hookDispatcher').HookDescriptor[];
  /** How this monster must die to yield its magic (`magic/killRites.ts`). */
  killRite?: import('../magic/killRites').KillRiteDefinition;
  /**
   * Free-form creature tags (e.g. 'undead', 'aberration') resolved onto spawned
   * instances via `Entity.tags`/`hasTag()` (docs/architecture/content-extensibility.md). `hasTag` already
   * also matches faction and entity type, so a tag only needs to name things that
   * aren't already implied by those.
   */
  tags?: string[];
  /**
   * Monster AI Targeting Generalization (docs/architecture/content-companions.md Phase 2). Default
   * (omitted, i.e. 'player') preserves this monster's exact current behavior —
   * always engaging `engine.player` — with zero change. Opt a monster into
   * 'nearest_hostile' only when you want it capable of engaging a companion.
   */
  targetingMode?: 'player' | 'nearest_hostile';
  /**
   * Hunts in a pack (Q14, "packs surround"): drawn for a room's population, it brings packmates
   * of its kind, so `size[0]` to `size[1]` of them stand together (fewer only where the floor has
   * no cell left); and with the melee routine each closes on a free side of its prey, away from
   * its packmates (`ai/packTactics.ts`), rather than queueing behind them.
   */
  pack?: { size: [number, number] };
}

/**
 * Process-wide facade over whichever monster store is active (ARCHITECTURE.md §3).
 * It holds no map of its own: an engine's registrations live in that engine's store, and
 * this forwards there, so there is one copy of the data rather than two.
 */
export class MonsterRegistry {
  public static register(def: MonsterDefinition): void {
    activeMonsterStore().register(def);
  }

  public static registerAll(defs: MonsterDefinition[] | Record<string, MonsterDefinition>): void {
    activeMonsterStore().registerAll(defs);
  }

  public static get(id: string): MonsterDefinition | undefined {
    return activeMonsterStore().get(id);
  }

  public static has(id: string): boolean {
    return activeMonsterStore().has(id);
  }

  public static getAll(): MonsterDefinition[] {
    return activeMonsterStore().getAll();
  }

  public static clear(): void {
    activeMonsterStore().clear();
  }
}

export function getMonsterDefinition(id: string): MonsterDefinition | undefined {
  return MonsterRegistry.get(id);
}
