import { resolveLastFloor } from '../actions/stairs';
import type { Merchant } from '../economy/merchant';
import type { GameEngine } from '../engine';
import type { GameMap } from '../grid/map';
import { DungeonArc } from '../quest/dungeonArc';
import { TownMapGenerator } from '../town/townMap';
import type { Position } from '../types';

/**
 * What `GameEngine.changeFloor` works out before and after it moves the hero: the floor they
 * arrive on, where they stand on it, and what they are told. Nothing here changes the engine
 * but the one seed a new dungeon floor draws.
 */

/** A floor to arrive on, the tile aimed for, and the merchants a new town brings. */
export interface FloorArrival {
  map: GameMap;
  spawn: Position;
  merchants?: ReadonlyMap<string, Merchant>;
}

/** Makes a floor the run has not been to: the town for 0, else the dungeon's. */
export function generateFloor(engine: GameEngine, floor: number): FloorArrival {
  const { manifest, player } = engine;
  if (floor === 0) {
    const { map, stairsDown, merchants } = new TownMapGenerator(undefined, undefined, manifest.town).generate();
    return { map, spawn: { x: stairsDown.x, y: stairsDown.y + 1 }, merchants };
  }
  const quest = manifest.quest && {
    ...manifest.quest,
    floorGenerators: manifest.quest.floorGenerators ?? manifest.floorGenerators,
    maxFloor: resolveLastFloor(engine),
  };
  const density = engine.pacts?.getAggregatedMutators().monsterDensityMultiplier ?? 1.0;
  // Seed the layout from the run's stream (§7.2); passing none let PRNG fall back
  // to the wall clock, so a run seed didn't reproduce its dungeon.
  const floorSeed = Math.floor(engine.prng.next() * 0x100000000);
  const { map, playerSpawn } = DungeonArc.generateFloor(floor, floorSeed, quest, manifest, density, player.difficulty, engine.registries);
  return { map, spawn: playerSpawn };
}

/** Where a hero returning to a floor arrives: at the stairs they take to it, or (10, 10) on one without them. */
export function returnToFloor(map: GameMap, floor: number, climbed: boolean): FloorArrival {
  const stairs = climbed ? 'stairs_down' : 'stairs_up';
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      // In town the hero stands below the stairs, not on them.
      if (map.getTile(x, y)?.type === stairs) return { map, spawn: { x, y: climbed && floor === 0 ? y + 1 : y } };
    }
  }
  return { map, spawn: { x: 10, y: 10 } };
}

/** What the log says as the hero arrives. */
export function arrivalLines(engine: GameEngine, floor: number, climbed: boolean): string[] {
  const { town, quest } = engine.manifest;
  if (floor === 0) return [`You climb up into the light of ${town?.name ?? 'the town'}, haven of adventurers.`];
  if (floor >= resolveLastFloor(engine)) {
    const title = quest?.bossLairTitle ?? `*** FLOOR ${floor}: THE BOSS'S LAIR ***`;
    return quest?.bossEntryMessage ? [title, quest.bossEntryMessage] : [title];
  }
  return [climbed ? `You climb back up to Floor ${floor}.` : `You descend into the cold darkness of Floor ${floor}...`];
}

/** The same arrival as the discovery feed puts it. */
export function arrivalNews(engine: GameEngine, floor: number, climbed: boolean): string {
  if (floor === 0) return `Returned to ${engine.manifest.town?.name ?? 'the town'}.`;
  if (floor >= resolveLastFloor(engine)) return `Breached the final lair on Dungeon Level ${floor}!`;
  return climbed ? `Ascended to Dungeon Level ${floor}.` : `Descended into Dungeon Level ${floor}.`;
}
