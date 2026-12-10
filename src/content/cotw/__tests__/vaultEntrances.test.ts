import { describe, it, expect } from 'vitest';
import { cotwManifest } from '../index';
import { COTW_VAULTS } from '../vaults';
import { FLOOR21_PYLON_VAULT } from '../siphonPylon';
import { FIXTURE_VAULTS } from '../../../../tests/fixtures/fixture-pack';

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
