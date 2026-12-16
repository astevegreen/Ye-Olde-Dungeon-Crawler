import { TILES } from '../grid/tile';
import { BUILT_IN_VAULT_SYMBOLS, type VaultBlueprint } from './vaultStamp';

/** Tile types a legend may name without the pack declaring them. */
const BUILT_IN_TILE_TYPES = new Set(Object.values(TILES).map((t) => t.type));

/** What the manifest registers, so a check at registration sees the pack's own content. */
export interface VaultValidationContext {
  monsterIds: ReadonlySet<string>;
  tileIds: ReadonlySet<string>;
}

type Fail = (fault: string) => never;

function checkLayout(vault: VaultBlueprint, fail: Fail): void {
  const layout = vault.layout;
  if (!Array.isArray(layout) || layout.length === 0 || !layout[0]) fail('layout has no rows');

  // The stamper sizes the vault by row 0: a longer row is cut off, a shorter one padded with wall.
  const width = layout[0].length;
  layout.forEach((row, r) => {
    if (row.length !== width) fail(`layout row ${r} is ${row.length} wide, row 0 is ${width}`);
  });

  const legend = vault.legend ?? {};
  layout.forEach((row, r) => {
    for (let c = 0; c < row.length; c++) {
      const ch = row[c];
      if (!(ch in BUILT_IN_VAULT_SYMBOLS) && !(ch in legend)) {
        fail(`layout row ${r} column ${c} has symbol '${ch}', which is not built in or in its legend`);
      }
    }
  });

  // The floor joins a vault only through its `@` connectors (VaultStamper.stamp throws on none).
  if (!layout.some((row) => row.includes('@'))) fail(`layout has no '@' entrance`);
}

function checkReferences(vault: VaultBlueprint, ctx: VaultValidationContext, fail: Fail): void {
  const knownMonster = (id: string): boolean => ctx.monsterIds.has(id);
  const knownTile = (id: string): boolean => ctx.tileIds.has(id) || BUILT_IN_TILE_TYPES.has(id);

  for (const [glyph, tileId] of Object.entries(vault.legend ?? {})) {
    if (!knownTile(tileId)) fail(`legend '${glyph}' names unknown tile '${tileId}'`);
  }
  for (const id of vault.preferredMonsters ?? []) {
    if (!knownMonster(id)) fail(`preferredMonsters names unknown monster '${id}'`);
  }
  if (vault.minibossId !== undefined && !knownMonster(vault.minibossId)) {
    fail(`minibossId names unknown monster '${vault.minibossId}'`);
  }
}

/**
 * Checks every vault blueprint for what `VaultStamper.stamp` relies on, so a bad one fails when
 * the pack registers, not when its floor is generated. Throws naming the vault and the fault.
 */
export function validateVaultBlueprints(
  packId: string,
  vaults: readonly VaultBlueprint[],
  ctx: VaultValidationContext
): void {
  for (const vault of vaults) {
    const fail: Fail = (fault) => {
      throw new Error(`[GameContentManifest] Manifest '${packId}' vault '${vault.id}': ${fault}`);
    };
    checkLayout(vault, fail);
    checkReferences(vault, ctx, fail);
    if (vault.maxFloor !== undefined && vault.maxFloor < vault.minFloor) {
      fail(`maxFloor ${vault.maxFloor} is below minFloor ${vault.minFloor}`);
    }
  }
}
