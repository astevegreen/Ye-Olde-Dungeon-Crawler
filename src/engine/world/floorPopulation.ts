import type { GameMap } from '../grid/map';
import { Monster } from '../entities/monster';

/**
 * The living monsters a floor must lose to be clear, and that its density limit counts. The
 * hero's own side (the companion, a summon, a risen foe) is never among them.
 */
export function livingFloorMonsters(map: GameMap): Monster[] {
  return map.getAllEntities().filter((e): e is Monster => e instanceof Monster && e.isAlive() && e.faction !== 'player');
}
