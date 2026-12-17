import { PRNG } from '../dungeon/prng';
import { GameMap } from '../grid/map';
import { TILES, getTileDefinition, hasTileDefinition } from '../grid/tile';
import type { Position, GameDifficulty, TileDefinition } from '../types';
import { DungeonGeneratorRegistry } from '../dungeon/generator';
import { Monster } from '../entities/monster';
import { NPC } from '../entities/npc';

import type { Player } from '../entities/player';
import { MAX_DUNGEON_FLOOR } from './types';
import { ItemFactory } from '../items/factory';
import { createScaledMonster, populateDungeonFloor, scaleMonsterStats } from '../dungeon/spawner';
import { createDungeonChest, createScaledItem, populateDungeonLoot, stockSecretCaches } from '../dungeon/lootSpawner';
import { dropTile } from '../dungeon/itemPlacement';
import { mintCoinPile } from '../economy/currency';
import type { GameContentManifest, QuestArcDefinition, ItemDefinition } from '../types/manifest';
import type { MonsterScalingConfig } from '../types/monsterScaling';
import { getMonsterDefinition, type MonsterDefinition } from '../bestiary/monsterDefinitions';
import { Container } from '../items/container';
import type { Item } from '../items/item';
import { RuneOfReturnItem, attunementNpcName } from '../magic/runeOfReturn';
import type { EngineRegistries } from '../registries';
import { SpawnSiteFilter, standsInTheWay } from '../dungeon/spawnSites';
import { placeFloorTraps } from '../dungeon/trapPlacement';
import type { LearningStoneConfig, LearningStoneDefinition } from '../magic/magicConfig';
export interface DungeonFloorResult {
  map: GameMap;
  playerSpawn: Position;
  stairsUp?: Position;
  stairsDown?: Position;
  boss?: Monster;
  /** The floor cells of each secret cache (`GeneratedFloorData.secretCaches`). */
  secretCaches?: Position[][];
}

/** Sets every tile of the rectangle (x1, y1)..(x2, y2), bounds inclusive, to `tile`. */
function fillRect(map: GameMap, x1: number, y1: number, x2: number, y2: number, tile: TileDefinition): void {
  for (let y = y1; y <= y2; y++) {
    for (let x = x1; x <= x2; x++) {
      map.setTile(x, y, tile);
    }
  }
}

export class DungeonArc {
  public static readonly MAX_FLOOR = MAX_DUNGEON_FLOOR;

  public static isBossFloor(floor: number, questArc?: QuestArcDefinition): boolean {
    const maxFloor = questArc?.maxFloor ?? this.MAX_FLOOR;
    return floor === maxFloor;
  }

  /**
   * Spawns a boss monster scaled for the climax floor.
   */
  public static createBoss(
    x: number,
    y: number,
    floorNumber: number = 5,
    bossDef?: MonsterDefinition,
    bossId: string = 'boss-monster',
    scalingConfig?: MonsterScalingConfig,
    difficulty?: GameDifficulty
  ): Monster {
    const def = bossDef ?? getMonsterDefinition(bossId) ?? {
      id: bossId,
      name: bossId === 'boss-monster' ? 'Dungeon Boss' : 'Boss',
      stats: { hp: 120, maxHp: 120, attack: 18, defense: 8 },
      speed: 80,
      aiType: 'brute',
      fleeHealthPercent: 0,
      xpValue: 500,
      lootTable: [
        {
          chance: 1.0,
          generate: (id) =>
            ItemFactory.createQuestRelic(
              id,
              bossId === 'boss-monster'
                ? 'Ancient Relic'
                : 'Quest Relic',
              'The ancient radiant relic, warm to the touch. Returning it to town will bring lasting peace.'
            ),
        },
      ],
      statusImmunities: ['paralysis', 'poison'],
      resistances: {},
    };
    let stats = { ...def.stats };
    let xpValue = def.xpValue;
    if (scalingConfig || floorNumber > 5) {
      const scaled = scaleMonsterStats(def, floorNumber, undefined, undefined, scalingConfig, difficulty);
      stats = { hp: scaled.hp, maxHp: scaled.maxHp, attack: scaled.attack, defense: scaled.defense };
      xpValue = scaled.xpValue;
    }

    const boss = new Monster({
      id: bossId,
      name: def.name,
      position: { x, y },
      stats,
      speed: def.speed,
      aiType: def.aiType,
      definitionId: def.id,
      resistances: def.resistances,
      statusImmunities: def.statusImmunities,
      spells: def.spells ? [...def.spells] : [],
      spellCooldown: def.spellCooldown ?? 3,
      onHitAffliction: def.onHitAffliction,
      fleeHealthPercent: def.fleeHealthPercent,
      xpValue,
      lootTable: def.lootTable ? [...def.lootTable] : [],
      hooks: def.hooks,
      tags: def.tags ? [...def.tags] : undefined,
      targetingMode: def.targetingMode,
    });
    return boss;
  }



  /**
   * Generates a floor for the multi-level quest descent.
   * Procedural dungeons for floors < maxFloor.
   * Handcrafted boss lair on floor >= maxFloor.
   */
  public static generateFloor(
    floorNumber: number,
    seed?: number,
    questArc?: QuestArcDefinition,
    manifest?: GameContentManifest,
    densityMultiplier = 1.0,
    difficulty?: GameDifficulty,
    registries?: EngineRegistries
  ): DungeonFloorResult {
    const maxFloor = questArc?.maxFloor ?? this.MAX_FLOOR;
    if (floorNumber >= maxFloor) {
      return this.generateBossLair(floorNumber, questArc, manifest, difficulty);
    }

    return this.generateProceduralFloor(
      floorNumber,
      seed,
      maxFloor,
      questArc,
      manifest,
      densityMultiplier,
      difficulty,
      registries
    );
  }

  /**
   * Generates procedural floors with progressive monster difficulty and depth scaling.
   */
  private static generateProceduralFloor(
    floorNumber: number,
    seed?: number,
    maxFloor: number = this.MAX_FLOOR,
    questArc?: QuestArcDefinition,
    manifest?: GameContentManifest,
    densityMultiplier = 1.0,
    difficulty?: GameDifficulty,
    registries?: EngineRegistries
  ): DungeonFloorResult {
    const layoutBand = manifest?.floorLayouts?.find(
      (b) => floorNumber >= b.minFloor && (b.maxFloor === undefined || floorNumber <= b.maxFloor)
    );
    const generatorStrategyId =
      questArc?.floorGenerators?.[floorNumber] ?? layoutBand?.strategy ?? questArc?.defaultGenerator ?? 'bsp';
    const strategy = DungeonGeneratorRegistry.get(generatorStrategyId);
    if (!strategy) {
      // Floor generation always runs inside a pipeline-isolated player action
      // (stairs) or a UI-confirmed floor change, so throwing here fails that one
      // action loudly instead of silently generating a floor with the wrong
      // (possibly much easier/harder) layout algorithm.
      throw new Error(
        `Unknown dungeon generator strategy: '${generatorStrategyId}' is not registered in DungeonGeneratorRegistry.`
      );
    }

    const monsterCatalog: MonsterDefinition[] = manifest?.monsters
      ? (Array.isArray(manifest.monsters) ? manifest.monsters : Object.values(manifest.monsters) as MonsterDefinition[])
      : registries
      ? registries.monsters.getAll()
      : [];
    const itemCatalog: ItemDefinition[] = manifest?.items
      ? (Array.isArray(manifest.items) ? manifest.items : Object.values(manifest.items) as ItemDefinition[])
      : [];

    // The Rune of Return acquisition vault takes precedence over a scripted placement
    // on the same floor (only one forced vault per floor).
    const scriptedPlacement =
      manifest?.runeOfReturn?.acquisition?.floor === floorNumber
        ? undefined
        : manifest?.scriptedVaultPlacements?.find((p) => p.floor === floorNumber);

    const width = manifest?.floorSize?.width ?? 50;
    const height = manifest?.floorSize?.height ?? 35;
    const dungeon = strategy.generate({
      width,
      height,
      // Room count scales with floor area (10 rooms at the default 50x35).
      maxRooms: Math.max(6, Math.round((10 * width * height) / (50 * 35))),
      minRoomSize: 5,
      maxRoomSize: 10,
      floorNumber,
      seed,
      spawnMonsters: false, // Scaled monsters spawned below
      vaults: manifest?.vaults ?? [],
      monsterCandidates: monsterCatalog,
      itemCandidates: itemCatalog,
      coinage: manifest?.coinage,
      itemFamilies: manifest?.itemFamilies,
      lootRates: manifest?.loot,
      scalingConfig: manifest?.monsterScaling,
      difficulty,
      registries,
      roomDecoration: manifest?.roomDecoration,
      layoutParams: layoutBand?.params,
      threshold: layoutBand && floorNumber === layoutBand.minFloor ? layoutBand.threshold : undefined,
      forcedVaultId:
        manifest?.runeOfReturn?.acquisition?.floor === floorNumber
          ? manifest.runeOfReturn.acquisition.vaultId
          : scriptedPlacement?.vaultId,
    });

    const map = dungeon.map;
    const playerSpawn = dungeon.playerSpawn;

    // 1. Place Stairs Up at player entry (returning to previous floor or town)
    map.setTile(playerSpawn.x, playerSpawn.y, TILES.STAIRS_UP);

    // 2. Place Stairs Down in the deepest room/exit ONLY if below maxFloor
    let stairsDown: Position | undefined;
    if (floorNumber < maxFloor) {
      const exitPos = dungeon.stairsDown;
      map.setTile(exitPos.x, exitPos.y, TILES.STAIRS_DOWN);
      stairsDown = { x: exitPos.x, y: exitPos.y };
    }

    // 3. Spawn Floor-scaled monsters via encounter spawner
    const populationPrng = new PRNG((seed ?? floorNumber) + floorNumber * 7919);
    const populationRng = () => populationPrng.next();
    // Not in a cache or a sealed cage, not on the stairs, not within a few steps of the arrival.
    const sites = new SpawnSiteFilter(map, { anchor: playerSpawn, minDistance: 4 });
    // Rooms and corridors, the layouts' fallback, report no vaults: there a packmate may stand in one.
    const keepOut = [...(dungeon.vaultRects ?? []), ...(dungeon.thresholdRect ? [dungeon.thresholdRect] : [])];
    populateDungeonFloor(
      map,
      dungeon.rooms,
      floorNumber,
      monsterCatalog,
      populationRng,
      densityMultiplier,
      manifest?.monsterScaling,
      difficulty,
      registries,
      (x, y) => sites.allows(x, y),
      keepOut
    );

    // 4. Spawn Floor-scaled loot and chests
    const cacheCells = new Set((dungeon.secretCaches ?? []).flat().map((c) => `${c.x},${c.y}`));
    populateDungeonLoot(map, dungeon.rooms, floorNumber, itemCatalog, populationRng, manifest?.coinage, manifest?.itemFamilies, manifest?.loot, cacheCells);

    // 4b. Stock the secret caches, from a stream of their own so the draws above are unchanged.
    const cachePrng = new PRNG((seed ?? floorNumber) + floorNumber * 104729);
    stockSecretCaches(map, dungeon.secretCaches ?? [], floorNumber, itemCatalog, () => cachePrng.next(), manifest?.coinage, manifest?.itemFamilies, manifest?.loot);

    // 5. Fixed tile placements declared in manifest (docs/architecture/content-extensibility.md)
    if (manifest?.fixedTilePlacements?.length) {
      for (const placement of manifest.fixedTilePlacements) {
        if (placement.floor !== floorNumber) continue;
        if (placement.requiresChoiceId && !manifest.choices?.[placement.requiresChoiceId]) continue;
        const tileDef =
          manifest.tiles?.find((t) => t.type === placement.tileId) ??
          (hasTileDefinition(placement.tileId) ? getTileDefinition(placement.tileId) : undefined);
        if (!tileDef) continue;

        if (placement.placement === 'middle_room_center') {
          const eligibleRooms = dungeon.rooms.filter(
            (r) =>
              (r.centerX !== playerSpawn.x || r.centerY !== playerSpawn.y) &&
              (!stairsDown || r.centerX !== stairsDown.x || r.centerY !== stairsDown.y)
          );
          const targetRoom =
            eligibleRooms.length > 2
              ? eligibleRooms[Math.floor(eligibleRooms.length / 2)]
              : eligibleRooms[0] ?? dungeon.rooms[0];
          if (targetRoom) {
            // The room's centre, or the nearest cell to it the hero can walk to without a
            // secret door: a room's bounding box can wrap a cache (R-ai-6).
            const arrivalRoom = dungeon.rooms.find((r) => within(r, playerSpawn.x, playerSpawn.y));
            const site = nearestFixtureSite(arrivalRoom, map, { x: targetRoom.centerX, y: targetRoom.centerY }, sites, dungeon.vaultRects ?? []);
            if (site) map.setTile(site.x, site.y, tileDef);
          }
        }
      }
    }

    // 5b. A learning stone, and the shard's carrier among the floor's monsters, on a stream of their own.
    const stoneConfig = manifest?.magic?.learningStones;
    const stoneDef = stoneConfig?.stones.find((s) => s.floor === floorNumber);
    if (manifest && stoneConfig && stoneDef) {
      const stonePrng = new PRNG((seed ?? floorNumber) + floorNumber * 15485863);
      placeLearningStone(map, dungeon.rooms, floorNumber, manifest, stoneConfig, stoneDef, {
        arrival: playerSpawn,
        stairsDown,
        sites,
        vaults: dungeon.vaultRects ?? [],
        rng: () => stonePrng.next(),
        catalog: monsterCatalog,
        difficulty,
        registries,
      });
    }

    // 6. Guaranteed Reward: Rune of Return, guarded by monsters in a hand-placed vault room
    const runeAcquisition = manifest?.runeOfReturn?.acquisition;
    if (runeAcquisition && floorNumber === runeAcquisition.floor && dungeon.forcedVaultChestSpawns?.length) {
      const chestPos = dungeon.forcedVaultChestSpawns[0];
      const rune = new RuneOfReturnItem({
        id: `rune-of-return-f${floorNumber}-${seed ?? floorNumber}`,
        name: 'Rune of Return',
        unidentifiedName: 'Carved Rune Stone',
        identified: true,
        charges: 0,
        description:
          `A palm-sized stone etched with a dormant rune. Bring it to ${attunementNpcName(manifest)} in town, who can awaken its power.`,
      });
      const chest = map.getItemsAt(chestPos.x, chestPos.y).find((it) => it instanceof Container) as
        | Container
        | undefined;
      // Preferred: inside the chest, alongside its randomly-rolled filler loot.
      // Fallback: dropped loose at the same tile — the general chest-fill logic
      // (lootSpawner.ts's createDungeonChest) can occasionally roll another
      // container as filler and exceed capacity for anything more, and the
      // reward must never silently vanish because of that unrelated quirk.
      if (!chest || !chest.addItem(rune)) {
        map.addItemAt(chestPos.x, chestPos.y, rune);
      }
    }

    // 7. Scripted vault NPCs: the placement's declared NPCs fill the vault's `N`
    // markers in layout order. Extra markers stay empty; extra NPCs are not spawned.
    const npcSpawns = dungeon.forcedVaultNpcSpawns ?? [];
    const placementNpcs = scriptedPlacement?.npcs ?? [];
    for (let i = 0; i < Math.min(npcSpawns.length, placementNpcs.length); i++) {
      const npcDef = placementNpcs[i];
      map.addEntity(
        new NPC({
          id: npcDef.id,
          name: npcDef.name,
          role: npcDef.role ?? 'villager',
          position: { x: npcSpawns[i].x, y: npcSpawns[i].y },
          greeting: npcDef.greeting,
          dialogText: npcDef.dialogText,
          isStationary: true,
          choiceId: npcDef.choiceId,
        })
      );
    }

    // Fixtures (altars, runestones, barrows) stamp after the loot: room loot under one moves aside.
    for (const { x, y, items } of map.getAllGroundItems()) {
      if (!map.getTile(x, y)?.interactionHandlerId) continue;
      const at = dropTile(map, x, y);
      if (at.x === x && at.y === y) continue;
      for (const item of [...items]) {
        if (!item.id.startsWith('loot-')) continue;
        map.removeItemAt(x, y, item.id);
        map.addItemAt(at.x, at.y, item);
      }
    }

    // 8. Hidden traps (`manifest.trapPlacement`), last so they keep off everything placed
    // above, and on a stream of their own so the monster, item and cache draws are unchanged.
    if (manifest?.trapPlacement && floorNumber >= 1) {
      const trapPrng = new PRNG((seed ?? floorNumber) + floorNumber * 1299709);
      placeFloorTraps(
        map,
        floorNumber,
        manifest.traps ?? [],
        manifest.trapPlacement,
        {
          arrival: playerSpawn,
          stairsDown,
          rooms: dungeon.rooms,
          keepOut,
        },
        () => trapPrng.next()
      );
    }

    return {
      map,
      playerSpawn,
      stairsUp: playerSpawn,
      stairsDown,
      secretCaches: dungeon.secretCaches,
    };
  }

  /**
   * Handcrafted climax floor: the boss lair.
   * Grand Hall with decorative stone pillars, throne dais, bodyguards, and boss.
   */
  public static generateBossLair(
    floorNumber: number = 5,
    questArc?: QuestArcDefinition,
    manifest?: GameContentManifest,
    difficulty?: GameDifficulty
  ): DungeonFloorResult {

    const authored = questArc?.bossFloorLayout;
    if (authored?.layout && authored.layout.length > 0) {
      return this.generateAuthoredLair(floorNumber, authored, questArc, manifest, difficulty);
    }

    const width = 44;
    const height = 34;
    const map = new GameMap(width, height);

    // Fill entirely with solid wall
    fillRect(map, 0, 0, width - 1, height - 1, TILES.WALL);

    // Carve South Entrance Antechamber (x: 18..26, y: 24..30)
    fillRect(map, 18, 24, 26, 30, TILES.FLOOR);

    // Carve Central Grand Hallway (x: 10..34, y: 12..23)
    fillRect(map, 10, 12, 34, 23, TILES.FLOOR);

    // Carve North Throne Dais Room (x: 12..32, y: 4..11)
    fillRect(map, 12, 4, 32, 11, TILES.FLOOR);

    // Decorative Pillars in the Grand Hall
    const pillarPositions = [
      { x: 15, y: 14 }, { x: 29, y: 14 },
      { x: 15, y: 18 }, { x: 29, y: 18 },
      { x: 15, y: 22 }, { x: 29, y: 22 },
    ];
    for (const p of pillarPositions) {
      map.setTile(p.x, p.y, TILES.WALL);
    }

    // Open Door between Entrance Antechamber and Grand Hall
    map.setTile(22, 24, TILES.DOOR_OPEN);

    // Stairs Up at South entrance
    const stairsUp: Position = { x: 22, y: 29 };
    map.setTile(stairsUp.x, stairsUp.y, TILES.STAIRS_UP);

    // Player Spawns just north of stairs up
    const playerSpawn: Position = { x: 22, y: 28 };

    // Spawn Boss: on the Throne Dais
    const bossId = questArc?.bossMonsterId ?? 'boss-monster';
    const bossDef = (Array.isArray(manifest?.monsters) ? manifest?.monsters.find((m) => m.id === bossId) : undefined) ??
      getMonsterDefinition(bossId);
    const boss = this.createBoss(22, 7, floorNumber, bossDef, bossId, manifest?.monsterScaling, difficulty);
    map.addEntity(boss);

    if (this.placeDeclaredGuards(map, floorNumber, questArc, manifest, difficulty)) {
      this.placeHoard(map, 22, 7, floorNumber, manifest);
      return { map, playerSpawn, stairsUp, boss };
    }

    // No guards declared: the built-in bodyguards flank the throne
    const ogreLeft = new Monster({
      id: 'guard-ogre-1',
      name: 'Boss Guard',
      position: { x: 17, y: 7 },
      stats: { hp: 45, maxHp: 45, attack: 11, defense: 4 },
      speed: 80,
      aiType: 'brute',
      definitionId: 'boss-guard',
      xpValue: 100,
      lootTable: [
        { chance: 1.0, generate: (id) => ItemFactory.createGoldCoins(id, 40) },
      ],
    });
    map.addEntity(ogreLeft);

    const ogreRight = new Monster({
      id: 'guard-ogre-2',
      name: 'Boss Guard',
      position: { x: 27, y: 7 },
      stats: { hp: 45, maxHp: 45, attack: 11, defense: 4 },
      speed: 80,
      aiType: 'brute',
      definitionId: 'boss-guard',
      xpValue: 100,
      lootTable: [
        { chance: 1.0, generate: (id) => ItemFactory.createGoldCoins(id, 40) },
      ],
    });
    map.addEntity(ogreRight);

    // Two Shamans guarding the hall threshold
    const shamanLeft = new Monster({
      id: 'guard-shaman-1',
      name: 'Boss Caster',
      position: { x: 18, y: 12 },
      stats: { hp: 20, maxHp: 20, attack: 6, defense: 3 },
      speed: 100,
      aiType: 'caster',
      spells: ['firebolt', 'slow'],
      spellCooldown: 3,
      definitionId: 'boss-caster',
      xpValue: 60,
      lootTable: [
        { chance: 0.5, generate: (id) => ItemFactory.createManaPotion(id) },
      ],
    });
    map.addEntity(shamanLeft);

    const shamanRight = new Monster({
      id: 'guard-shaman-2',
      name: 'Boss Caster',
      position: { x: 26, y: 12 },
      stats: { hp: 20, maxHp: 20, attack: 6, defense: 3 },
      speed: 100,
      aiType: 'caster',
      spells: ['firebolt', 'slow'],
      spellCooldown: 3,
      definitionId: 'boss-caster',
      xpValue: 60,
      lootTable: [
        { chance: 0.5, generate: (id) => ItemFactory.createHealthPotion(id) },
      ],
    });
    map.addEntity(shamanRight);

    this.placeHoard(map, 22, 7, floorNumber, manifest);

    return {
      map,
      playerSpawn,
      stairsUp,
      boss,
    };
  }

  /**
   * A lair drawn from the quest's `bossFloorLayout.layout`. The boss stands at `bossSpawn`
   * with its hoard two rows above. Its guards are `bossFloorLayout.guards`; with none
   * declared, the built-in hall's four keep their arrangement around `bossSpawn`: brutes
   * five tiles to either side, casters four across and five below.
   */
  private static generateAuthoredLair(
    floorNumber: number,
    layout: NonNullable<QuestArcDefinition['bossFloorLayout']>,
    questArc?: QuestArcDefinition,
    manifest?: GameContentManifest,
    difficulty?: GameDifficulty
  ): DungeonFloorResult {
    const rows = layout.layout!;
    const height = rows.length;
    const width = Math.max(...rows.map((r) => r.length));
    const map = new GameMap(width, height, TILES.WALL);
    const symbols: Record<string, TileDefinition> = {
      '#': TILES.WALL,
      '.': TILES.FLOOR,
      '~': TILES.SHALLOW_WATER,
      X: TILES.CHASM,
      P: TILES.PILLAR,
      B: TILES.IRON_BARS,
      '+': TILES.DOOR_CLOSED,
      "'": TILES.DOOR_OPEN,
    };
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const ch = rows[y][x] ?? '#';
        const legendType = layout.legend?.[ch];
        const tile =
          legendType !== undefined && hasTileDefinition(legendType)
            ? getTileDefinition(legendType)
            : symbols[ch] ?? TILES.FLOOR;
        map.setTile(x, y, tile);
      }
    }

    const stairsUp = { ...layout.stairsUp };
    map.setTile(stairsUp.x, stairsUp.y, TILES.STAIRS_UP);
    const playerSpawn = { ...layout.playerSpawn };
    const { x: bx, y: by } = layout.bossSpawn;

    const bossId = questArc?.bossMonsterId ?? 'boss-monster';
    const bossDef = (Array.isArray(manifest?.monsters) ? manifest?.monsters.find((m) => m.id === bossId) : undefined) ??
      getMonsterDefinition(bossId);
    const boss = this.createBoss(bx, by, floorNumber, bossDef, bossId, manifest?.monsterScaling, difficulty);
    map.addEntity(boss);

    if (this.placeDeclaredGuards(map, floorNumber, questArc, manifest, difficulty)) {
      this.placeHoard(map, bx, by, floorNumber, manifest);
      return { map, playerSpawn, stairsUp, boss };
    }

    const place = (x: number, y: number) => map.inBounds(x, y) && map.isPassable(x, y) && !map.getEntityAt(x, y);
    const guard = (id: string, x: number, y: number, caster: boolean, drop: (itemId: string) => Item) => {
      if (!place(x, y)) return;
      map.addEntity(
        new Monster({
          id,
          name: caster ? 'Boss Caster' : 'Boss Guard',
          position: { x, y },
          stats: caster ? { hp: 20, maxHp: 20, attack: 6, defense: 3 } : { hp: 45, maxHp: 45, attack: 11, defense: 4 },
          speed: caster ? 100 : 80,
          aiType: caster ? 'caster' : 'brute',
          spells: caster ? ['firebolt', 'slow'] : undefined,
          spellCooldown: caster ? 3 : undefined,
          definitionId: caster ? 'boss-caster' : 'boss-guard',
          xpValue: caster ? 60 : 100,
          lootTable: [{ chance: caster ? 0.5 : 1.0, generate: drop }],
        })
      );
    };
    guard('guard-ogre-1', bx - 5, by, false, (id) => ItemFactory.createGoldCoins(id, 40));
    guard('guard-ogre-2', bx + 5, by, false, (id) => ItemFactory.createGoldCoins(id, 40));
    guard('guard-shaman-1', bx - 4, by + 5, true, (id) => ItemFactory.createManaPotion(id));
    guard('guard-shaman-2', bx + 4, by + 5, true, (id) => ItemFactory.createHealthPotion(id));

    this.placeHoard(map, bx, by, floorNumber, manifest);

    return { map, playerSpawn, stairsUp, boss };
  }

  /**
   * The quest's own lair guards (`bossFloorLayout.guards`), each the pack's monster scaled
   * for the floor like any other, on a free walkable tile (a guard whose spot is rock,
   * chasm or taken is left out). False when the quest declares none, so the caller places
   * the built-in bodyguards instead.
   */
  private static placeDeclaredGuards(
    map: GameMap,
    floorNumber: number,
    questArc?: QuestArcDefinition,
    manifest?: GameContentManifest,
    difficulty?: GameDifficulty
  ): boolean {
    const guards = questArc?.bossFloorLayout?.guards;
    if (!guards || guards.length === 0) return false;
    const catalog = Array.isArray(manifest?.monsters) ? manifest.monsters : [];
    guards.forEach((g, i) => {
      const def = catalog.find((m) => m.id === g.definitionId) ?? getMonsterDefinition(g.definitionId);
      const { x, y } = g.position;
      if (!def || !map.inBounds(x, y) || !map.isPassable(x, y) || map.getEntityAt(x, y)) return;
      map.addEntity(
        createScaledMonster(def, `lair-guard-${i + 1}`, { x, y }, floorNumber, undefined, undefined, manifest?.monsterScaling, difficulty)
      );
    });
    return true;
  }

  /** The boss's hoard, two rows above it: a chest of floor-level loot between gold and a potion. */
  private static placeHoard(map: GameMap, bx: number, by: number, floorNumber: number, manifest?: GameContentManifest): void {
    const free = (x: number, y: number) => map.inBounds(x, y) && map.isPassable(x, y);
    const prng = new PRNG(floorNumber * 7919 + 17);
    const candidates = Array.isArray(manifest?.items) ? manifest.items : [];
    const coinage = manifest?.coinage;
    if (free(bx, by - 2)) {
      map.addItemAt(bx, by - 2, createDungeonChest('boss-chest-1', floorNumber, candidates, () => prng.next(), coinage, manifest?.itemFamilies, manifest?.loot));
    }
    // The hoard's gold: ten of the floor's piles on the pack's coin scale, or 10,000 CP.
    const gold = coinage
      ? mintCoinPile('boss-gold-1', floorNumber, () => prng.next(), coinage, 10)
      : ItemFactory.createGoldCoins('boss-gold-1', 100);
    if (free(bx - 1, by - 2)) map.addItemAt(bx - 1, by - 2, gold);
    if (free(bx + 1, by - 2)) map.addItemAt(bx + 1, by - 2, ItemFactory.createHealthPotion('boss-pot-1'));
  }

  /**
   * Checks if the player is currently carrying the quest relic `relicId` (the quest's
   * `relicItemId`, or an ending's).
   */
  public static isRelicInPlayerPossession(player: Player, relicId: string): boolean {
    // That item (by id, or a copy of its definition) anywhere on the hero, bags and belt
    // included; another quest item is not the relic (R-econ-17).
    return player.inventory.getAllCarriedItems().some((i) => i.id === relicId || i.definitionId === relicId);
  }
}

type Area = { x1: number; y1: number; x2: number; y2: number };
const within = (r: Area, x: number, y: number): boolean => x >= r.x1 && x <= r.x2 && y >= r.y1 && y <= r.y2;

/**
 * Where a fixed tile (a story altar, a runestone) goes near `centre`: plain walkable floor
 * the hero reaches without a secret door, outside every vault, bare of items, never a door,
 * staircase, water or another fixture. The nearest such cell by rings around the centre that
 * leaves the way past it clear (`standsInTheWay`) and the arrival room as it was drawn, else the
 * nearest of any; null if none.
 */
function nearestFixtureSite(arrival: Area | undefined, ...near: Parameters<typeof nearestPlacementSite>): Position | null {
  const [map, centre, sites, vaults, alsoEmptyOfCreatures] = near;
  const clear = (x: number, y: number) => !(arrival && within(arrival, x, y)) && !standsInTheWay(map, x, y);
  return nearestPlacementSite(map, centre, sites, vaults, alsoEmptyOfCreatures, clear) ?? nearestPlacementSite(...near);
}

/** The nearest cell to `centre` a fixture could stand on, or a monster be put on, that `allows` accepts. */
function nearestPlacementSite(
  map: GameMap,
  centre: Position,
  sites: SpawnSiteFilter,
  vaults: readonly Area[],
  alsoEmptyOfCreatures = false,
  allows: (x: number, y: number) => boolean = () => true
): Position | null {
  const fits = (x: number, y: number): boolean => {
    if (!sites.reaches(x, y) || !map.isPassable(x, y)) return false;
    if (alsoEmptyOfCreatures && map.getEntityAt(x, y)) return false;
    const tile = map.getTile(x, y);
    // Another fixture (an altar) keeps its cell.
    if (tile?.interactionHandlerId || /door|stairs|water/.test(tile?.type ?? '')) return false;
    if (vaults.some((r) => within(r, x, y))) return false;
    return map.getItemsAt(x, y).length === 0 && allows(x, y);
  };
  const reach = Math.max(map.width, map.height);
  for (let r = 0; r < reach; r++) {
    for (let dy = -r; dy <= r; dy++) {
      for (let dx = -r; dx <= r; dx++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        if (fits(centre.x + dx, centre.y + dy)) return { x: centre.x + dx, y: centre.y + dy };
      }
    }
  }
  return null;
}

interface StonePlacementContext {
  arrival: Position;
  stairsDown?: Position;
  sites: SpawnSiteFilter;
  vaults: ReadonlyArray<{ x1: number; y1: number; x2: number; y2: number }>;
  rng: () => number;
  catalog: MonsterDefinition[];
  difficulty?: GameDifficulty;
  registries?: EngineRegistries;
}

/**
 * P-34: the floor's learning stone, in a room away from the arrival room and the floor's
 * other fixture, and its shard in the pack of one of the floor's own monsters, deep asleep:
 * the stone's own kind first, else one of its zone's kinds, else one of those spawned in a
 * room of its own, else any hostile (never a neutral, such as a captive). Monsters in the arrival room or the stone's are passed over.
 */
function placeLearningStone(
  map: GameMap,
  rooms: ReadonlyArray<{ x1: number; y1: number; x2: number; y2: number; centerX: number; centerY: number }>,
  floorNumber: number,
  manifest: GameContentManifest,
  config: LearningStoneConfig,
  def: LearningStoneDefinition,
  ctx: StonePlacementContext
): void {
  const tileId = def.tileId ?? config.tileId;
  const tileDef = manifest.tiles?.find((t) => t.type === tileId) ?? (hasTileDefinition(tileId) ? getTileDefinition(tileId) : undefined);
  const shardDef = manifest.items?.find((i) => i.id === config.shardItemId);
  if (!tileDef || !shardDef) return;

  type Room = (typeof rooms)[number];
  const inRoom = (r: Room, p: Position) => p.x >= r.x1 && p.x <= r.x2 && p.y >= r.y1 && p.y <= r.y2;
  const hasFixture = (r: Room) => {
    for (let y = r.y1; y <= r.y2; y++) for (let x = r.x1; x <= r.x2; x++) if (map.getTile(x, y)?.interactionHandlerId) return true;
    return false;
  };
  const pick = <T>(list: readonly T[]): T | undefined => (list.length > 0 ? list[Math.floor(ctx.rng() * list.length)] : undefined);
  const arrivalRoom = rooms.find((r) => inRoom(r, ctx.arrival));
  const awayRooms = rooms.filter((r) => r !== arrivalRoom && !(ctx.stairsDown && inRoom(r, ctx.stairsDown)));
  const room = pick(awayRooms.filter((r) => !hasFixture(r))) ?? pick(awayRooms);
  if (!room) return;
  const site = nearestFixtureSite(arrivalRoom, map, { x: room.centerX, y: room.centerY }, ctx.sites, ctx.vaults, true);
  if (!site) return;
  map.setTile(site.x, site.y, tileDef);

  const zone = config.zones.find((z) => floorNumber >= z.minFloor && floorNumber <= z.maxFloor);
  const kinds = def.carrierId ? [def.carrierId, ...(zone?.carrierIds ?? [])] : (zone?.carrierIds ?? []);
  const hostiles = map
    .getAllEntities()
    .filter((e): e is Monster => e instanceof Monster && e.isAlive() && e.faction === 'hostile');
  const away = (m: Monster) => !(arrivalRoom && inRoom(arrivalRoom, m)) && !inRoom(room, m);
  const ofKind = (kind: string) => hostiles.filter((m) => m.definitionId === kind && away(m));
  let carrier = def.carrierId ? pick(ofKind(def.carrierId)) : undefined;
  carrier ??= pick(hostiles.filter((m) => kinds.includes(m.definitionId) && away(m)));
  if (!carrier) {
    const kindDef = ctx.catalog.find((m) => m.id === (def.carrierId ?? pick(kinds)));
    const lair = pick(awayRooms.filter((r) => r !== room)) ?? room;
    const at = kindDef && nearestPlacementSite(map, { x: lair.centerX, y: lair.centerY }, ctx.sites, ctx.vaults, true);
    if (kindDef && at) {
      carrier = createScaledMonster(kindDef, `mon-${floorNumber}-carrier`, at, floorNumber, undefined, undefined, manifest.monsterScaling, ctx.difficulty, ctx.registries);
      map.addEntity(carrier);
    }
  }
  carrier ??= pick(hostiles.filter(away)) ?? pick(hostiles);
  if (!carrier) return;
  carrier.deepSleep = true;
  carrier.aiState = 'sleeping';
  carrier.addItem(createScaledItem(shardDef, `shard-f${floorNumber}`, floorNumber, ctx.rng));
}
