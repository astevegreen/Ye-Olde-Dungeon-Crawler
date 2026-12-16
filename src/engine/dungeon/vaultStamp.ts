import type { Position, GameDifficulty } from '../types';
import type { GameMap } from '../grid/map';
import { TILES, getTileDefinition, hasTileDefinition } from '../grid/tile';
import type { TileDefinition } from '../types';
import { getMonsterDefinition, type MonsterDefinition } from '../bestiary/monsterDefinitions';
import type { CoinageDefinition, ItemDefinition, LootRatesDefinition } from '../types/manifest';
import type { ItemFamilyConfig } from '../items/modifierRoller';
import type { MonsterScalingConfig } from '../types/monsterScaling';
import { createScaledMonster, dungeonSpawnWeight, isUnlockedOnFloor, selectDungeonMonsterDefinition } from './spawner';
import { createDungeonChest } from './lootSpawner';
import type { EngineRegistries } from '../registries';

/** Below this `dungeonSpawnWeight`, a vault's listed guard is too old for the floor. */
const VAULT_GUARD_MIN_WEIGHT = 0.1;

export interface VaultBlueprint {
  id: string;
  name: string;
  description: string;
  minFloor: number;
  maxFloor?: number;
  layout: string[];
  /**
   * The vault's own guards, one drawn per `M` spot and kept while it belongs to the floor:
   * its `minFloor` reached, and `dungeonSpawnWeight` at least VAULT_GUARD_MIN_WEIGHT (about
   * twelve floors past it). Otherwise, or when none is listed, the spot draws from the
   * floor's monsters. A vault content places by name keeps guards from deeper too.
   */
  preferredMonsters?: string[];
  minibossId?: string;
  /**
   * Extra layout symbols mapped to tile types (resolved through the tile registry, so
   * a pack's own `customTiles` work). Checked before the built-in symbols, letting a
   * pack stamp its own interactive tiles without the engine knowing their names.
   */
  legend?: Record<string, string>;
  /**
   * Excluded from the random vault pass: stamped only when a manifest names it, as a
   * floor's forced vault (`scriptedVaultPlacements`, `runeOfReturn.acquisition`) or as a
   * layout band's landmark (`landmarkVaultIds`).
   */
  scriptedOnly?: boolean;
}

export interface StampedVaultResult {
  vault: VaultBlueprint;
  x: number;
  y: number;
  width: number;
  height: number;
  connectors: Position[];
  chestSpawns: Position[];
  monsterSpawns: Position[];
  /** Ground positions of `N` markers, filled with the placement's declared NPCs. */
  npcSpawns: Position[];
}

interface ParsedVaultSymbol {
  tile: TileDefinition;
  isConnector?: boolean;
  isChest?: boolean;
  isMonster?: boolean;
  isMiniboss?: boolean;
  isNpcSpawn?: boolean;
}

/**
 * The monster for a vault's guard spot: the listed guard while it belongs to the floor, else a
 * draw from the floor's monsters. With none to draw the listed guard stays: the spot is never
 * emptied. `keepsDeeper` (a vault placed by name) lets a guard from below the floor stand.
 */
function guardForFloor(
  listed: MonsterDefinition | null | undefined,
  candidates: MonsterDefinition[],
  currentFloor: number,
  keepsDeeper: boolean,
  rng: () => number
): MonsterDefinition | null {
  const belongs =
    !!listed &&
    (keepsDeeper || isUnlockedOnFloor(listed, currentFloor)) &&
    dungeonSpawnWeight(listed, currentFloor) >= VAULT_GUARD_MIN_WEIGHT;
  if (belongs) return listed;
  return selectDungeonMonsterDefinition(candidates, currentFloor, rng) ?? listed ?? null;
}

/**
 * The layout symbols with a built-in meaning: the one list `parseSymbol` reads and
 * `validateVaultBlueprints` checks layouts against. Any other character stamps as plain floor.
 */
export const BUILT_IN_VAULT_SYMBOLS: Readonly<Record<string, ParsedVaultSymbol>> = {
  '.': { tile: TILES.FLOOR },
  '#': { tile: TILES.WALL },
  '~': { tile: TILES.SHALLOW_WATER },
  X: { tile: TILES.CHASM },
  '+': { tile: TILES.DOOR_CLOSED },
  B: { tile: TILES.IRON_BARS },
  P: { tile: TILES.PILLAR },
  // Connector doorway / passage into the corridor network
  '@': { tile: TILES.FLOOR, isConnector: true },
  C: { tile: TILES.FLOOR, isChest: true },
  M: { tile: TILES.FLOOR, isMonster: true },
  K: { tile: TILES.FLOOR, isMonster: true, isMiniboss: true },
  N: { tile: TILES.FLOOR, isNpcSpawn: true },
};

export class VaultStamper {
  /**
   * Translates an ASCII layout symbol into a TileDefinition, plus entity/item markers.
   * A blueprint `legend` entry wins over the built-in symbols below.
   */
  public static parseSymbol(char: string, legend?: Record<string, string>): ParsedVaultSymbol {
    const legendType = legend?.[char];
    if (legendType !== undefined && hasTileDefinition(legendType)) {
      // A legend may dress the `@` entrance (a cascade veil), but it stays the entrance.
      return { tile: getTileDefinition(legendType), isConnector: char === '@' };
    }
    return BUILT_IN_VAULT_SYMBOLS[char] ?? BUILT_IN_VAULT_SYMBOLS['.'];
  }

  /**
   * Stamps a vault blueprint onto the map at the designated (originX, originY).
   * `placedByName`: content chose this vault for this floor (forced or a landmark), so it keeps
   * the guards it lists even when they come from deeper (`guardForFloor`).
   */
  public static stamp(
    map: GameMap,
    blueprint: VaultBlueprint,
    originX: number,
    originY: number,
    currentFloor: number,
    monsterCandidates: MonsterDefinition[] = [],
    itemCandidates: ItemDefinition[] = [],
    rng: () => number,
    scalingConfig?: MonsterScalingConfig,
    difficulty?: GameDifficulty,
    registries?: EngineRegistries,
    coinage?: CoinageDefinition,
    families?: ItemFamilyConfig,
    lootRates?: LootRatesDefinition,
    placedByName = false
  ): StampedVaultResult {
    const layout = blueprint.layout;
    const height = layout.length;
    const width = layout[0]?.length ?? 0;
    // The floor joins a vault only through its `@` connectors, and reachability checks exempt a
    // vault's interior, so a blueprint with none would be stamped walled off.
    if (!layout.some((row) => row.includes('@'))) {
      throw new Error(`vault '${blueprint.id}' has no '@' connector: nothing would join it to the floor`);
    }

    const connectors: Position[] = [];
    const chestSpawns: Position[] = [];
    const monsterSpawns: Position[] = [];
    const npcSpawns: Position[] = [];

    for (let r = 0; r < height; r++) {
      const row = layout[r];
      for (let c = 0; c < width; c++) {
        const char = row[c] ?? '#';
        const worldX = originX + c;
        const worldY = originY + r;

        if (!map.inBounds(worldX, worldY)) continue;

        const parsed = this.parseSymbol(char, blueprint.legend);
        map.setTile(worldX, worldY, parsed.tile);

        if (parsed.isNpcSpawn) {
          npcSpawns.push({ x: worldX, y: worldY });
        }

        if (parsed.isConnector) {
          connectors.push({ x: worldX, y: worldY });
        }

        if (parsed.isChest) {
          chestSpawns.push({ x: worldX, y: worldY });
          const chestId = `vault-chest-${blueprint.id}-${worldX}-${worldY}-${Math.floor(rng() * 1000000)}`;
          const chest = createDungeonChest(chestId, currentFloor, itemCandidates, rng, coinage, families, lootRates);
          map.addItemAt(worldX, worldY, chest);
        }

        if (parsed.isMonster || parsed.isMiniboss) {
          monsterSpawns.push({ x: worldX, y: worldY });
          let def: MonsterDefinition | null | undefined;
          let listed: MonsterDefinition | null | undefined;
          if (parsed.isMiniboss && blueprint.minibossId) {
            def =
              monsterCandidates.find((m) => m.id === blueprint.minibossId) ??
              (registries ? registries.monsters.get(blueprint.minibossId) : getMonsterDefinition(blueprint.minibossId));
          } else if (blueprint.preferredMonsters && blueprint.preferredMonsters.length > 0) {
            const prefId = blueprint.preferredMonsters[Math.floor(rng() * blueprint.preferredMonsters.length)];
            listed =
              monsterCandidates.find((m) => m.id === prefId) ??
              (registries ? registries.monsters.get(prefId) : getMonsterDefinition(prefId));
          }
          // A shallow vault met deep keeps its shape, not its rats.
          def ??= guardForFloor(listed, monsterCandidates, currentFloor, placedByName, rng);
          if (def) {
            const mId = parsed.isMiniboss
              ? `vault-miniboss-${blueprint.id}-${worldX}-${worldY}`
              : `vault-mon-${blueprint.id}-${worldX}-${worldY}-${Math.floor(rng() * 1000)}`;
            const monster = createScaledMonster(
              def,
              mId,
              { x: worldX, y: worldY },
              currentFloor,
              undefined,
              undefined,
              scalingConfig,
              difficulty,
              registries
            );
            if (parsed.isMiniboss) {
              monster.aiState = 'hunting';
            }
            map.addEntity(monster);
          }
        }
      }
    }

    return {
      vault: blueprint,
      x: originX,
      y: originY,
      width,
      height,
      connectors,
      chestSpawns,
      monsterSpawns,
      npcSpawns,
    };
  }
}
