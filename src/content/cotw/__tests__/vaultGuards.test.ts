import { describe, it, expect, vi } from 'vitest';
import { VaultStamper } from '../../../engine/dungeon/vaultStamp';
import { PRNG } from '../../../engine/dungeon/prng';
import { DungeonArc } from '../../../engine/quest/dungeonArc';
import { GameEngine } from '../../../engine/engine';
import { GameMap } from '../../../engine/grid/map';
import { Player } from '../../../engine/entities/player';
import { Monster } from '../../../engine/entities/monster';
import { cotwManifest } from '../index';
import { COTW_QUEST } from '../quest';
import { COTW_FLOOR_LAYOUTS } from '../floorLayouts';
import { COTW_VAULTS } from '../vaults';

const SEEDS = [11, 22, 33, 44, 55, 66];
const bandOf = (floor: number) => COTW_FLOOR_LAYOUTS.find((b) => floor >= b.minFloor && floor <= (b.maxFloor ?? floor))!;
const landmarksOf = (floor: number) => (bandOf(floor).params?.landmarkVaultIds as string[] | undefined) ?? [];
const forcedOn = (floor: number) =>
  cotwManifest.runeOfReturn?.acquisition?.floor === floor
    ? cotwManifest.runeOfReturn.acquisition.vaultId
    : cotwManifest.scriptedVaultPlacements?.find((p) => p.floor === floor)?.vaultId;

/** The shallowest floor the random pass can stamp a vault on; undefined for one content only places by name. */
function shallowestRandomFloor(vault: (typeof COTW_VAULTS)[number]): number | undefined {
  if (vault.scriptedOnly) return undefined;
  for (let floor = vault.minFloor; floor <= (vault.maxFloor ?? 49); floor++) {
    if (bandOf(floor).params?.randomVaults !== false && !landmarksOf(floor).includes(vault.id) && forcedOn(floor) !== vault.id) return floor;
  }
  return undefined;
}

const randomVaults = COTW_VAULTS.flatMap((vault) => {
  const floor = shallowestRandomFloor(vault);
  return floor === undefined ? [] : [{ id: vault.id, floor, vault }];
});

const engine = new GameEngine({
  map: new GameMap(10, 10),
  player: new Player({ id: 'p', name: 'P', position: { x: 1, y: 1 } }),
  manifest: cotwManifest,
});

/** The guards standing on a stamped vault's `M` spots. */
function guardIds(map: GameMap, spots: { x: number; y: number }[]): string[] {
  return spots.map(({ x, y }) => {
    const guard = map.getEntityAt(x, y);
    return guard instanceof Monster ? guard.definitionId! : 'nobody';
  });
}

/**
 * CON-3: a random vault held guards from far below its floor (a floor-24 Frost Drake on floor 18,
 * floor-12 Ogres on floor 7). A vault content places by name keeps the guards it lists.
 */
describe("a vault's guards belong to its floor", () => {
  it('finds the random vaults, the two that used to hold the deepest guards among them', () => {
    expect(randomVaults.map((v) => v.id)).toEqual(expect.arrayContaining(['chasm_crossing', 'chasm_treasury']));
  });

  it.each(randomVaults)('$id, on floor $floor, its shallowest', ({ vault, floor }) => {
    const minFloorOf = new Map(cotwManifest.monsters.map((m) => [m.id, m.minFloor ?? 1]));
    for (const seed of SEEDS) {
      const prng = new PRNG(seed);
      const map = new GameMap(30, 25);
      const stamped = VaultStamper.stamp(map, vault, 2, 2, floor, cotwManifest.monsters, cotwManifest.items, () => prng.next());
      expect(stamped.monsterSpawns.length).toBeGreaterThan(0);
      for (const id of guardIds(map, stamped.monsterSpawns)) {
        expect(minFloorOf.get(id), `seed ${seed}: ${id}`).toBeLessThanOrEqual(floor);
      }
    }
  });

  it('holds a random vault to its floor on the floors it is drawn for', () => {
    const minFloorOf = new Map(cotwManifest.monsters.map((m) => [m.id, m.minFloor ?? 1]));
    const randomIds = new Set(randomVaults.map((v) => v.id));
    const stamp = vi.spyOn(VaultStamper, 'stamp');
    let checked = 0;
    for (const floor of [2, 7, 24, 30, 36, 45]) {
      for (const seed of SEEDS) {
        stamp.mockClear();
        const { map } = DungeonArc.generateFloor(floor, seed, COTW_QUEST, cotwManifest, 1, undefined, engine.registries);
        stamp.mock.calls.forEach(([, blueprint], call) => {
          if (!randomIds.has(blueprint.id) || landmarksOf(floor).includes(blueprint.id) || forcedOn(floor) === blueprint.id) return;
          const stamped = stamp.mock.results[call].value as ReturnType<typeof VaultStamper.stamp>;
          for (const id of guardIds(map, stamped.monsterSpawns)) {
            if (id === 'nobody') continue; // a later step moved or replaced it
            checked++;
            expect(minFloorOf.get(id), `floor ${floor}, seed ${seed}: ${blueprint.id} ${id}`).toBeLessThanOrEqual(floor);
          }
        });
      }
    }
    stamp.mockRestore();
    expect(checked).toBeGreaterThan(0);
  }, 30_000);

  it('stamps a forced vault, with its listed guards, on the rooms-and-corridors route too', () => {
    const placement = cotwManifest.scriptedVaultPlacements!.find((p) => COTW_VAULTS.find((v) => v.id === p.vaultId)!.layout.some((row) => row.includes('M')))!;
    const stamp = vi.spyOn(VaultStamper, 'stamp');
    const { map } = DungeonArc.generateFloor(placement.floor, SEEDS[0], COTW_QUEST, { ...cotwManifest, floorLayouts: [] }, 1, undefined, engine.registries);
    const call = stamp.mock.calls.findIndex(([, blueprint]) => blueprint.id === placement.vaultId);
    expect(call, placement.vaultId).toBeGreaterThanOrEqual(0);
    const stamped = stamp.mock.results[call].value as ReturnType<typeof VaultStamper.stamp>;
    expect(guardIds(map, stamped.monsterSpawns)).not.toContain('nobody');
    stamp.mockRestore();
  }, 30_000);

  // Floor 6's barrow and floor 18's pylon are landmarks, floor 36's hollow is scripted.
  it.each([
    { floor: 6, id: 'draugr_barrow', deeper: 'draugr' },
    { floor: 18, id: 'siphon_pylon', deeper: 'fire_giant' },
    { floor: 36, id: 'floor36_matriarch_hollow', deeper: 'rotwood_crawler' },
  ])('$id keeps its deeper $deeper on floor $floor', ({ floor, id, deeper }) => {
    const stamp = vi.spyOn(VaultStamper, 'stamp');
    const seen = new Set<string>();
    for (const seed of SEEDS) {
      stamp.mockClear();
      const { map } = DungeonArc.generateFloor(floor, seed, COTW_QUEST, cotwManifest, 1, undefined, engine.registries);
      const call = stamp.mock.calls.findIndex(([, blueprint]) => blueprint.id === id);
      if (call < 0) continue;
      const stamped = stamp.mock.results[call].value as ReturnType<typeof VaultStamper.stamp>;
      for (const guard of guardIds(map, stamped.monsterSpawns)) seen.add(guard);
    }
    expect([...seen]).toContain(deeper);
  });
});
