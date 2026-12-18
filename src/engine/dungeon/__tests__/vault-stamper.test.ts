import { describe, it, expect, vi } from 'vitest';
import { GameMap } from '../../grid/map';
import { TILES } from '../../grid/tile';
import { VaultStamper, type VaultBlueprint } from '../vaultStamp';
import { COTW_VAULTS } from '../../../content/cotw/vaults';
import { COTW_MONSTERS } from '../../../content/cotw/monsters';
import { DungeonGenerator } from '../dungeon-generator';
import { BspDungeonGenerator } from '../generator';
import { PRNG } from '../prng';
import { BraidWeaver } from '../corridors';
import type { MonsterDefinition } from '../../bestiary/monsterDefinitions';
import type { Monster } from '../../entities/monster';
import type { EngineRegistries } from '../../registries';

describe('Vault / Prefab Stamp Injector', () => {
  it('correctly parses ASCII templates and preserves template geometry', () => {
    const blueprint: VaultBlueprint = {
      id: 'test_vault',
      name: 'Test Vault',
      description: 'Test template layout',
      minFloor: 1,
      layout: [
        '#####',
        '#.~X#',
        '@+BP#',
        '#CM.#',
        '#####',
      ],
    };

    const map = new GameMap(10, 10, TILES.WALL);
    const prng = new PRNG(111);
    const result = VaultStamper.stamp(map, blueprint, 1, 1, 5, COTW_MONSTERS, [], () => prng.next());

    expect(result.width).toBe(5);
    expect(result.height).toBe(5);
    expect(result.connectors.length).toBe(1);
    expect(result.connectors[0]).toEqual({ x: 1, y: 3 });

    // Verify stamped tiles
    expect(map.getTile(2, 2)?.type).toBe('floor');
    expect(map.getTile(3, 2)?.type).toBe('shallow_water');
    expect(map.getTile(4, 2)?.type).toBe('chasm');
    expect(map.getTile(2, 3)?.type).toBe('door_closed');
    expect(map.getTile(3, 3)?.type).toBe('iron_bars');
    expect(map.getTile(4, 3)?.type).toBe('pillar');

    // Verify chest and monster spawned
    expect(result.chestSpawns.length).toBe(1);
    expect(result.chestSpawns[0]).toEqual({ x: 2, y: 4 });
    const chestItems = map.getItemsAt(2, 4);
    expect(chestItems.length).toBe(1);
    expect(chestItems[0].category).toBe('container');

    expect(result.monsterSpawns.length).toBe(1);
    expect(result.monsterSpawns[0]).toEqual({ x: 3, y: 4 });
    const mon = map.getEntityAt(3, 4);
    expect(mon).not.toBeNull();
    expect(mon?.isAlive()).toBe(true);
  });

  it('validates canonical CotW vaults and stamps them cleanly', () => {
    expect(COTW_VAULTS.length).toBeGreaterThanOrEqual(4);
    const names = COTW_VAULTS.map((v) => v.name);
    expect(names).toContain('The Sunken Cistern');
    expect(names).toContain('The Colonnade Arena');
    expect(names).toContain('The Fortified Strongroom');
    expect(names).toContain('The Chasm Crossing');

    const prng = new PRNG(222);
    for (const vault of COTW_VAULTS) {
      const map = new GameMap(30, 25, TILES.WALL);
      const res = VaultStamper.stamp(map, vault, 2, 2, vault.minFloor, [], [], () => prng.next());
      expect(res.connectors.length).toBeGreaterThanOrEqual(1);
    }
  });

  // N5: the generator joins a vault to the floor only through its `@` connectors, and its
  // reachability check exempts vault interiors, so a vault with none was stamped walled off.
  const sealedVault = (doorRow: string, legend?: Record<string, string>): VaultBlueprint => ({
    id: 'sealed_vault',
    name: 'Sealed Vault',
    description: 'One way in, or none',
    minFloor: 1,
    layout: ['#####', '#.C.#', doorRow, '#####'],
    legend,
  });

  it('refuses a blueprint with no @, before touching the map', () => {
    const map = new GameMap(10, 10, TILES.WALL);
    expect(() => VaultStamper.stamp(map, sealedVault('#...#'), 1, 1, 5, [], [], () => 0.5)).toThrow(/sealed_vault.*no '@' connector/);
    expect(map.getTile(3, 3)?.type).toBe('wall');
    expect(map.getItemsAt(3, 2)).toEqual([]);
  });

  // The Dwarven Hearth Grotto dresses its @ as a cascade veil: still its entrance, so the
  // generator joins it (once the pack's tile was registered, it lost its connector).
  it('keeps a legend-dressed @ as a connector', () => {
    const map = new GameMap(10, 10, TILES.WALL);
    const res = VaultStamper.stamp(map, sealedVault('@...#', { '@': 'door_closed' }), 1, 1, 5, [], [], () => 0.5);
    expect(res.connectors).toEqual([{ x: 1, y: 3 }]);
    expect(map.getTile(1, 3)?.type).toBe('door_closed');
  });

  it("keeps a vault's own guards near their depth, and draws from the floor once they're stale", () => {
    const cistern = COTW_VAULTS.find((v) => v.id === 'sunken_cistern')!; // giant rats and kobolds
    const guards = (floor: number) => {
      const prng = new PRNG(99);
      const map = new GameMap(30, 25, TILES.WALL);
      VaultStamper.stamp(map, cistern, 2, 2, floor, COTW_MONSTERS, [], () => prng.next());
      return map.getAllEntities().map((e) => (e as { definitionId?: string }).definitionId);
    };
    const shallow = guards(4);
    expect(shallow.length).toBeGreaterThan(0);
    expect(shallow.every((id) => id === 'giant_rat' || id === 'kobold')).toBe(true);
    const deep = guards(44);
    expect(deep.length).toBe(shallow.length);
    expect(deep.some((id) => id === 'giant_rat' || id === 'kobold')).toBe(false);
  });

  // CON-3: a guard from deeper than the floor counted as weight 1, so it stood there at full strength.
  describe('a listed guard that does not belong to the floor', () => {
    const monster = (id: string, minFloor: number): MonsterDefinition => ({ ...COTW_MONSTERS[0], id, minFloor, placedOnly: undefined });
    const [local, deeper] = [monster('local', 10), monster('deeper', 11)];
    /** The guard one `M` spot gets, and how many random numbers the stamp drew for it. */
    const guardOf = (listed: MonsterDefinition, floor: number, candidates: MonsterDefinition[], opts: { named?: boolean; miniboss?: boolean } = {}) => {
      const blueprint: VaultBlueprint = {
        id: 'one_guard',
        name: 'One Guard',
        description: 'One spot, one listed guard',
        minFloor: 1,
        layout: ['###', opts.miniboss ? '@K#' : '@M#', '###'],
        ...(opts.miniboss ? { minibossId: listed.id } : { preferredMonsters: [listed.id] }),
      };
      const rng = vi.fn(() => 0.5);
      const registries = { monsters: new Map([[listed.id, listed]]) } as unknown as EngineRegistries;
      const map = new GameMap(5, 5, TILES.WALL);
      VaultStamper.stamp(map, blueprint, 1, 1, floor, candidates, [], rng, undefined, undefined, registries, undefined, undefined, undefined, opts.named);
      return { ids: map.getAllEntities().map((e) => (e as Monster).definitionId), draws: rng.mock.calls.length };
    };
    const listed = monster('listed', 10);

    // Two draws: which listed guard, and its id suffix. A swap adds one, for the floor's pick.
    it.each([
      { name: 'one floor too deep: swapped', floor: 9, candidates: [monster('local', 9), deeper], ids: ['local'], draws: 3 },
      { name: 'exactly at its floor: kept', floor: 10, candidates: [local, deeper], ids: ['listed'], draws: 2 },
      { name: 'a few floors old: kept', floor: 16, candidates: [local, deeper], ids: ['listed'], draws: 2 },
      { name: 'too old: swapped', floor: 30, candidates: [monster('local', 30)], ids: ['local'], draws: 3 },
      { name: 'too deep, and only deeper monsters to swap in: kept, the spot never empty', floor: 9, candidates: [deeper], ids: ['listed'], draws: 2 },
      { name: 'too old, and nothing to swap in: kept', floor: 30, candidates: [], ids: ['listed'], draws: 2 },
    ])('$name', ({ floor, candidates, ids, draws }) => {
      expect(guardOf(listed, floor, candidates)).toEqual({ ids, draws });
    });

    it('keeps a deeper guard in a vault content places by name, and a miniboss in any', () => {
      const here = [monster('local', 5)];
      expect(guardOf(listed, 5, here, { named: true }).ids).toEqual(['listed']);
      expect(guardOf(listed, 5, here, { miniboss: true }).ids).toEqual(['listed']);
    });
  });

  // The generator only stamps the vaults it is given: without COTW_VAULTS this once passed on
  // pillars and water from ordinary rooms. It now counts the stamps themselves.
  it('injects vaults into procedural dungeon generator on floors >= 3', () => {
    const stamp = vi.spyOn(VaultStamper, 'stamp');
    for (let seed = 2000; seed < 2020; seed++) {
      new DungeonGenerator({ width: 50, height: 35, floorNumber: 5, seed, spawnMonsters: false, vaults: COTW_VAULTS }).generate();
    }

    expect(stamp.mock.calls.length).toBeGreaterThan(0);
    for (const [, blueprint] of stamp.mock.calls) {
      expect(COTW_VAULTS).toContain(blueprint);
      expect(blueprint.minFloor ?? 1).toBeLessThanOrEqual(5);
    }
  });

  // The floor's later passes keep packmates, fixtures and stones out of what a layout reports;
  // rooms and corridors, the layouts' fallback, reported none, so a packmate could stand in a vault.
  it('reports each vault it stamps, where it stamped it', () => {
    const stamp = vi.spyOn(VaultStamper, 'stamp');
    let reported = 0;
    for (let seed = 2000; seed < 2020; seed++) {
      stamp.mockClear();
      const floor = new BspDungeonGenerator().generate({ width: 50, height: 35, floorNumber: 5, seed, spawnMonsters: false, vaults: COTW_VAULTS });
      const rects = floor.vaultRects ?? [];
      // A failed attempt stamps too; the floor returned is one attempt's, so its vaults are the last ones stamped.
      const last = stamp.mock.calls.slice(-rects.length || stamp.mock.calls.length);
      if (rects.length === 0) continue;
      reported += rects.length;
      for (const [i, r] of rects.entries()) {
        const [, blueprint, x, y] = last[i];
        expect(r).toMatchObject({ x1: x, y1: y, x2: x + blueprint.layout[0].length - 1, y2: y + blueprint.layout.length - 1 });
        expect(floor.map.getTile(x + 1, y + 1)).toBeDefined();
      }
    }
    expect(reported).toBeGreaterThan(0);
  });

  it('stamps no vault when given none, or none deep enough', () => {
    const stamp = vi.spyOn(VaultStamper, 'stamp');
    const deepOnly = COTW_VAULTS.filter((v) => (v.minFloor ?? 1) > 2);
    expect(deepOnly.length).toBeGreaterThan(0);
    for (let seed = 2000; seed < 2010; seed++) {
      new DungeonGenerator({ width: 50, height: 35, floorNumber: 5, seed, spawnMonsters: false }).generate();
      new DungeonGenerator({ width: 50, height: 35, floorNumber: 2, seed, spawnMonsters: false, vaults: deepOnly }).generate();
    }
    expect(stamp).not.toHaveBeenCalled();
  });

  // N5: with no ordinary room (vaults fill maxRooms), a connector joined the nearest room center,
  // most often its own vault's: a corridor that never left the vault.
  it('joins each vault connector to another room when every room is a vault', () => {
    const vault = (id: string): VaultBlueprint => ({ id, name: id, description: id, minFloor: 1, layout: ['#####', '#...#', '@...#', '#####'] });
    const stamp = vi.spyOn(VaultStamper, 'stamp');
    const carve = vi.spyOn(BraidWeaver, 'carveCorridor');
    for (let seed = 1; seed <= 10; seed++) {
      stamp.mockClear();
      carve.mockClear();
      const vaults = [vault('vault_a'), vault('vault_b')];
      new DungeonGenerator({ width: 40, height: 30, maxRooms: 2, floorNumber: 5, seed, spawnMonsters: false, vaults, forcedVaultId: 'vault_a' }).generate();
      const stamped = stamp.mock.results.map((r) => r.value as ReturnType<typeof VaultStamper.stamp>);
      expect(stamped.length, `seed ${seed}`).toBeGreaterThan(1);
      for (const s of stamped) {
        const inside = (x: number, y: number) => x >= s.x && x < s.x + s.width && y >= s.y && y < s.y + s.height;
        for (const c of s.connectors) {
          const joins = carve.mock.calls.filter(([, x1, y1]) => x1 === c.x && y1 === c.y);
          expect(joins.length, `seed ${seed}`).toBeGreaterThan(0);
          for (const [, , , x2, y2] of joins) expect(inside(x2, y2), `seed ${seed}: ${s.vault.id} rejoins itself`).toBe(false);
        }
      }
    }
  });
});

/**
 * R-ai-14: the floor's monster and loot passes skip rooms[0] as the arrival room, but BSP
 * pushed vault rooms first, so with a vault the arrival room was populated and the vault
 * skipped. The generator now returns its rooms arrival-first, as the layout strategies do.
 */
describe('R-ai-14 · a BSP floor lists its arrival room first', () => {
  it('rooms[0] holds the player spawn, vault or not', () => {
    for (let seed = 2000; seed < 2020; seed++) {
      const result = new DungeonGenerator({ width: 50, height: 35, floorNumber: 5, seed, spawnMonsters: false, vaults: COTW_VAULTS, forcedVaultId: 'floor5_rune_vault' }).generate();
      expect(result.forcedVaultPlaced, `seed ${seed}`).toBe(true);
      const first = result.rooms[0];
      const inside =
        result.playerSpawn.x >= first.x1 && result.playerSpawn.x <= first.x2 && result.playerSpawn.y >= first.y1 && result.playerSpawn.y <= first.y2;
      expect(inside, `seed ${seed}`).toBe(true);
    }
  });
});
