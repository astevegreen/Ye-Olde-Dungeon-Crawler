import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { MemoryStorage } from '../profile-manager';
import { AutosaveManager } from '../autosaveManager';
import { createSavePackage, encodeSaveCode } from '../saveTransfer';
import { saveToSafeJson } from '../saveJson';
import { deserializeGame, serializeGame } from '../serializer';
import type { SaveData } from '../types';
import type { GameEngine } from '../../engine';
import type { GameMap } from '../../grid/map';
import { Monster } from '../../entities/monster';
import { ChannelRuneOfReturnAction } from '../../magic/runeOfReturn';
import { LootFromContainerAction } from '../../actions/inventory-actions';
import { MovementAction } from '../../actions/movement';
import { WaitAction } from '../../actions/wait';
import { ClimbStairsAction } from '../../actions/stairs';
import { getTileDefinition } from '../../grid/tile';
import { createDungeonChest } from '../../dungeon/lootSpawner';
import { Container } from '../../items/container';
import { flightRecorder } from '../../debug/flightRecorder';
import { activateRegistries } from '../../registries';
import { cotwManifest } from '../../../content/cotw';
import { HEARTH_TEAR_RETURNED_FLAG } from '../../../content/cotw/relic';
import { createWholeHero, liveBelow, liveInTown, make, must, order, wait } from './wholeGame';

/**
 * A save writes each floor the hero isn't on once for each time they leave it, then reuses it. A
 * floor that changed all the same would be saved as it was before, so the game below takes every
 * route that could change one, and each save is held against one that reuses nothing. A new route
 * to a floor the hero isn't on gets a step here.
 */

/** The save as it is with nothing to reuse: the engine, showing no departure records. */
const uncached = (engine: GameEngine): SaveData =>
  serializeGame(Object.create(engine, { floorManager: { value: { getFloorRecord: () => undefined } } }) as GameEngine);

/** Takes the stairs themselves, as the hero does: the floor changes in the middle of the action. */
function takeStairs(engine: GameEngine, direction: 'up' | 'down', floor: number): void {
  const { map, player } = engine;
  const arrivedOnThem = map.getTile(player.x, player.y)?.[direction === 'up' ? 'isStairsUp' : 'isStairsDown'];
  must(arrivedOnThem || engine.diagnostics.teleportToStairs(direction), `stairs ${direction}`);
  must(engine.handlePlayerAction(new ClimbStairsAction(player)).success, `the stairs ${direction} are taken`);
  must(engine.currentFloor === floor, `the stairs lead to floor ${floor}`);
}

const steps: Array<[string, (game: Game) => void]> = [
  ['the floors above are left', ({ engine }) => [1, 2, 3].forEach((floor) => engine.changeFloor(floor))],
  ['a floor full of everything is played and left', ({ engine }) => {
    liveBelow(engine);
    engine.changeFloor(2);
  }],
  ['something is dropped on a floor on the way through', ({ engine }) => {
    const sword = make(engine, 'broadsword', 2);
    must(engine.player.inventory.primaryPack.addItem(sword), 'room for the sword');
    order(engine, 'drop_item', { itemId: sword.id });
    engine.changeFloor(1);
  }],
  ['a floor is caught up on return, then left', ({ engine }) => {
    wait(engine, 40);
    engine.changeFloor(3);
    engine.changeFloor(4);
  }],
  ['the hero takes the stairs down, then up', ({ engine }) => {
    takeStairs(engine, 'down', 5);
    takeStairs(engine, 'up', 4);
  }],
  ['a floor is entered and left in one turn', ({ engine }) => [2, 4].forEach((floor) => engine.changeFloor(floor))],
  ['a slain foe, a cleared floor and its respawn', ({ engine }) => {
    engine.changeFloor(2);
    for (const foe of engine.map.getAllEntities().filter((e) => e instanceof Monster && e !== engine.companion)) engine.removeEntity(foe);
    wait(engine, 60);
    engine.changeFloor(4);
  }],
  ['the F2 tools change a floor and jump off it', ({ engine }) => {
    const { diagnostics } = engine;
    diagnostics.revealSecrets();
    diagnostics.revealFloorMap();
    diagnostics.teleportToStairs('down');
    diagnostics.killVisibleMonsters();
    diagnostics.jumpToFloor(5);
  }],
  ['the companion is sent away on another floor', ({ engine }) => {
    order(engine, 'dismiss_companion');
    engine.changeFloor(4);
  }],
  ['the companion is called back', ({ engine }) => {
    engine.deadCompanionRecord = null;
    order(engine, 'summon_companion', { companionId: 'ember_fang_wolf' });
    engine.changeFloor(5);
  }],
  ['the Rune of Return takes the hero home mid-turn', ({ engine }) => {
    engine.diagnostics.killVisibleMonsters();
    engine.player.runeCharges = 4;
    must(engine.handlePlayerAction(new ChannelRuneOfReturnAction(engine.player)).success, 'the rune is channelled');
    for (let turn = 0; turn < 60 && engine.currentFloor !== 0; turn++) {
      engine.player.heal(engine.player.maxHp);
      wait(engine, 1);
    }
    must(engine.currentFloor === 0, 'the rune brings the hero home');
  }],
  ['the story moves on in town, then the town is left', ({ engine }) => {
    engine.gameState.runStatus = 'victorious';
    for (const flag of ['vidnir_slain', HEARTH_TEAR_RETURNED_FLAG]) engine.setWorldFlag(flag, true);
    wait(engine, 3);
    engine.changeFloor(1);
  }],
  ['flags set below do not reach the town until the hero does', ({ engine }) => {
    engine.gameState.runStatus = 'active';
    engine.modifyWorldCounter('renown:exploration', 40);
    wait(engine, 2);
    engine.changeFloor(0);
    engine.changeFloor(1);
  }],
  ['a chest is still open in a window when F2 jumps off its floor', (game) => {
    const { engine } = game;
    const chest = createDungeonChest('left-chest', 3, cotwManifest.items, engine.rng, cotwManifest.coinage, cotwManifest.itemFamilies);
    must(chest.addItem(make(engine, 'dagger', 9)), 'a dagger lies in the chest');
    engine.map.addItemAt(engine.player.x, engine.player.y, chest);
    game.chest = chest;
    engine.diagnostics.jumpToFloor(2);
  }],
  ['and the window goes on giving it orders', ({ engine, chest }) => {
    const { commandBus, player } = engine;
    const open = must(chest, 'the chest');
    const [first] = open.getItems();
    const carried = make(engine, 'scroll_identify', 8);
    carried.quantity = 3;
    must(player.inventory.primaryPack.addItem(carried), 'room for a scroll');
    for (const payload of [{ type: 'open_container' }, { type: 'loot_container', item: first }, { type: 'loot_all_container' }, { type: 'store_container', item: carried }, { type: 'split_stack', item: carried, amount: 1 }]) {
      const { type, ...rest } = payload;
      expect(commandBus.dispatch({ type, payload: { container: open, ...rest } }), type).toMatchObject({ success: false });
    }
    // As a replay of an older report runs it.
    expect(engine.handlePlayerAction(new LootFromContainerAction(player, open, first))).toMatchObject({ success: false, cost: 0 });
    expect(open.wasOpened).toBe(false);
  }],
  ["an item at the hero's place on another floor is out of reach", ({ engine }) => {
    engine.changeFloor(1);
    const { x, y } = engine.player;
    engine.changeFloor(2);
    const potion = make(engine, 'hearth_broth_flask', 7);
    engine.map.addItemAt(x, y, potion);
    engine.changeFloor(1);
    must(engine.player.x === x && engine.player.y === y, 'the hero arrives at the same place');
    expect(engine.commandBus.dispatch({ type: 'drink_potion', payload: { itemId: potion.id } })).toMatchObject({ success: false });
  }],
  ['the game is saved and loaded, and the copy played on', (game) => {
    const before = game.engine;
    const loaded = deserializeGame(JSON.parse(JSON.stringify(serializeGame(before))), cotwManifest).engine;
    activateRegistries(loaded.registries);
    game.engine = loaded;
    wait(loaded, 2);
    loaded.changeFloor(3);
    wait(loaded, 2);
    loaded.changeFloor(2);
  }],
  ['the victory portal takes the hero home mid-step', ({ engine }) => {
    const { player, map } = engine;
    engine.diagnostics.killVisibleMonsters();
    const [dx, dy] = must([[1, 0], [-1, 0], [0, 1], [0, -1]].find(([x, y]) => map.getTile(player.x + x, player.y + y)?.passable && !map.getEntityAt(player.x + x, player.y + y)), 'a free tile beside the hero');
    map.setTile(player.x + dx, player.y + dy, must(getTileDefinition('gateway_home'), 'the pack has a portal'));
    must(engine.handlePlayerAction(new MovementAction(player, dx, dy)).success, 'the hero steps into the portal');
    must(engine.currentFloor === 0 && engine.gameState.runStatus === 'victorious', 'the portal brings the hero home');
  }],
];

interface Game {
  engine: GameEngine;
  chest?: Container;
}

describe('the floors a save reuses', () => {
  const at = new Map<string, { cached: SaveData; text: string; fresh: SaveData }>();
  /** Saves made inside a floor change, as the autosave is. */
  const during: Array<{ cached: string; fresh: string }> = [];

  beforeAll(() => {
    vi.useFakeTimers({ toFake: ['Date'], now: 1_800_000_000_000 });
    const game: Game = { engine: createWholeHero().engine };
    const watch = () => {
      const { engine } = game;
      engine.onFloorChanged = () => during.push({ cached: saveToSafeJson(serializeGame(engine)), fresh: JSON.stringify(uncached(engine)) });
    };
    const save = (when: string) => {
      const cached = serializeGame(game.engine);
      at.set(when, { cached: structuredClone(cached), text: saveToSafeJson(cached), fresh: structuredClone(uncached(game.engine)) });
    };
    watch();
    liveInTown(game.engine);
    for (const [when, step] of steps) {
      step(game);
      watch();
      save(when);
      // A turn on, the floors just left are settled: the first save keeps them, the second reuses them.
      game.engine.player.heal(game.engine.player.maxHp);
      wait(game.engine, 1);
      saveToSafeJson(serializeGame(game.engine));
      save(`${when}, a turn on`);
    }
  }, 60_000);
  afterAll(() => {
    vi.useRealTimers();
  });

  it.each(steps.flatMap(([when]) => [when, `${when}, a turn on`]))('are as the game has them: %s', (when) => {
    const { cached, text, fresh } = must(at.get(when), when);
    expect(cached).toEqual(fresh);
    expect(text).toBe(JSON.stringify(fresh));
  });

  it('are as the game has them in a save made while the floor changes', () => {
    expect(during.length).toBeGreaterThan(15);
    expect(during.filter(({ cached, fresh }) => cached !== fresh)).toEqual([]);
  });
});

describe('a floor the hero has left', () => {
  const floorsOf = (engine: GameEngine) => must(serializeGame(engine).storedMaps, 'the save has stored floors');

  it('is written once until they go back to it, and never kept in the turn they left it', () => {
    const { engine } = createWholeHero();
    engine.changeFloor(1);
    expect(floorsOf(engine)[0]).not.toBe(floorsOf(engine)[0]);
    wait(engine, 1);
    const town = floorsOf(engine)[0];
    expect(floorsOf(engine)[0]).toBe(town);
    engine.changeFloor(2);
    wait(engine, 1);
    expect(floorsOf(engine)[0]).toBe(town);
    engine.changeFloor(0);
    engine.changeFloor(2);
    wait(engine, 1);
    expect(floorsOf(engine)[0]).not.toBe(town);
  });

  it('is written anew when another map stands in for it', () => {
    const { engine } = createWholeHero();
    engine.changeFloor(1);
    wait(engine, 1);
    const town = floorsOf(engine)[0];
    const other: GameMap = engine.map;
    engine.storedFloors.set(0, other);
    expect(floorsOf(engine)[0]).not.toBe(town);
  });

  /** The saves the game writes as it plays, each of which turns a floor the hero has left into text once. */
  const writers: Array<[string, (hero: ReturnType<typeof createWholeHero>, storage: MemoryStorage) => void]> = [
    ['the character save', ({ manager, engine, profile }) => manager.saveCharacter(engine, profile)],
    ['the autosave', ({ engine, profile }, storage) => must(new AutosaveManager(storage, cotwManifest).autosave(engine, profile), 'the autosave is written')],
    ['the replay checkpoint', ({ engine }) => {
      flightRecorder.requestCheckpoint('test');
      engine.handlePlayerAction(new WaitAction(engine.player));
      must(flightRecorder.getReplayParts(engine), 'the checkpoint is written');
    }],
  ];

  it.each(writers)('is turned into text once by %s, however often it saves', (_, write) => {
    const storage = new MemoryStorage();
    const hero = createWholeHero(storage);
    hero.engine.changeFloor(1);
    wait(hero.engine, 1);
    const town = floorsOf(hero.engine)[0];
    const stringify = vi.spyOn(JSON, 'stringify');
    try {
      for (let i = 0; i < 3; i++) write(hero, storage);
      expect(stringify.mock.calls.filter(([value]) => value === town)).toHaveLength(1);
    } finally {
      stringify.mockRestore();
    }
  });

  it('is only read by whoever is handed the save', () => {
    const storage = new MemoryStorage();
    const { engine, manager, profile } = createWholeHero(storage);
    liveInTown(engine);
    for (const floor of [1, 2, 3]) engine.changeFloor(floor);
    liveBelow(engine);
    engine.changeFloor(2);
    wait(engine, 1);
    const save = serializeGame(engine, profile);
    const before = JSON.stringify(save.storedMaps);

    manager.saveCharacter(engine, profile);
    must(new AutosaveManager(storage, cotwManifest).autosave(engine, profile), 'the autosave is written');
    const envelope = manager.exportHeroEnvelope(profile.id);
    createSavePackage({ ...envelope, data: save });
    encodeSaveCode({ ...envelope, data: save });
    flightRecorder.requestCheckpoint('test');
    wait(engine, 1);
    must(flightRecorder.getReplayParts(engine), 'the checkpoint is written');
    must(manager.loadCharacter(profile.id), 'the save loads');
    activateRegistries(engine.registries);
    engine.changeFloor(4);
    wait(engine, 3);

    expect(JSON.stringify(save.storedMaps)).toBe(before);
  });
});
