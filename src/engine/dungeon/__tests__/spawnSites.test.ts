import { describe, it, expect } from 'vitest';
import { GameMap } from '../../grid/map';
import { TILES } from '../../grid/tile';
import { FovManager } from '../../fov/fov-manager';
import { Visibility } from '../../fov/types';
import { Monster } from '../../entities/monster';
import { SpawnSiteFilter, StairsReach, standsInTheWay } from '../spawnSites';

/**
 * The one rule for where a monster may be put (R-ai-5, -16): reachable without a secret
 * door, not on stairs, outside the clear radius, and out of view when asked.
 */
function room(): GameMap {
  const map = new GameMap(20, 12, TILES.WALL);
  for (let y = 1; y <= 10; y++) for (let x = 1; x <= 12; x++) map.setTile(x, y, TILES.FLOOR);
  // A 3x3 cache at x 15-17 behind a secret door at (14, 5), with a ring of rock.
  map.setTile(13, 5, TILES.FLOOR);
  map.setTile(14, 5, TILES.SECRET_DOOR);
  for (let y = 4; y <= 6; y++) for (let x = 15; x <= 17; x++) map.setTile(x, y, TILES.FLOOR);
  return map;
}

describe('SpawnSiteFilter', () => {
  it('refuses a secret cache, the stairs, an occupied tile and the clear radius; allows open floor', () => {
    const map = room();
    map.setTile(10, 9, TILES.STAIRS_DOWN);
    map.addEntity(new Monster({ id: 'm', name: 'M', position: { x: 9, y: 2 }, stats: { hp: 5, maxHp: 5, attack: 1, defense: 0 } }));
    const sites = new SpawnSiteFilter(map, { anchor: { x: 2, y: 2 }, minDistance: 4 });

    expect(sites.allows(16, 5)).toBe(false); // the cache
    expect(sites.allows(10, 9)).toBe(false); // the stairs
    expect(sites.allows(9, 2)).toBe(false); // a monster stands there
    expect(sites.allows(4, 3)).toBe(false); // within 4 of the anchor
    expect(sites.allows(13, 5)).toBe(true); // in front of the secret door
    expect(sites.allows(8, 8)).toBe(true);
    expect(sites.sites().some((p) => p.x >= 15)).toBe(false);
  });

  it('refuses a tile in view when given the view', () => {
    const map = room();
    const fov = new FovManager(map.width, map.height);
    fov.setVisibility(8, 8, Visibility.Visible);
    const sites = new SpawnSiteFilter(map, { anchor: { x: 2, y: 2 }, minDistance: 4, hiddenFrom: fov });

    expect(sites.allows(8, 8)).toBe(false);
    expect(sites.allows(9, 8)).toBe(true);
  });

  it('walks through a closed door, which a monster can open', () => {
    const map = room();
    for (let y = 1; y <= 10; y++) map.setTile(6, y, TILES.WALL);
    map.setTile(6, 5, TILES.DOOR_CLOSED);
    const sites = new SpawnSiteFilter(map, { anchor: { x: 2, y: 2 }, minDistance: 1 });

    expect(sites.allows(10, 5)).toBe(true);
  });
});

describe('StairsReach', () => {
  const cell = { x: 16, y: 5 }; // in the cache, behind the door at (14, 5)
  const closeOff = (map: GameMap) => map.setTile(14, 5, TILES.WALL);

  it.each<[string, (map: GameMap) => void, boolean]>([
    ['a secret door', () => {}, true],
    ['a closed door', (map) => map.setTile(14, 5, TILES.DOOR_CLOSED), true],
    ['a locked door', (map) => map.setTile(14, 5, { ...TILES.DOOR_CLOSED, locked: true }), true],
    ['a temporary wall', (map) => {
      map.setTile(14, 5, TILES.FLOOR);
      map.tempWalls.raise(map, 14, 5, { hp: 5, turns: 5 });
    }, true],
    ['rock', closeOff, false],
  ])('behind %s, is there a way to the stairs', (_, close, reached) => {
    const map = room();
    map.setTile(2, 2, TILES.STAIRS_UP);
    close(map);
    expect(new StairsReach(map).reaches(cell.x, cell.y)).toBe(reached);
    expect(new StairsReach(map).strands({ x: 8, y: 8 }, cell)).toBe(!reached);
    expect(new StairsReach(map).strands(cell, cell)).toBe(false);
  });

  it.each([
    ['a secret door', () => {}],
    ['a closed door', (map: GameMap) => map.setTile(14, 5, TILES.DOOR_CLOSED)],
    ['an open door', (map: GameMap) => map.setTile(14, 5, TILES.DOOR_OPEN)],
  ])('with the doors barred, behind %s is cut off', (_, door) => {
    const map = room();
    map.setTile(2, 2, TILES.STAIRS_UP);
    door(map);
    expect(new StairsReach(map, true).reaches(cell.x, cell.y)).toBe(false);
    expect(new StairsReach(map, true).reaches(8, 8)).toBe(true);
  });

  it('finds nothing cut off on a floor with no staircase', () => {
    const map = room();
    closeOff(map);
    expect(new StairsReach(map).reaches(cell.x, cell.y)).toBe(true);
  });
});

describe('standsInTheWay', () => {
  it.each([
    ['the middle of a room', 6, 6, false],
    ['a corner of a room', 1, 1, false],
    ['the cell before a secret door', 13, 5, true],
    ['the cell before that, which the passage leaves from', 12, 5, true],
    ['a one-tile passage', 17, 9, true],
    ['a dead end', 18, 9, false],
  ])('%s', (_, x, y, inTheWay) => {
    const map = room();
    for (let px = 13; px <= 18; px++) map.setTile(px, 9, TILES.FLOOR);
    expect(standsInTheWay(map, x, y)).toBe(inTheWay);
  });
});
