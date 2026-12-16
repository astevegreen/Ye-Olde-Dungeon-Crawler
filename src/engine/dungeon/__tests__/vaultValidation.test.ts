import { describe, it, expect } from 'vitest';
import { validateManifest, type GameContentManifest } from '../../types/manifest';
import { BUILT_IN_VAULT_SYMBOLS, VaultStamper, type VaultBlueprint } from '../vaultStamp';
import { COTW_VAULTS } from '../../../content/cotw/vaults';
import { cotwManifest } from '../../../content/cotw';
import { FIXTURE_VAULTS, fixtureManifest } from '../../../../tests/fixtures/fixture-pack';

const good: VaultBlueprint = {
  id: 'test_vault',
  name: 'Test',
  description: 'A test vault.',
  minFloor: 2,
  maxFloor: 5,
  layout: ['####', '@.M#', '####'],
};

function manifestWith(vault: Partial<VaultBlueprint>): GameContentManifest {
  return { id: 'testpack', name: 'Test', vaults: [{ ...good, ...vault }] } as GameContentManifest;
}

describe('validateManifest: vault blueprints', () => {
  it('accepts a well-formed vault', () => {
    expect(() => validateManifest(manifestWith({}))).not.toThrow();
  });

  it.each([
    ['an empty layout', { layout: [] }, /layout has no rows/],
    ['a layout of one empty row', { layout: [''] }, /layout has no rows/],
    ['ragged rows', { layout: ['####', '@.M', '####'] }, /row 1 is 3 wide, row 0 is 4/],
    ['an unknown symbol', { layout: ['####', '@.Z#', '####'] }, /symbol 'Z'/],
    ['no entrance', { layout: ['####', '#.M#', '####'] }, /no '@' entrance/],
    ['an unknown guard', { preferredMonsters: ['nope_guard'] }, /unknown monster 'nope_guard'/],
    ['an unknown miniboss', { minibossId: 'nope_boss' }, /unknown monster 'nope_boss'/],
    ['floors the wrong way round', { minFloor: 6, maxFloor: 3 }, /maxFloor 3 is below minFloor 6/],
    ['an unknown legend tile', { legend: { Z: 'no_such_tile' } }, /unknown tile 'no_such_tile'/],
  ])('rejects %s, naming the vault', (_, fault, message) => {
    expect(() => validateManifest(manifestWith(fault))).toThrow(message);
    expect(() => validateManifest(manifestWith(fault))).toThrow(/vault 'test_vault'/);
  });

  it('accepts a symbol the legend defines', () => {
    expect(() => validateManifest(manifestWith({ layout: ['####', '@.Z#', '####'], legend: { Z: 'wall' } }))).not.toThrow();
  });

  it('passes every cotw and fixture vault', () => {
    expect(() => validateManifest(cotwManifest)).not.toThrow();
    expect(COTW_VAULTS.length).toBeGreaterThan(0);
    expect(() => validateManifest(fixtureManifest)).not.toThrow();
    expect(fixtureManifest.vaults).toBe(FIXTURE_VAULTS);
  });
});

describe('vault symbols: one list for the stamper and the validator', () => {
  it.each(Object.keys(BUILT_IN_VAULT_SYMBOLS))('built-in symbol %s passes validation and parses', (ch) => {
    const layout = ch === '@' ? ['@'] : ['@' + ch];
    expect(() => validateManifest(manifestWith({ layout, preferredMonsters: [] }))).not.toThrow();
    expect(VaultStamper.parseSymbol(ch)).toBe(BUILT_IN_VAULT_SYMBOLS[ch]);
  });

  it('a symbol outside the list is rejected by the validator and floor to the stamper', () => {
    expect(VaultStamper.parseSymbol('Z').tile).toBe(BUILT_IN_VAULT_SYMBOLS['.'].tile);
    expect(() => validateManifest(manifestWith({ layout: ['@Z'] }))).toThrow(/symbol 'Z'/);
  });

  it("does not take another pack's monster or tile from the active registries", () => {
    const other = { ...good, preferredMonsters: ['raider'] };
    expect(() => validateManifest({ id: 'a', name: 'A', vaults: [other] } as GameContentManifest)).toThrow(/unknown monster 'raider'/);
  });
});
