import type { GameEngine, TileDefinition } from '../engine';
import type { UiIconName } from './icons';

/** The town building whose door stands at (x, y), by name; undefined for any other tile. */
export function buildingDoorName(engine: GameEngine, x: number, y: number): string | undefined {
  const type = engine.map.getTile(x, y)?.type;
  if (engine.currentFloor !== 0 || (type !== 'door_closed' && type !== 'door_open')) return undefined;
  return engine.manifest?.town?.buildings.find((b) => b.door.x === x && b.door.y === y)?.name;
}

/**
 * A fixture's label: stairs, or a door, which names its town building (the map carries no shop signs, so
 * testers never found the shops by name, AI playtest round 2).
 */
export function fixtureLabel(engine: GameEngine, x: number, y: number): { icon: UiIconName; text: string } | null {
  const tile: TileDefinition | null | undefined = engine.map.getTile(x, y);
  const building = buildingDoorName(engine, x, y);
  if (building) return { icon: 'door', text: building };
  switch (tile?.type) {
    case 'stairs_down':
      return { icon: 'stairs', text: 'Stairs down' };
    case 'stairs_up':
      return { icon: 'stairs', text: 'Stairs up' };
    case 'door_closed':
      return { icon: 'door', text: 'Closed door' };
    case 'door_open':
      return { icon: 'door', text: 'Open doorway' };
    default:
      return null;
  }
}
