import { describe, it, expect } from 'vitest';
import { cotwManifest } from '../index';
import { COTW_VAULTS } from '../vaults';
import { FLOOR21_PYLON_VAULT } from '../siphonPylon';
import { SIPHON_VAULT_ID } from '../hostageRitual';
import { TRAIL_VAULT_ID } from '../trailOfTheTaken';
import { FIXTURE_VAULTS } from '../../../../tests/fixtures/fixture-pack';
import { GameMap } from '../../../engine/grid/map';
import { SpawnSiteFilter } from '../../../engine/dungeon/spawnSites';
import { VaultStamper, type VaultBlueprint } from '../../../engine/dungeon/vaultStamp';

// N5: VaultStamper.stamp throws on a blueprint with no `@`, since nothing would join it to the
// floor. A random-pool vault may never be drawn by a floor sweep, so check every one here.
describe('every pack vault has an @ entrance', () => {
  it('the cotw manifest lists every cotw vault, the floor-21 pylon included', () => {
    expect(cotwManifest.vaults).toBe(COTW_VAULTS);
    expect(COTW_VAULTS).toContain(FLOOR21_PYLON_VAULT);
  });

  const vaults = [
    ...COTW_VAULTS.map((v) => [`cotw ${v.id}`, v] as const),
    ...FIXTURE_VAULTS.map((v) => [`fixture ${v.id}`, v] as const),
  ];

  it.each(vaults)('%s', (_, vault) => {
    expect(vault.layout.some((row) => row.includes('@'))).toBe(true);
  });
});

/** The vaults that seal someone in on purpose, and why. */
const SEALED_ON_PURPOSE: Record<string, string> = {
  [SIPHON_VAULT_ID]: 'two of its warlocks chant behind bars beside the altar: the ritual is the encounter, not a fight with them',
  [TRAIL_VAULT_ID]: 'Gudrun is walled in behind a hidden door, which the hero searches for',
};

/** The guards, minibosses, chests and villagers of a blueprint that no entrance leads to, doors open. */
function cutOff(vault: VaultBlueprint): string[] {
  const cells = vault.layout.flatMap((row, y) => [...row].map((ch, x) => ({ ch, x, y, ...VaultStamper.parseSymbol(ch, vault.legend) })));
  const map = new GameMap(vault.layout[0].length, vault.layout.length);
  for (const c of cells) map.setTile(c.x, c.y, c.tile);
  const entrances = cells.filter((c) => c.ch === '@').map((c) => new SpawnSiteFilter(map, { anchor: { x: c.x, y: c.y }, minDistance: 0 }));
  return cells
    .filter((c) => c.isMonster || c.isMiniboss || c.isChest || c.isNpcSpawn)
    .filter((c) => !entrances.some((walk) => walk.reaches(c.x, c.y)))
    .map((c) => `${c.ch} at (${c.x},${c.y})`);
}

describe('D2-2: everyone and everything a vault holds can be walked to from an entrance', () => {
  it.each(COTW_VAULTS.filter((v) => !(v.id in SEALED_ON_PURPOSE)).map((v) => [v.id, v] as const))('%s', (_, vault) => {
    expect(cutOff(vault)).toEqual([]);
  });

  it.each(Object.entries(SEALED_ON_PURPOSE))('%s is scripted and still needs its excuse (%s)', (id) => {
    const vault = COTW_VAULTS.find((v) => v.id === id)!;
    expect(vault.scriptedOnly).toBe(true);
    expect(cutOff(vault)).not.toEqual([]);
  });

  it('the Chasm Crossing is a bridge one tile wide with the abyss on both sides', () => {
    const { layout } = COTW_VAULTS.find((v) => v.id === 'chasm_crossing')!;
    const span = layout.slice(1, -1).map((row) => row.slice(4, 9));
    expect(span.filter((row) => row !== 'XXXXX')).toEqual(['..M..']);
  });
});
