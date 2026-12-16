import { describe, it, expect } from 'vitest';
import type { GameEngine } from '../../engine';
import type { RunPactDefinition } from '../pactManager';
import { fixtureManifest } from '../../../../tests/fixtures/fixture-pack';
import { DeathResolver } from '../../combat/deathResolver';
import { SpawnSiteFilter } from '../../dungeon/spawnSites';
import { WanderingMonsterSpawner } from '../../dungeon/wandering-spawner';
import { CoinItem } from '../../economy/currency';
import type { Entity } from '../../entities/entity';
import { Monster } from '../../entities/monster';
import { ItemFactory } from '../../items/factory';
import { ProfileManager, MemoryStorage } from '../../storage/profile-manager';
import { serializeGame, deserializeGame } from '../../storage/serializer';
import { livingFloorMonsters } from '../../world/floorPopulation';

// A pact that makes floors busier pays its reward only on the floors it made busier, and those
// floors refill at its density. Any other pact pays everywhere.

const pact = (id: string, rest: Pick<RunPactDefinition, 'mutators' | 'rewards'>): RunPactDefinition => ({
  id,
  name: id,
  description: '',
  curseDescription: '',
  rewardDescription: '',
  ...rest,
});

const manifest = {
  ...fixtureManifest,
  pacts: [
    pact('crowd', { mutators: { monsterDensityMultiplier: 2 }, rewards: { xpMultiplier: 3, goldMultiplier: 4, magicFindBonus: 1000 } }),
    pact('throng', { mutators: { monsterDensityMultiplier: 1.5 }, rewards: { xpMultiplier: 5 } }),
    pact('frailty', { mutators: { playerDefenseBonus: -1 }, rewards: { xpMultiplier: 7 } }),
  ],
};

const newRun = (): GameEngine => new ProfileManager(new MemoryStorage(), manifest).createCharacter('Ash', { seed: 11 }).engine;

const reload = (engine: GameEngine, edit?: (flags: Record<string, boolean>) => void): GameEngine => {
  const save = JSON.parse(JSON.stringify(serializeGame(engine)));
  edit?.(save.worldState.flags);
  return deserializeGame(save, manifest).engine;
};

/**
 * Goes to `floor` (if the hero isn't there), has `killer` (the hero) kill a foe worth 10 XP and, at
 * `chance` (always), 10 coins, and returns what it paid.
 */
function payOn(
  engine: GameEngine,
  floor: number,
  { killer = (e) => e.player, chance = 1 }: { killer?: (e: GameEngine) => Entity | undefined; chance?: number } = {}
): { xp: number; coins: number } {
  engine.changeFloor(floor);
  const at = new SpawnSiteFilter(engine.map, { anchor: engine.player, minDistance: 2 })
    .sites()
    .find((s) => engine.map.getItemsAt(s.x, s.y).length === 0)!;
  const foe = new Monster({
    id: `foe-${engine.messages.length}-${floor}`,
    name: 'Foe',
    position: at,
    stats: { hp: 1, maxHp: 1, attack: 1, defense: 0 },
    xpValue: 10,
    lootTable: [{ chance, generate: (id) => ItemFactory.createGoldCoins(id, 10) }],
  });
  engine.addEntity(foe);
  DeathResolver.resolveDeath(engine, killer(engine), foe);
  const xp = Number(engine.messages.filter((m) => m.startsWith('Foe is slain!')).at(-1)!.match(/\+(\d+)/)![1]);
  const coins = engine.map.getItemsAt(at.x, at.y).find((i): i is CoinItem => i instanceof CoinItem)?.count ?? 0;
  return { xp, coins };
}

const ORDINARY = { xp: 10, coins: 10 };
const CROWDED = { xp: 30, coins: 40 };

/** Floor 1 made before the pact was sealed, floor 2 under it, floor 3 after it was renounced; the hero in town. */
function runAcrossThePact(): GameEngine {
  const engine = newRun();
  engine.changeFloor(1);
  engine.changeFloor(0);
  engine.pacts.activatePact('crowd');
  engine.changeFloor(2);
  engine.changeFloor(0);
  engine.pacts.deactivatePact('crowd');
  engine.changeFloor(3);
  engine.changeFloor(0);
  return engine;
}

describe('a density pact pays only on the floors it made busier', () => {
  it.each([
    ['in one sitting', (e: GameEngine) => e],
    ['across a save and load', (e: GameEngine) => reload(e)],
  ])('%s', (_label, carryOn) => {
    let engine = newRun();
    engine.changeFloor(1);
    engine.changeFloor(0);
    engine.pacts.activatePact('crowd');
    engine = carryOn(engine);
    expect(payOn(engine, 1), 'made before the pact').toEqual(ORDINARY);
    expect(payOn(engine, 2), 'made under the pact').toEqual(CROWDED);

    engine.changeFloor(0);
    engine = carryOn(engine);
    expect(payOn(engine, 2), 'revisited under the pact').toEqual(CROWDED);

    engine.changeFloor(0);
    engine.pacts.deactivatePact('crowd');
    engine = carryOn(engine);
    expect(payOn(engine, 2), 'its pact renounced').toEqual(ORDINARY);
    expect(payOn(engine, 3), 'made after the pact').toEqual(ORDINARY);

    engine.changeFloor(0);
    engine.pacts.activatePact('crowd');
    engine = carryOn(engine);
    expect([1, 2, 3, 4].map((f) => payOn(engine, f)), 'sealed again').toEqual([ORDINARY, CROWDED, ORDINARY, CROWDED]);
  });

  it('pays nothing extra in town or in the boss lair, which no pact makes busier', () => {
    const engine = newRun();
    engine.pacts.activatePact('crowd');
    expect(payOn(engine, 0)).toEqual(ORDINARY);
    expect(payOn(engine, 5)).toEqual(ORDINARY);
  });

  it('marks the floor the hero stands on, sealed and renounced there', () => {
    const engine = newRun();
    engine.changeFloor(1);
    engine.pacts.activatePact('crowd');
    expect(payOn(engine, 1), 'sealed on a floor already made').toEqual(ORDINARY);

    engine.changeFloor(2);
    engine.pacts.deactivatePact('crowd');
    expect(engine.pacts.floorDensity(2), 'renounced on a floor it made').toBe(2);
    expect(payOn(engine, 2)).toEqual(ORDINARY);
    engine.pacts.activatePact('crowd');
    expect(payOn(engine, 2), 'sealed again there').toEqual(CROWDED);
  });

  const ally = () =>
    new Monster({
      id: 'ally',
      name: 'Ally',
      position: { x: 0, y: 0 },
      stats: { hp: 5, maxHp: 5, attack: 1, defense: 0 },
      faction: 'player',
    });

  it.each([
    ['a kill by an ally', { killer: ally }, ORDINARY, CROWDED],
    ['a kill with no killer', { killer: () => undefined }, ORDINARY, CROWDED],
    // One chance in a thousand, which the pact's magic find makes a certainty.
    ['magic find', { chance: 0.001 }, { ...ORDINARY, coins: 0 }, CROWDED],
  ])('%s is paid by the same rule', (_label, kill, ordinary, crowded) => {
    const engine = runAcrossThePact();
    engine.pacts.activatePact('crowd');

    expect(payOn(engine, 1, kill)).toEqual(ordinary);
    expect(payOn(engine, 2, kill)).toEqual(crowded);
  });

  it('judges each pact by its own floors, and a pact without a density pays everywhere', () => {
    const engine = runAcrossThePact();
    for (const id of ['crowd', 'throng', 'frailty']) engine.pacts.activatePact(id);

    expect(payOn(engine, 1).xp).toBe(10 * 7);
    expect(payOn(engine, 2).xp).toBe(10 * 7 * 3);
    expect(payOn(engine, 4).xp).toBe(10 * 7 * 3 * 5);
  });

  it.each([
    ['sealed: the floors it holds go on paying', true, [CROWDED, CROWDED]],
    ['not sealed: they pay the ordinary reward', false, [ORDINARY, ORDINARY]],
  ])('reads a save from before floors remembered their pact, %s', (_label, sealed, expected) => {
    const old = reload(runAcrossThePact(), (flags) => {
      for (const key of Object.keys(flags)) if (key.includes('crowd')) delete flags[key];
      flags.pact_active_crowd = sealed;
    });

    expect([payOn(old, 1), payOn(old, 2)]).toEqual(expected);
  });
});

describe('a floor a pact made busier refills at its density', () => {
  const emptyFloor = (engine: GameEngine, floor: number): void => {
    engine.changeFloor(floor);
    for (const m of livingFloorMonsters(engine.map)) engine.removeEntity(m);
  };

  const refills: Array<[string, (engine: GameEngine, floor: number) => number, number]> = [
    ['wandering monsters, up to the floor’s cap', (engine) => {
      const spawner = new WanderingMonsterSpawner({ intervalTurns: 1, spawnChance: 1 });
      engine.turnCount = 1;
      for (let i = 0; i < 40; i++) spawner.checkAndSpawn(engine);
      return livingFloorMonsters(engine.map).length;
    }, 6],
    ['a cleared floor’s return', (engine) => {
      engine.floorManager.checkClearedFloorRespawn(engine);
      engine.map.floorTurnCount += engine.floorManager.clearedRespawnInterval;
      return engine.floorManager.checkClearedFloorRespawn(engine).length;
    }, 5],
    ['the catch-up on a revisit', (engine, floor) => {
      engine.changeFloor(0);
      engine.turnCount += 1000;
      engine.changeFloor(floor);
      return livingFloorMonsters(engine.map).length;
    }, 5],
  ];

  // Floor 2 keeps its density with the pact renounced and after a load: it is the floor's own.
  it.each(refills)('%s', (_label, refill, ordinary) => {
    const engine = reload(runAcrossThePact());
    const counts = [1, 2, 3].map((floor) => {
      emptyFloor(engine, floor);
      return refill(engine, floor);
    });

    expect(counts).toEqual([ordinary, ordinary * 2, ordinary]);
  });

  it('wandering monsters come at its density too, not only to a higher cap', () => {
    const engine = runAcrossThePact();
    const spawner = new WanderingMonsterSpawner({ intervalTurns: 1, spawnChance: 0.3 });
    engine.turnCount = 1;
    const came = [1, 2].map((floor) => {
      emptyFloor(engine, floor);
      return spawner.checkAndSpawn(engine, () => 0.5) !== null;
    });

    expect(came).toEqual([false, true]);
  });
});
