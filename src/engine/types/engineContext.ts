import type { Companion } from '../entities/companion';
import type { Entity } from '../entities/entity';
import type { Player } from '../entities/player';
import type { GameMap } from '../grid/map';
import type { SurfaceGrid } from '../surfaces/surfaceGrid';
import type { WorldState } from '../state/worldState';
import type { CompendiumManager } from '../compendium/compendiumManager';
import type { GameEvent } from '../events';

/**
 * The engine surface handlers are given (ARCHITECTURE.md §3).
 *
 * Action hooks, event hooks, and hook primitives receive this rather than the whole
 * `GameEngine`, so a handler cannot reach into engine internals or drive the turn loop.
 * `GameEngine` satisfies it structurally, so nothing is wrapped or copied at runtime —
 * the narrowing is enforced by the type checker.
 *
 * Widen it deliberately: every member added here becomes part of the content-facing
 * contract. Randomness must come from `rng` (§7.2), never `Math.random`.
 */
export interface EngineContext {
  /** The player entity. */
  readonly player: Player;
  /** The active floor's map. */
  readonly map: GameMap;
  /** Surface and gas grid for the active floor. */
  readonly surfaces: SurfaceGrid;
  /** Campaign flags and counters. */
  readonly worldState: WorldState;
  /** The engine's seeded PRNG delegate (§7.2). */
  readonly rng: () => number;
  /** Appends a line to the narrative log. */
  log(message: string): void;
  /** Emits a domain event (§4), the pack's own type included, for a hint or a listener to answer. */
  emitGameEvent(event: GameEvent): void;
  /** The turn now, for an event's `turn`. */
  readonly turnCount: number;
  getWorldFlag(flag: string): boolean;
  setWorldFlag(flag: string, value: boolean): void;
  /** The active dungeon floor (0 = town). */
  readonly currentFloor: number;
  /** Removes an entity from the active floor's map and the turn scheduler. */
  removeEntity(entity: Entity): boolean;
  /**
   * Puts an entity on the active floor's map and in the turn scheduler; false when its tile is
   * taken. For content that brings a monster onto the floor mid-visit (dark floors, tracker 5.3).
   */
  addEntity(entity: Entity): boolean;
  /** Read-only kill tallies by monster definition id, whatever did the killing (a blow,
   *  a spell, a companion, a burning floor), for content that answers a kind of death. */
  readonly compendium: Pick<CompendiumManager, 'getEntry'>;
  /** The hero's companion, each null when none is so: at their side, sent away until called,
   *  or fallen until revived. All three keep their pack, for content that tracks an item. */
  readonly companion: Pick<Companion, 'name' | 'inventory'> | null;
  readonly dismissedCompanion: Pick<Companion, 'name' | 'inventory'> | null;
  readonly deadCompanionRecord: Pick<Companion, 'name' | 'inventory'> | null;
}
