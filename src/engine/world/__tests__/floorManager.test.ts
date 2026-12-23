import { describe, it, expect, beforeEach } from 'vitest';
import { FloorManager } from '../floorManager';
import { GameEngine } from '../../engine';
import { GameMap } from '../../grid/map';
import { TILES } from '../../grid/tile';
import { Player } from '../../entities/player';
import { Monster } from '../../entities/monster';
import type { MonsterDefinition } from '../../bestiary/monsterDefinitions';
import type { GameContentManifest } from '../../types/manifest';
import { WaitAction } from '../../actions/wait';
import { ProfileManager, MemoryStorage } from '../../storage/profile-manager';
import { cotwManifest } from '../../../content/cotw';

describe('Inactive Floor Simulation & Temporal Catch-Up (floorManager.ts)', () => {
  let floorManager: FloorManager;
  let engine: GameEngine;
  let player: Player;
  let mapFloor1: GameMap;

  beforeEach(() => {
    floorManager = new FloorManager({
      respawnInterval: 50,
      maxBatchSpawns: 5,
      statScaleFactor: 0.05,
      densityLimit: 12,
    });

    mapFloor1 = new GameMap(25, 25, TILES.FLOOR);
    player = new Player({
      id: 'tester',
      name: 'Tester',
      position: { x: 5, y: 5 },
    });

    engine = new GameEngine({
      map: mapFloor1,
      player,
      floor: 1,
      floorManager,
    });
  });

  describe('Departure and Timestamp Tracking', () => {
    it('records departure and sets lastVisitedTick on map and record', () => {
      floorManager.recordDeparture(1, mapFloor1, undefined, 120);

      expect(mapFloor1.lastVisitedTick).toBe(120);
      expect(floorManager.hasFloor(1)).toBe(true);

      const record = floorManager.getFloorRecord(1);
      expect(record).toBeDefined();
      expect(record?.floorNumber).toBe(1);
      expect(record?.lastVisitedTick).toBe(120);
      expect(record?.map).toBe(mapFloor1);
    });
  });

  describe('Catch-Up Simulation Mechanics', () => {
    it('returns zero spawns and scaling if elapsed ticks are less than respawn interval', () => {
      floorManager.recordDeparture(1, mapFloor1, undefined, 100);

      // Revisit 25 ticks later (threshold is 50)
      const result = floorManager.simulateCatchUp(1, 125, engine);

      expect(result.ticksElapsed).toBe(25);
      expect(result.spawnedCount).toBe(0);
      expect(result.scaledMonsters).toBe(0);
      expect(mapFloor1.lastVisitedTick).toBe(125);
    });

    it('town floor (0) is immune to catch-up spawns and monster scaling', () => {
      const townMap = new GameMap(20, 20, TILES.FLOOR);
      floorManager.recordDeparture(0, townMap, undefined, 100);

      // Revisit 500 ticks later
      const result = floorManager.simulateCatchUp(0, 600, engine);

      expect(result.ticksElapsed).toBe(500);
      expect(result.spawnedCount).toBe(0);
      expect(result.scaledMonsters).toBe(0);
    });

    it('spawns catch-up monsters bounded by maxBatchSpawns when elapsed time is large', () => {
      floorManager.recordDeparture(1, mapFloor1, undefined, 100);

      // 400 ticks elapsed = 8 potential intervals, but maxBatchSpawns is 5
      const result = floorManager.simulateCatchUp(1, 500, engine);

      expect(result.ticksElapsed).toBe(400);
      expect(result.spawnedCount).toBe(5); // Capped at maxBatchSpawns = 5

      // Verified monsters were added to map
      const monsters = mapFloor1.getAllEntities().filter((e) => e instanceof Monster);
      expect(monsters.length).toBe(5);

      // Verified spawned monsters are located at least 8 tiles away from player at (5, 5)
      for (const m of monsters) {
        const dist = Math.hypot(m.x - player.x, m.y - player.y);
        expect(dist).toBeGreaterThanOrEqual(8);
      }
    });

    it('scales living monsters on inactive floor up to capped multiplier', () => {
      const existingOrc = new Monster({
        id: 'veteran-orc',
        name: 'Veteran Orc',
        position: { x: 12, y: 12 },
        stats: { hp: 40, maxHp: 40, attack: 10, defense: 4 },
      });
      mapFloor1.addEntity(existingOrc);

      floorManager.recordDeparture(1, mapFloor1, undefined, 100);

      // 100 ticks elapsed = 2 batches = 1.0 + 2 * 0.05 = 1.10x multiplier
      const result = floorManager.simulateCatchUp(1, 200, engine);

      expect(result.scaledMonsters).toBe(1);
      expect(existingOrc.maxHp).toBe(Math.round(40 * 1.1));
      expect(existingOrc.attack).toBe(Math.round(10 * 1.1));
    });

    it.each([
      [4, 10],
      [5, 11],
    ])('grows monsters only from the pack\'s first growing floor: floor %i, attack 10 becomes %i', (floor, attack) => {
      const growing = new GameEngine({
        map: new GameMap(25, 25, TILES.FLOOR),
        player,
        floor: 1,
        floorManager,
        manifest: { ...cotwManifest, progressionConfig: { ...cotwManifest.progressionConfig, catchUpGrowthFromFloor: 5 } },
      });
      const map = new GameMap(25, 25, TILES.FLOOR);
      const orc = new Monster({ id: 'o', name: 'Orc', position: { x: 12, y: 12 }, stats: { hp: 40, maxHp: 40, attack: 10, defense: 4 } });
      map.addEntity(orc);
      floorManager.recordDeparture(floor, map, undefined, 100);

      const result = floorManager.simulateCatchUp(floor, 200, growing);

      expect(orc.attack).toBe(attack);
      const refills = map.getAllEntities().filter((e): e is Monster => e instanceof Monster && e !== orc);
      expect(result.spawnedCount).toBeGreaterThan(0); // the floor refills either way
      expect(new Set(refills.map((m) => m.catchUpScale))).toEqual(new Set([floor < 5 ? 1 : 1.1]));
    });

    it('does not compound a survivor\'s scaling over repeated returns, and raises its XP with it', () => {
      const orc = new Monster({
        id: 'veteran-orc',
        name: 'Veteran Orc',
        position: { x: 12, y: 12 },
        stats: { hp: 40, maxHp: 40, attack: 10, defense: 4 },
        xpValue: 20,
      });
      mapFloor1.addEntity(orc);

      // Each return is 100 ticks later: 2 batches, a 1.10x multiplier every time.
      for (let visit = 0; visit < 6; visit++) {
        floorManager.recordDeparture(1, mapFloor1, undefined, visit * 1000);
        floorManager.simulateCatchUp(1, visit * 1000 + 100, engine);
      }

      expect(orc.maxHp).toBe(44);
      expect(orc.attack).toBe(11);
      expect(orc.xpValue).toBe(22);
    });

    it('respects densityLimit and does not over-spawn beyond floor capacity', () => {
      // Pre-fill map with 10 living monsters (densityLimit is 12)
      for (let i = 0; i < 10; i++) {
        mapFloor1.addEntity(
          new Monster({
            id: `filler-${i}`,
            name: 'Goblin',
            position: { x: 10 + (i % 3), y: 10 + Math.floor(i / 3) },
            stats: { hp: 10, maxHp: 10, attack: 2, defense: 0 },
          })
        );
      }

      floorManager.recordDeparture(1, mapFloor1, undefined, 100);

      // 500 ticks elapsed would normally spawn 5, but only 2 slots remain before 12
      const result = floorManager.simulateCatchUp(1, 600, engine);

      expect(result.spawnedCount).toBe(2);
      const totalMonsters = mapFloor1.getAllEntities().filter((e) => e instanceof Monster);
      expect(totalMonsters.length).toBe(12);
    });
  });

  describe('Catch-up spawns pay the pack’s respawn XP share (Q25)', () => {
    it('spawns a returning floor’s monsters at a quarter of their XP when the pack asks', () => {
      const rat: MonsterDefinition = {
        id: 'cave_rat',
        name: 'Cave Rat',
        minFloor: 1,
        stats: { hp: 6, maxHp: 6, attack: 2, defense: 0 },
        speed: 100,
        xpValue: 40,
        aiType: 'melee',
        fleeHealthPercent: 0,
        lootTable: [],
      };
      const manifest: GameContentManifest = { ...engine.manifest, monsters: [rat], progressionConfig: { respawnXpShare: 0.25 } };
      const quarterEngine = new GameEngine({ map: mapFloor1, player, floor: 1, floorManager, manifest });
      floorManager.recordDeparture(1, mapFloor1, undefined, 100);

      // 100 ticks = 2 batches: multiplier 1.1, so a fresh rat is worth round(40 * 1.1 * 0.25) = 11.
      const result = floorManager.simulateCatchUp(1, 200, quarterEngine);
      expect(result.spawnedCount).toBe(2);
      const spawned = mapFloor1.getAllEntities().filter((e): e is Monster => e instanceof Monster);
      expect(spawned.map((m) => m.xpValue)).toEqual([11, 11]);
    });
  });

  describe('Catch-up spawns respect floor depth', () => {
    it('never draws a boss or a deeper-floor monster onto a shallow floor', () => {
      const def = (id: string, minFloor: number): MonsterDefinition => ({
        id,
        name: id,
        minFloor,
        stats: { hp: 10, maxHp: 10, attack: 2, defense: 0 },
        speed: 100,
        aiType: 'melee',
        fleeHealthPercent: 0,
        xpValue: 5,
        lootTable: [],
      });
      const catalog = [def('rat', 1), def('deep_troll', 18), def('boss_giant', 25)];
      const depthEngine = new GameEngine({
        map: mapFloor1,
        player,
        floor: 2,
        floorManager,
        manifest: { id: 'depth-test', name: 'depth-test', monsters: catalog } as GameContentManifest,
      });

      for (let visit = 0; visit < 10; visit++) {
        floorManager.recordDeparture(2, mapFloor1, undefined, visit * 1000);
        floorManager.simulateCatchUp(2, visit * 1000 + 400, depthEngine);
        for (const e of mapFloor1.getAllEntities()) if (e instanceof Monster) mapFloor1.removeEntity(e);
      }

      const spawnedIds = new Set<string>();
      floorManager.recordDeparture(2, mapFloor1, undefined, 20000);
      floorManager.simulateCatchUp(2, 20400, depthEngine);
      for (const e of mapFloor1.getAllEntities()) if (e instanceof Monster) spawnedIds.add(e.definitionId);
      expect(spawnedIds.size).toBeGreaterThan(0);
      expect([...spawnedIds]).toEqual(['rat']);
    });
  });

  describe('Engine Integration & Floor Transition Loop', () => {
    it('records departure and simulates catch-up seamlessly during changeFloor', () => {
      const mapFloor2 = new GameMap(25, 25, TILES.FLOOR);
      engine.storedFloors.set(2, mapFloor2);

      // Start on floor 1 at turn 0
      expect(engine.currentFloor).toBe(1);

      // Transition to floor 2
      engine.changeFloor(2);
      expect(engine.currentFloor).toBe(2);
      expect(floorManager.hasFloor(1)).toBe(true);
      expect(floorManager.getFloorRecord(1)?.lastVisitedTick).toBe(0);

      // Simulate player exploring floor 2 for 200 turns
      engine.turnCount = 200;

      // Return to floor 1
      engine.changeFloor(1);
      expect(engine.currentFloor).toBe(1);

      // Floor 1 should have experienced catch-up simulation (200 ticks elapsed / 50 = 4 batches)
      expect(floorManager.getFloorRecord(1)?.lastVisitedTick).toBe(200);
      const floor1Monsters = mapFloor1.getAllEntities().filter((e) => e instanceof Monster);
      expect(floor1Monsters.length).toBe(4);
    });
  });
});

describe('R-ai-7, R-pipe-18 · revisit catch-up spawns across the floor, away from where the hero arrives', () => {
  it('no catch-up monster stands within 8 of the arrival, and they are not all in the top rows', async () => {
    const { GameEngine } = await import('../../engine');
    const { GameMap } = await import('../../grid/map');
    const { TILES } = await import('../../grid/tile');
    const { Player } = await import('../../entities/player');
    const { Monster } = await import('../../entities/monster');
    const floor1 = new GameMap(57, 40, TILES.WALL);
    for (let y = 1; y < 39; y++) for (let x = 1; x < 56; x++) floor1.setTile(x, y, TILES.FLOOR);
    floor1.setTile(4, 3, TILES.STAIRS_DOWN); // the hero comes back up here
    const player = new Player({ id: 'hero', name: 'Hero', position: { x: 5, y: 3 }, stats: { hp: 50, maxHp: 50, attack: 10, defense: 5 } });
    const engine = new GameEngine({ map: floor1, player, floor: 1 });
    engine.changeFloor(2);
    engine.map.moveEntity(player, 40, 30); // far from floor 1's stairs, on floor 2
    engine.turnCount += 1000;
    engine.changeFloor(1);

    const spawned = engine.map.getAllEntities().filter((e) => e instanceof Monster) as InstanceType<typeof Monster>[];
    expect(spawned.length).toBe(5);
    for (const m of spawned) expect(Math.hypot(m.x - player.x, m.y - player.y), `${m.id} at ${m.x},${m.y}`).toBeGreaterThanOrEqual(8);
    expect(Math.max(...spawned.map((m) => m.y))).toBeGreaterThan(5);
  });
});

// The companion travels with the hero and stands on the map when catch-up runs: it is the
// hero's side, not the floor's, so a revisit leaves its HP and attack alone.
describe('revisit catch-up and the companion', () => {
  it('a wounded companion keeps its HP and attack through a revisit and its next turn', () => {
    const { engine } = new ProfileManager(new MemoryStorage(), cotwManifest).createCharacter('Hild', { manifest: cotwManifest, seed: 7 });
    engine.changeFloor(1);
    engine.setWorldFlag(GameEngine.COMPANION_BONDED_FLAG, true);
    const hound = engine.summonCompanion('hearth_frost_hound')!;
    hound.hp = 10;
    const before = { hp: hound.hp, maxHp: hound.maxHp, attack: hound.attack };

    engine.changeFloor(2);
    engine.turnCount += 300;
    engine.changeFloor(1);
    expect({ hp: hound.hp, maxHp: hound.maxHp, attack: hound.attack, catchUpScale: hound.catchUpScale }).toEqual({ ...before, catchUpScale: 1 });

    // Only the hero and the hound left: the hound's own turn regrows nothing from a scale.
    for (const e of engine.map.getAllEntities()) {
      if (e instanceof Monster && e !== hound) engine.map.removeEntity(e);
    }
    engine.handlePlayerAction(new WaitAction(engine.player));
    expect({ hp: hound.hp, maxHp: hound.maxHp, attack: hound.attack }).toEqual(before);
  });
});

// Only the companion travels (`changeFloor`): a friendly summon or a risen foe stays on the
// floor the hero left. It is still the hero's side, so a revisit neither scales it nor counts
// it against the floor's density limit (`livingFloorMonsters`).
describe('revisit catch-up and allies left behind', () => {
  it.each(['summoned', 'risen'])('a %s ally left on floor 1 is neither scaled nor counted as a floor monster', (status) => {
    const floorManager = new FloorManager({ respawnInterval: 50, maxBatchSpawns: 5, statScaleFactor: 0.05, densityLimit: 2 });
    const floor1 = new GameMap(25, 25, TILES.FLOOR);
    const player = new Player({ id: 'hero', name: 'Hero', position: { x: 5, y: 5 } });
    const engine = new GameEngine({ map: floor1, player, floor: 1, floorManager });
    const ally = new Monster({ id: 'ally', name: 'Ally', position: { x: 7, y: 5 }, stats: { hp: 6, maxHp: 10, attack: 4, defense: 1 }, faction: 'player', xpValue: 0 });
    const orc = new Monster({ id: 'orc', name: 'Orc', position: { x: 20, y: 20 }, stats: { hp: 40, maxHp: 40, attack: 10, defense: 4 } });
    engine.addEntity(ally);
    engine.addEntity(orc);
    ally.statusManager.applyStatus({ type: status, duration: 30 });

    engine.changeFloor(2);
    expect(floor1.getAllEntities()).toContain(ally); // it does not follow the hero
    engine.turnCount += 100; // 2 batches: a 1.10x multiplier and two spawns' worth
    engine.changeFloor(1);

    expect({ hp: ally.hp, maxHp: ally.maxHp, attack: ally.attack, catchUpScale: ally.catchUpScale }).toEqual({ hp: 6, maxHp: 10, attack: 4, catchUpScale: 1 });
    expect(orc.maxHp).toBe(44);
    // Density 2: the orc fills one slot, the ally none, so one catch-up monster arrives.
    const hostiles = floor1.getAllEntities().filter((e) => e instanceof Monster && e.faction !== 'player');
    expect(hostiles).toHaveLength(2);
  });
});
