import { describe, expect, it } from 'vitest';
import { GameEngine } from '../../engine';
import { GameMap } from '../../grid/map';
import { TILES } from '../../grid/tile';
import { Player } from '../../entities/player';
import { Monster } from '../../entities/monster';
import { MonsterRegistry, type MonsterDefinition } from '../../bestiary/monsterDefinitions';
import { populateDungeonFloor } from '../../dungeon/spawner';
import { DungeonGeneratorRegistry } from '../../dungeon/generator';
import { DungeonArc } from '../../quest/dungeonArc';
import type { GameContentManifest, QuestArcDefinition } from '../../types/manifest';
import { PRNG } from '../../dungeon/prng';

const packDef = (overrides: Partial<MonsterDefinition> = {}): MonsterDefinition => ({
  id: 'test_packer',
  name: 'Packer',
  stats: { hp: 30, maxHp: 30, attack: 1, defense: 0 },
  speed: 100,
  aiType: 'melee',
  xpValue: 5,
  fleeHealthPercent: 0,
  lootTable: [],
  pack: { size: [2, 3] },
  ...overrides,
});

function packer(id: string, x: number, y: number, definitionId = 'test_packer'): Monster {
  return new Monster({
    id,
    name: 'Packer',
    position: { x, y },
    stats: { hp: 30, maxHp: 30, attack: 1, defense: 0 },
    definitionId,
    aiType: 'melee',
    aiState: 'hunting',
    xpValue: 1,
    lootTable: [],
  });
}

/** An open hall with the hero in the middle and one packmate already at the hero's east side. */
function hall(def: MonsterDefinition) {
  const map = new GameMap(24, 12, TILES.WALL);
  for (let y = 1; y < 11; y++) for (let x = 1; x < 23; x++) map.setTile(x, y, TILES.FLOOR);
  const player = new Player({ id: 'hero', position: { x: 10, y: 5 }, stats: { hp: 500, maxHp: 500, attack: 1, defense: 50 } });
  const engine = new GameEngine({ map, player });
  MonsterRegistry.register(def);
  const first = packer('first', 11, 5, def.id);
  engine.addEntity(first);
  return { engine, player, first };
}

const chebyshev = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

describe('packs', () => {
  it('a pack monster closes on a free side of its prey, away from its packmates', () => {
    const { engine, player, first } = hall(packDef());
    const second = packer('second', 15, 5);
    engine.addEntity(second);

    for (let t = 0; t < 12 && chebyshev(second, player) > 1; t++) second.takeTurn(engine);

    expect(chebyshev(second, player)).toBe(1);
    expect(chebyshev(second, first)).toBeGreaterThan(1);
  });

  it('a monster that hunts alone takes the nearest side', () => {
    const { engine, player, first } = hall(packDef({ id: 'test_loner', pack: undefined }));
    const second = packer('second', 15, 5, 'test_loner');
    engine.addEntity(second);

    for (let t = 0; t < 12 && chebyshev(second, player) > 1; t++) second.takeTurn(engine);

    expect(chebyshev(second, player)).toBe(1);
    expect(chebyshev(second, first)).toBe(1);
  });

  describe('arriving', () => {
    const ROOMS = [0, 1, 2, 3].map((i) => ({ x1: 1 + i * 14, y1: 1, x2: 12 + i * 14, y2: 10 }));
    /** Four rooms side by side with an open way between them; each cell after the first room's is floor where `isFloor`. */
    const floorOf = (isFloor: (x: number, y: number) => boolean) => {
      const map = new GameMap(60, 12, TILES.WALL);
      for (const r of ROOMS) for (let y = r.y1; y <= r.y2; y++) for (let x = r.x1; x <= r.x2; x++) if (r === ROOMS[0] || isFloor(x, y)) map.setTile(x, y, TILES.FLOOR);
      for (let x = 1; x < 55; x++) map.setTile(x, 5, TILES.FLOOR);
      return map;
    };
    /** Every pack of 40 floors populated so, by the room it was drawn for. */
    const packsOf = (isFloor: (x: number, y: number) => boolean, vaults: typeof ROOMS = []) =>
      Array.from({ length: 40 }, (_, seed) => {
        const map = floorOf(isFloor);
        const rng = new PRNG(seed + 1);
        populateDungeonFloor(map, ROOMS, 5, [packDef()], () => rng.next(), 1, undefined, undefined, undefined, undefined, vaults);
        return ROOMS.map((_room, i) => map.getAllEntities().filter((e) => e.id.startsWith(`mon-5-${i}-`)));
      })
        .flat()
        .filter((pack) => pack.length > 0);

    it.each<[string, (x: number, y: number) => boolean]>([
      ['an open room', () => true],
      ['a room of pillars', (x, y) => x % 2 === 0 || y % 2 === 0],
      ['a room all rock but one row', () => false],
    ])('in %s, a pack comes whole and stands together', (_, isFloor) => {
      const packs = packsOf(isFloor);
      expect(packs.length).toBeGreaterThan(20);
      for (const [first, ...rest] of packs) {
        expect([1, 2]).toContain(rest.length);
        for (const mate of rest) expect(chebyshev(first, mate)).toBeLessThanOrEqual(2);
      }
    });

    it('leaves no packmate in a vault it is told of or the arrival room, and takes the nearest cell outside them', () => {
      // Each room's right half is a vault; the first room's way in is at its left edge.
      const vaults = ROOMS.slice(1).map((r) => ({ ...r, x1: r.x1 + 6 }));
      const shut = (x: number, y: number) => [...vaults, ROOMS[0]].some((r) => x >= r.x1 && x <= r.x2 && y >= r.y1 && y <= r.y2);
      for (const [, ...rest] of packsOf(() => true, vaults)) {
        expect(rest.length).toBeGreaterThanOrEqual(1);
        expect(rest.filter((m) => shut(m.x, m.y))).toEqual([]);
      }
    });

    it('keeps packmates out of the vaults and the arrival room a generated floor reports', () => {
      // The pack's room is striped with vaults, so each first monster stands in one or beside one.
      const stripes = [10, 12, 14, 16].map((x) => ({ x1: x, y1: 1, x2: x, y2: 7 }));
      const [thresholdRect, ...vaultRects] = stripes;
      const strategy = {
        id: 'test_striped_room',
        name: 'Striped room',
        generate: () => {
          const map = new GameMap(20, 9, TILES.WALL);
          for (let y = 1; y <= 7; y++) for (let x = 1; x <= 18; x++) if (x !== 8 || y === 4) map.setTile(x, y, TILES.FLOOR);
          const rooms = [
            { x1: 1, y1: 1, x2: 7, y2: 7, centerX: 4, centerY: 4 },
            { x1: 9, y1: 1, x2: 18, y2: 7, centerX: 13, centerY: 4 },
          ];
          return { map, playerSpawn: { x: 2, y: 4 }, stairsDown: { x: 2, y: 6 }, rooms, monsters: [], vaultRects, thresholdRect };
        },
      };
      DungeonGeneratorRegistry.register(strategy);
      try {
        const mates = Array.from({ length: 20 }, (_, seed) => {
          const manifest = { id: 'test', name: 'Test', monsters: [packDef()], items: [], spells: [] } as unknown as GameContentManifest;
          const { map } = DungeonArc.generateFloor(4, seed + 1, { floorGenerators: { 4: strategy.id } } as unknown as QuestArcDefinition, manifest);
          // `mon-<floor>-<room>-<draw>-<k>-<random>`: the first of a pack has no `k`.
          return map.getAllEntities().filter((e) => e.id.split('-').length === 6);
        }).flat();
        expect(mates.length).toBeGreaterThanOrEqual(20);
        expect(mates.filter((m) => stripes.some((r) => m.x === r.x1))).toEqual([]);
      } finally {
        DungeonGeneratorRegistry.unregister(strategy.id);
      }
    });

    it('is smaller only where the floor has no cell left', () => {
      const map = new GameMap(8, 8, TILES.WALL);
      map.setTile(5, 5, TILES.FLOOR);
      const rng = new PRNG(7);
      populateDungeonFloor(map, [{ x1: 1, y1: 1, x2: 2, y2: 2 }, { x1: 4, y1: 4, x2: 6, y2: 6 }], 5, [packDef()], () => rng.next());
      expect(map.getAllEntities()).toHaveLength(1);
    });
  });
});
