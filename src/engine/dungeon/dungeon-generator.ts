import type { Position } from '../types';
import { GameMap } from '../grid/map';
import { TILES } from '../grid/tile';
import { Monster } from '../entities/monster';
import { flightRecorder } from '../debug/flightRecorder';
import { PRNG } from './prng';
import { CorridorGraph, BraidWeaver } from './corridors';
import { RoomDecorator } from './roomDecorator';
import { VaultStamper, type VaultBlueprint } from './vaultStamp';
import { MonsterRegistry, type MonsterDefinition } from '../bestiary/monsterDefinitions';
import { selectDungeonMonsterDefinition } from './spawner';
import type { CoinageDefinition, ItemDefinition, LootRatesDefinition, RoomDecorationBand } from '../types/manifest';
import type { ItemFamilyConfig } from '../items/modifierRoller';
import type { MonsterScalingConfig } from '../types/monsterScaling';
import type { GameDifficulty } from '../types';
import type { EngineRegistries } from '../registries';

export interface RectRoom {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  centerX: number;
  centerY: number;
}

export interface DungeonConfig {
  width: number;
  height: number;
  maxRooms?: number;
  minRoomSize?: number;
  maxRoomSize?: number;
  seed?: number;
  spawnMonsters?: boolean;
  floorNumber?: number;
  vaults?: VaultBlueprint[];
  monsterCandidates?: MonsterDefinition[];
  itemCandidates?: ItemDefinition[];
  /** The pack's coin scale, for vault chests' coins. */
  coinage?: CoinageDefinition;
  /** The pack's item families, for vault chests' items. */
  itemFamilies?: ItemFamilyConfig;
  /** The pack's loot rates, for vault chests' size and items. */
  lootRates?: LootRatesDefinition;
  enableBraiding?: boolean;
  enableDecoration?: boolean;
  scalingConfig?: MonsterScalingConfig;
  difficulty?: GameDifficulty;
  /** Guarantees this vault (by id) is placed, on top of the normal 1-2
   * randomly-chosen eligible vaults (excluded from that random pool so it's
   * never double-picked). Used for hand-placed floor rewards. */
  forcedVaultId?: string;
  /** Per-floor-band room decoration (manifest `roomDecoration`). */
  roomDecoration?: RoomDecorationBand[];
  registries?: EngineRegistries;
}

export interface DungeonResult {
  map: GameMap;
  playerSpawn: Position;
  stairsDown: Position;
  rooms: RectRoom[];
  monsters: Monster[];
  graph?: CorridorGraph;
  /** Ground positions of any chest(s) stamped by `forcedVaultId`, if it was
   * placed successfully this attempt. */
  forcedVaultChestSpawns?: Position[];
  /** Ground positions of the `N` (NPC) markers stamped by `forcedVaultId`. */
  forcedVaultNpcSpawns?: Position[];
  /** True when `forcedVaultId` was stamped this attempt. */
  forcedVaultPlaced?: boolean;
  /** The vaults stamped this attempt, so the floor's later passes keep packmates and fixtures out. */
  vaultRects?: RectRoom[];
}

const FOUR_WAYS = [[0, -1], [0, 1], [-1, 0], [1, 0]] as const;

export class DungeonGenerator {
  private prng: PRNG;
  private width: number;
  private height: number;
  private maxRooms: number;
  private minRoomSize: number;
  private maxRoomSize: number;
  private spawnMonsters: boolean;
  // The vaults the last tryGenerate stamped, for isReachable: their rects and entrance connectors.
  private stampedVaults: { rects: RectRoom[]; connectors: Position[] } = { rects: [], connectors: [] };
  public floorNumber?: number;
  public vaults: VaultBlueprint[];
  public monsterCandidates: MonsterDefinition[];
  public itemCandidates: ItemDefinition[];
  public coinage?: CoinageDefinition;
  public itemFamilies?: ItemFamilyConfig;
  public lootRates?: LootRatesDefinition;
  public enableBraiding: boolean;
  public enableDecoration: boolean;
  public scalingConfig?: MonsterScalingConfig;
  public difficulty?: GameDifficulty;
  public forcedVaultId?: string;
  public roomDecoration: RoomDecorationBand[];
  public registries?: EngineRegistries;

  constructor(config: DungeonConfig) {
    this.width = config.width;
    this.height = config.height;
    this.maxRooms = config.maxRooms ?? 10;
    this.minRoomSize = config.minRoomSize ?? 5;
    this.maxRoomSize = config.maxRoomSize ?? 10;
    this.spawnMonsters = config.spawnMonsters ?? true;
    this.prng = new PRNG(config.seed);
    this.floorNumber = config.floorNumber;
    this.vaults = config.vaults ?? [];
    this.monsterCandidates = config.monsterCandidates ?? [];
    this.itemCandidates = config.itemCandidates ?? [];
    this.coinage = config.coinage;
    this.itemFamilies = config.itemFamilies;
    this.lootRates = config.lootRates;
    this.enableBraiding = config.enableBraiding ?? true;
    this.enableDecoration = config.enableDecoration ?? true;
    this.scalingConfig = config.scalingConfig;
    this.difficulty = config.difficulty;
    this.forcedVaultId = config.forcedVaultId;
    this.roomDecoration = config.roomDecoration ?? [];
    this.registries = config.registries;
  }

  public generate(): DungeonResult {
    // Attempt generation with reachability guarantee. When a vault is
    // forced (e.g. a hand-placed floor reward), prefer a reachable attempt
    // that also placed it — the per-attempt vault placement loop already
    // retries internally (see tryGenerate's vault-stamping pass), but a
    // reachable layout that happened to miss the vault would otherwise be
    // returned immediately by the loop below, silently dropping the reward.
    let firstReachable: DungeonResult | undefined;
    for (let attempt = 0; attempt < 10; attempt++) {
      const result = this.tryGenerate();
      if (!this.isReachable(result.map, result.playerSpawn, result.stairsDown)) {
        continue;
      }
      if (!firstReachable) {
        firstReachable = result;
      }
      if (!this.forcedVaultId || result.forcedVaultPlaced) {
        return result;
      }
    }

    if (firstReachable) {
      if (this.forcedVaultId) {
        flightRecorder.recordError(
          new Error(`forcedVaultId '${this.forcedVaultId}' could not be placed after 10 reachable attempts`),
          { phase: 'dungeon-generation', floorNumber: this.floorNumber }
        );
      }
      return firstReachable;
    }

    // Fallback: guaranteed simple connected 2-room layout if 10 attempts failed
    return this.createFallbackDungeon();
  }

  private tryGenerate(): DungeonResult {
    const map = new GameMap(this.width, this.height, TILES.WALL);
    const rooms: RectRoom[] = [];
    const monsters: Monster[] = [];
    const vaultRoomIndices = new Set<number>();
    const allConnectors: Position[] = [];
    const vaultRects: RectRoom[] = [];
    const entrances: { at: Position; vault: RectRoom }[] = [];
    this.stampedVaults = { rects: vaultRects, connectors: allConnectors };

    // Attempts to fit `blueprint` into an unoccupied spot (25 tries), stamp it, and
    // register its room/connectors. Shared by the random vault pass and the forced-
    // vault pass below so both place vaults identically.
    let forcedVaultChestSpawns: Position[] | undefined;
    let forcedVaultNpcSpawns: Position[] | undefined;
    let forcedVaultPlaced = false;
    const tryPlaceVault = (blueprint: VaultBlueprint): boolean => {
      const vH = blueprint.layout.length;
      const vW = blueprint.layout[0]?.length ?? 0;
      if (vW + 4 >= this.width || vH + 4 >= this.height) return false;

      for (let attempt = 0; attempt < 25; attempt++) {
        const vx = this.prng.nextInt(2, this.width - vW - 2);
        const vy = this.prng.nextInt(2, this.height - vH - 2);

        const vRoom: RectRoom = {
          x1: vx,
          y1: vy,
          x2: vx + vW - 1,
          y2: vy + vH - 1,
          centerX: Math.floor(vx + vW / 2),
          centerY: Math.floor(vy + vH / 2),
        };

        if (rooms.some((other) => this.roomIntersects(vRoom, other, 2))) {
          continue;
        }

        const stamped = VaultStamper.stamp(
          map,
          blueprint,
          vx,
          vy,
          this.floorNumber!,
          this.monsterCandidates,
          this.itemCandidates,
          () => this.prng.next(),
          this.scalingConfig,
          this.difficulty,
          this.registries,
          this.coinage,
          this.itemFamilies,
          this.lootRates,
          blueprint.id === this.forcedVaultId
        );
        vaultRoomIndices.add(rooms.length);
        rooms.push(vRoom);
        vaultRects.push(vRoom);
        allConnectors.push(...stamped.connectors);
        for (const at of stamped.connectors) entrances.push({ at, vault: vRoom });
        if (blueprint.id === this.forcedVaultId) {
          forcedVaultChestSpawns = stamped.chestSpawns;
          forcedVaultNpcSpawns = stamped.npcSpawns;
          forcedVaultPlaced = true;
        }
        return true;
      }
      return false;
    };

    // 1. Forced Vault Pass — guarantees a specific vault (e.g. a hand-placed floor
    // reward) is placed. Goes first, against an empty room list, so it never has
    // to compete for space with the random pool below — maximizes the chance any
    // given generation attempt succeeds, which matters since `generate()` only
    // retries a bounded number of times looking for one that placed it.
    if (this.floorNumber !== undefined && this.forcedVaultId && this.vaults) {
      const forcedBlueprint = this.vaults.find((v) => v.id === this.forcedVaultId);
      if (forcedBlueprint) {
        tryPlaceVault(forcedBlueprint);
      }
    }

    // 2. Random Vault Pass (1–2 vaults if floorNumber >= 3), excluding the forced
    // vault so it's never double-picked here, and any scripted-only vault.
    if (this.floorNumber !== undefined && this.vaults && this.vaults.length > 0) {
      const eligible = this.vaults.filter(
        (v) =>
          v.id !== this.forcedVaultId &&
          !v.scriptedOnly &&
          (v.minFloor ?? 1) <= this.floorNumber! &&
          (!v.maxFloor || v.maxFloor >= this.floorNumber!)
      );
      if (eligible.length > 0) {
        const vaultCount = Math.min(2, Math.floor(this.prng.next() * 2) + 1); // 1 or 2
        for (let vi = 0; vi < vaultCount; vi++) {
          const blueprint = eligible[Math.floor(this.prng.next() * eligible.length)];
          tryPlaceVault(blueprint);
        }
      }
    }

    // 3. Standard BSP Room Carving
    for (let r = 0; r < this.maxRooms * 2 && rooms.length < this.maxRooms; r++) {
      const w = this.prng.nextInt(this.minRoomSize, this.maxRoomSize);
      const h = this.prng.nextInt(this.minRoomSize, this.maxRoomSize);
      const x = this.prng.nextInt(1, this.width - w - 2);
      const y = this.prng.nextInt(1, this.height - h - 2);

      const newRoom: RectRoom = {
        x1: x,
        y1: y,
        x2: x + w,
        y2: y + h,
        centerX: Math.floor(x + w / 2),
        centerY: Math.floor(y + h / 2),
      };

      // Check overlap with existing rooms (1 tile padding)
      const overlaps = rooms.some((other) => this.roomIntersects(newRoom, other, 1));
      if (overlaps) {
        continue;
      }

      // Carve room floor
      this.carveRoom(map, newRoom);
      rooms.push(newRoom);
    }

    if (rooms.length === 0) {
      return this.createFallbackDungeon();
    }

    // 4. Corridor Carving & Braiding
    const graph = new CorridorGraph(rooms.length);
    for (let i = 1; i < rooms.length; i++) {
      BraidWeaver.carveCorridor(
        map,
        rooms[i - 1].centerX,
        rooms[i - 1].centerY,
        rooms[i].centerX,
        rooms[i].centerY,
        this.prng
      );
      graph.addEdge(i - 1, i);
    }

    // Connect vault entrance connectors outward to the nearest ordinary room's center. A vault is
    // a room too, and the nearest center to a connector is often its own vault's, a corridor that
    // never leaves it: the vault and whatever its doors open onto were sealed off.
    const ordinaryRooms = rooms.filter((_, idx) => !vaultRoomIndices.has(idx));
    // With no ordinary room (every room a vault), another vault will do, as any room does for spawn
    // and exit below; its own only when it is the floor's one room.
    const joinable = ordinaryRooms.length > 0 ? ordinaryRooms : rooms;
    for (const { at: conn, vault } of entrances) {
      const others = joinable.filter((rm) => rm !== vault);
      const targets = others.length > 0 ? others : joinable;
      let nearestRoom = targets[0];
      let minDist = Infinity;
      for (const rm of targets) {
        const d = Math.hypot(rm.centerX - conn.x, rm.centerY - conn.y);
        if (d < minDist) {
          minDist = d;
          nearestRoom = rm;
        }
      }
      BraidWeaver.carveCorridor(map, conn.x, conn.y, nearestRoom.centerX, nearestRoom.centerY, this.prng);
    }

    if (this.enableBraiding) {
      BraidWeaver.braidRooms(map, rooms, graph, this.prng, 0.30);
    }

    // 5. Doors at entry junctions
    this.placeDoors(map, rooms);

    // 6. Room Cover & Architecture Decoration (Pillars, Colonnades, Partitions)
    if (this.enableDecoration) {
      RoomDecorator.decorateRooms(map, ordinaryRooms, this.prng, this.floorNumber ?? 1, this.roomDecoration);
    }

    // Spawn and exit go in ordinary rooms, never a vault: the forced vault is always
    // rooms[0], and its center is authored content (an altar, a guarded dais) that the
    // up-stairs would overwrite, with the player spawning inside the guarded chamber.
    const spawnCandidates = joinable;
    const firstRoom = spawnCandidates[0];
    const playerSpawn: Position = {
      x: firstRoom.centerX,
      y: firstRoom.centerY,
    };

    const lastRoom = spawnCandidates.at(-1)!;
    const stairsDown: Position = {
      x: lastRoom.centerX,
      y: lastRoom.centerY,
    };

    // Place exit stairs
    map.setTile(stairsDown.x, stairsDown.y, TILES.STAIRS_DOWN);

    // Spawn monsters in non-starting rooms
    if (this.spawnMonsters) {
      this.populateMonsters(map, rooms, monsters, firstRoom);
    }

    // Collect any monsters already added to map during vault stamping
    for (const ent of map.getAllEntities()) {
      if (ent instanceof Monster && !monsters.includes(ent)) {
        monsters.push(ent);
      }
    }

    return {
      map,
      playerSpawn,
      stairsDown,
      // Arrival room first, as the layout strategies list theirs: the floor's monster and loot
      // passes skip rooms[0] as the arrival, and a forced vault pushed first sat there (R-ai-14).
      rooms: [firstRoom, ...rooms.filter((room) => room !== firstRoom)],
      monsters,
      graph,
      forcedVaultChestSpawns,
      forcedVaultNpcSpawns,
      forcedVaultPlaced,
      vaultRects,
    };
  }

  private roomIntersects(r1: RectRoom, r2: RectRoom, padding: number): boolean {
    return (
      r1.x1 - padding <= r2.x2 &&
      r1.x2 + padding >= r2.x1 &&
      r1.y1 - padding <= r2.y2 &&
      r1.y2 + padding >= r2.y1
    );
  }

  private carveRoom(map: GameMap, room: RectRoom): void {
    for (let y = room.y1; y <= room.y2; y++) {
      for (let x = room.x1; x <= room.x2; x++) {
        map.setTile(x, y, TILES.FLOOR);
      }
    }
  }



  private placeDoors(map: GameMap, rooms: RectRoom[]): void {
    // Look for single-tile corridor choke points leading into rooms
    for (const room of rooms) {
      // Top and bottom room edges
      for (let x = room.x1; x <= room.x2; x++) {
        this.checkAndPlaceDoor(map, x, room.y1 - 1);
        this.checkAndPlaceDoor(map, x, room.y2 + 1);
      }
      // Left and right room edges
      for (let y = room.y1; y <= room.y2; y++) {
        this.checkAndPlaceDoor(map, room.x1 - 1, y);
        this.checkAndPlaceDoor(map, room.x2 + 1, y);
      }
    }
  }

  private checkAndPlaceDoor(map: GameMap, x: number, y: number): void {
    if (!map.inBounds(x, y)) return;
    const currentTile = map.getTile(x, y);
    if (!currentTile || currentTile.type !== 'floor') return;

    const north = map.getTile(x, y - 1);
    const south = map.getTile(x, y + 1);
    const west = map.getTile(x - 1, y);
    const east = map.getTile(x + 1, y);

    // Horizontal doorway: North and South are walls, West and East are floors
    const isHorizontalChoke =
      north?.type === 'wall' &&
      south?.type === 'wall' &&
      west?.type === 'floor' &&
      east?.type === 'floor';

    // Vertical doorway: West and East are walls, North and South are floors
    const isVerticalChoke =
      west?.type === 'wall' &&
      east?.type === 'wall' &&
      north?.type === 'floor' &&
      south?.type === 'floor';

    if (isHorizontalChoke || isVerticalChoke) {
      // 80% closed doors, 20% open doors
      const doorTile = this.prng.next() < 0.2 ? TILES.DOOR_OPEN : TILES.DOOR_CLOSED;
      map.setTile(x, y, doorTile);
    }
  }

  private populateMonsters(map: GameMap, rooms: RectRoom[], monsters: Monster[], spawnRoom: RectRoom): void {
    // Draw from the pack's candidates, else whatever the registry holds. The engine
    // names no monsters of its own, so with neither there is nothing to spawn.
    const candidates =
      this.monsterCandidates.length > 0
        ? this.monsterCandidates
        : this.registries
          ? this.registries.monsters.getAll()
          : MonsterRegistry.getAll();
    if (candidates.length === 0) {
      flightRecorder.recordWarning('No monster definitions available; floor left unpopulated', {
        source: 'DungeonGenerator',
        floorNumber: this.floorNumber,
      });
      return;
    }

    let monsterId = 1;
    // Skip the player spawn room (kept safe)
    for (let i = 0; i < rooms.length; i++) {
      const room = rooms[i];
      if (room === spawnRoom) continue;
      const count = this.prng.nextInt(1, 2);

      for (let m = 0; m < count; m++) {
        const mx = this.prng.nextInt(room.x1, room.x2);
        const my = this.prng.nextInt(room.y1, room.y2);

        // Do not spawn on stairs or existing entities
        const tile = map.getTile(mx, my);
        if (!tile || !tile.passable || tile.type === 'stairs_down') {
          continue;
        }
        if (map.getEntityAt(mx, my)) {
          continue;
        }

        const def = selectDungeonMonsterDefinition(candidates, this.floorNumber ?? 1, () => this.prng.next());
        if (!def) continue;

        const monster = this.spawnDefinedMonster(def.id, `monster-${monsterId++}`, { x: mx, y: my });
        if (!monster) continue;
        map.addEntity(monster);
        monsters.push(monster);
      }
    }
  }

  // Whether the stairs, and every other passable tile, are a walk from the arrival. Four-way, as
  // monsters and spawn sites reach: a monster cuts a corner only past an open side
  // (ai/pathfinding.ts), which connects exactly what four-way steps do, and SpawnSiteFilter walks
  // four ways. Eight ways accepted floors whose stairs only the hero could reach, by a diagonal
  // squeeze between a vault pillar and a wall; checking the stairs alone accepted floors with a
  // vault, or the room its doors open onto, sealed off. Closed and secret doors are walked
  // through: the one opens, the other is found. Inside a vault only its entrances must be
  // reached: a vault may seal part of itself on purpose (the Siphon Altar's barred cages).
  private isReachable(map: GameMap, start: Position, target: Position): boolean {
    const walkable = (x: number, y: number): boolean => {
      const tile = map.getTile(x, y);
      return !!tile && (tile.passable || tile.type === 'door_closed' || tile.type === 'secret_door');
    };
    const index = (x: number, y: number): number => y * map.width + x;
    const visited = new Uint8Array(map.width * map.height);
    const queue: Position[] = [start];
    visited[index(start.x, start.y)] = 1;
    for (let k = 0; k < queue.length; k++) {
      const { x, y } = queue[k];
      for (const [dx, dy] of FOUR_WAYS) {
        const nx = x + dx;
        const ny = y + dy;
        if (!map.inBounds(nx, ny) || visited[index(nx, ny)] || !walkable(nx, ny)) continue;
        visited[index(nx, ny)] = 1;
        queue.push({ x: nx, y: ny });
      }
    }

    if (!visited[index(target.x, target.y)]) return false;
    const { rects, connectors } = this.stampedVaults;
    if (connectors.some((c) => !visited[index(c.x, c.y)])) return false;
    const inVault = (x: number, y: number): boolean =>
      rects.some((r) => x >= r.x1 && x <= r.x2 && y >= r.y1 && y <= r.y2);
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        if (!visited[index(x, y)] && map.getTile(x, y)?.passable && !inVault(x, y)) return false;
      }
    }
    return true;
  }

  private createFallbackDungeon(): DungeonResult {
    const map = new GameMap(this.width, this.height, TILES.WALL);
    const room1: RectRoom = {
      x1: 3,
      y1: 3,
      x2: 9,
      y2: 8,
      centerX: 6,
      centerY: 5,
    };
    const room2: RectRoom = {
      x1: 15,
      y1: 3,
      x2: 21,
      y2: 8,
      centerX: 18,
      centerY: 5,
    };

    this.carveRoom(map, room1);
    this.carveRoom(map, room2);
    BraidWeaver.carveHTunnel(map, room1.centerX, room2.centerX, 5);

    map.setTile(room1.x2 + 1, 5, TILES.DOOR_CLOSED);

    const playerSpawn: Position = { x: room1.centerX, y: room1.centerY };
    const stairsDown: Position = { x: room2.centerX, y: room2.centerY };
    map.setTile(stairsDown.x, stairsDown.y, TILES.STAIRS_DOWN);

    const monsters: Monster[] = [];
    if (this.spawnMonsters && this.monsterCandidates.length > 0) {
      const candidate = this.monsterCandidates[this.prng.nextInt(0, this.monsterCandidates.length - 1)];
      const monster = this.spawnDefinedMonster(candidate.id, 'fallback-monster', {
        x: room2.centerX,
        y: room2.centerY - 1,
      });
      if (monster) {
        map.addEntity(monster);
        monsters.push(monster);
      }
    }

    const fallbackGraph = new CorridorGraph(2);
    fallbackGraph.addEdge(0, 1);

    return {
      map,
      playerSpawn,
      stairsDown,
      rooms: [room1, room2],
      monsters,
      graph: fallbackGraph,
    };
  }

  /**
   * `Monster.createFromDefinition` throws on an unregistered ID. Generation also runs outside
   * the action pipeline (character creation, UI-confirmed floor changes), so a missing
   * definition is skipped and recorded instead of crashing generation or faking a creature.
   */
  private spawnDefinedMonster(defId: string, id: string, position: Position): Monster | null {
    try {
      return Monster.createFromDefinition(defId, id, position, this.registries);
    } catch (err) {
      flightRecorder.recordWarning(`Skipped spawning unregistered monster definition '${defId}'`, {
        source: 'DungeonGenerator',
        definitionId: defId,
        error: err instanceof Error ? err.message : String(err),
      });
      return null;
    }
  }
}
