import { describe, it, expect } from 'vitest';
import { Container, GameEngine, GameMap, TILES, Player, Monster, Item, NPC } from '../../engine';
import { COTW_PACTS } from '../../content/cotw/pacts';
import { getObjectiveLine, getTrayChips, getCompanionCard, resolveContextAction, bearingTo } from '../console/consoleModel';

function buildEngine(manifest?: unknown, floor?: number) {
  const map = new GameMap(20, 20, TILES.FLOOR);
  const player = new Player({ id: 'hero', name: 'Hero', position: { x: 10, y: 10 }, stats: { hp: 10, maxHp: 10, attack: 1, defense: 1 } });
  const engine = new GameEngine({ map, player, manifest: manifest as any, floor });
  engine.fov.update(engine.map, player.x, player.y, 8);
  return engine;
}

const item = (id: string, name: string) => new Item({ id, name, category: 'misc', weight: 1, bulk: 1, value: 1 });

describe('resolveContextAction', () => {
  it('attacks the weakest adjacent monster before anything else', () => {
    const engine = buildEngine();
    engine.map.addItemAt(10, 10, item('gem', 'Ruby'));
    engine.map.addEntity(new Monster({ id: 'a', name: 'Ogre', position: { x: 11, y: 10 }, stats: { hp: 30, maxHp: 30, attack: 1, defense: 0 } }));
    engine.map.addEntity(new Monster({ id: 'b', name: 'Rat', position: { x: 10, y: 9 }, stats: { hp: 3, maxHp: 5, attack: 1, defense: 0 } }));
    engine.fov.update(engine.map, 10, 10, 8);

    expect(resolveContextAction(engine)).toMatchObject({ kind: 'attack', target: 'Rat', dx: 0, dy: -1 });
  });

  it('picks up one item, or takes all of several', () => {
    const engine = buildEngine();
    engine.map.addItemAt(10, 10, item('gem', 'Ruby'));
    expect(resolveContextAction(engine)).toMatchObject({ kind: 'pickup', target: 'Ruby' });
    engine.map.addItemAt(10, 10, item('rope', 'Rope'));
    expect(resolveContextAction(engine)).toMatchObject({ kind: 'take_all', target: '2 items' });
  });

  describe('a container underfoot (AI playtest round 8)', () => {
    const container = (containerType: 'chest' | 'purse', holds: string[] = [], id: string = containerType) => {
      const c = new Container({ id, name: `Old ${containerType}`, category: 'container', containerType, weight: 1, bulk: 1, maxWeightCapacity: 90_000, maxBulkCapacity: 90_000 });
      for (const name of holds) c.addItem(item(name, name));
      return c;
    };
    const standingOn = (...items: Item[]) => {
      const engine = buildEngine();
      for (const i of items) engine.map.addItemAt(10, 10, i);
      return engine;
    };

    it('opens one that holds anything, light or heavy, and lifts a light empty one', () => {
      expect(resolveContextAction(standingOn(container('chest', ['gem'])))).toMatchObject({ kind: 'open_container', verb: 'Open', target: 'Old chest', itemId: 'chest' });
      expect(resolveContextAction(standingOn(container('purse', ['gem'])))).toMatchObject({ kind: 'open_container', itemId: 'purse' });
      expect(resolveContextAction(standingOn(container('purse')))).toMatchObject({ kind: 'pickup', itemId: 'purse' });
    });

    it('passes over a chest once it is opened and empty, for whatever else is here', () => {
      const chest = container('chest');
      const engine = standingOn(chest);
      expect(resolveContextAction(engine).kind, 'not yet opened: the hero cannot know').toBe('open_container');
      chest.markOpened();
      expect(resolveContextAction(engine).kind).toBe('none');
      engine.map.setTile(10, 10, TILES.STAIRS_DOWN);
      expect(resolveContextAction(engine).kind).toBe('descend');
      engine.map.addItemAt(10, 10, item('gem', 'Ruby'));
      expect(resolveContextAction(engine)).toMatchObject({ kind: 'pickup', target: 'Ruby', itemId: 'gem' });
    });

    it('takes all of a pile, saying so when a chest in it holds more', () => {
      expect(resolveContextAction(standingOn(container('chest', ['a', 'b']), item('gem', 'Ruby')))).toMatchObject({ kind: 'take_all', target: 'everything here' });
      const spent = container('chest');
      spent.markOpened();
      expect(resolveContextAction(standingOn(spent, item('gem', 'Ruby'), item('rope', 'Rope')))).toMatchObject({ kind: 'take_all', target: '2 items' });
    });
  });

  it('never offers a rest while a countdown runs, so F spends none of its turns', () => {
    const rite = { id: 'rite', label: 'Rite', startFlag: 'begun', turnLimit: 50, resolvedFlag: 'over', expireConsequences: [] };
    const engine = buildEngine({ id: 'test_pack', name: 'Test', timedEvents: [rite] });
    engine.player.hp = 4;
    expect(resolveContextAction(engine).kind).toBe('rest');
    engine.setWorldFlag('begun', true);
    expect(resolveContextAction(engine).kind).toBe('none');
  });

  it('R-rend-2 · offers to disarm a trap the hero has found beside them, and not one still hidden', () => {
    const engine = buildEngine();
    // The model reads only where a trap is and what the hero knows of it.
    const trap = { id: 't', type: 'pit', x: 11, y: 10, revealed: false, disarmed: false };
    engine.map.addTrap(trap as never);
    expect(resolveContextAction(engine).kind).not.toBe('disarm');
    trap.revealed = true;
    expect(resolveContextAction(engine)).toMatchObject({ kind: 'disarm', verb: 'Disarm', x: 11, y: 10 });
  });

  it('offers the stairs underfoot', () => {
    const engine = buildEngine();
    engine.map.setTile(10, 10, TILES.STAIRS_DOWN);
    expect(resolveContextAction(engine).kind).toBe('descend');
  });

  it('talks to an adjacent townsperson, then opens an adjacent door', () => {
    const engine = buildEngine();
    engine.map.setTile(9, 10, TILES.DOOR_CLOSED);
    expect(resolveContextAction(engine)).toMatchObject({ kind: 'open_door', dx: -1, dy: 0 });
    engine.map.addEntity(new NPC({ id: 'smith', name: 'Smith', position: { x: 11, y: 11 } } as any));
    expect(resolveContextAction(engine)).toMatchObject({ kind: 'talk', target: 'Smith', dx: 1, dy: 1 });
  });

  it('rests when hurt with nothing in sight, and otherwise has nothing to do', () => {
    const engine = buildEngine();
    expect(resolveContextAction(engine).kind).toBe('none');
    engine.player.hp = 4;
    expect(resolveContextAction(engine).kind).toBe('rest');
    engine.map.addEntity(new Monster({ id: 'far', name: 'Wolf', position: { x: 14, y: 10 }, stats: { hp: 5, maxHp: 5, attack: 1, defense: 0 } }));
    engine.fov.update(engine.map, 10, 10, 8);
    expect(resolveContextAction(engine).kind).toBe('none');
  });

  describe('at full HP and Seiðr (X6)', () => {
    const LINGERING = 5;
    const debtPack = () =>
      buildEngine({ id: 'test_pack', name: 'Test', magic: { overflow: { debtName: 'Void Debt', lingeringDebt: LINGERING, tiers: [] } } }, 3);

    it('rests while Void Debt above what lingers until town is left to settle', () => {
      const engine = debtPack();
      engine.player.voidDebt = LINGERING + 4;
      expect(engine.player.hp).toBe(engine.player.maxHp);
      expect(engine.player.mana).toBe(engine.player.maxMana);
      expect(resolveContextAction(engine)).toMatchObject({ kind: 'rest', target: 'until recovered' });
    });

    it('has nothing to do with no debt, or only the debt that lingers until town', () => {
      const engine = debtPack();
      expect(resolveContextAction(engine).kind).toBe('none');
      engine.player.voidDebt = LINGERING;
      expect(resolveContextAction(engine).kind).toBe('none');
      engine.map.setTile(9, 10, TILES.DOOR_OPEN);
      expect(resolveContextAction(engine).kind).toBe('close_door');
    });

    it('does not rest off debt with a hostile in sight', () => {
      const engine = debtPack();
      engine.player.voidDebt = LINGERING + 4;
      engine.map.addEntity(new Monster({ id: 'far', name: 'Wolf', position: { x: 14, y: 10 }, stats: { hp: 5, maxHp: 5, attack: 1, defense: 0 } }));
      engine.fov.update(engine.map, 10, 10, 8);
      expect(resolveContextAction(engine).kind).toBe('none');
    });
  });

  it('names the keys the player has bound, not the default letters (R-ui-16)', () => {
    const keys: Record<string, string> = { rest: 'N', pickup: ';', quick_loot: '⇧L', stairs: 'Y', disarm_trap: '⇧X', close_door: 'K' };
    const keyFor = (actionId: string) => keys[actionId];
    const engine = buildEngine();
    engine.map.setTile(9, 10, TILES.DOOR_OPEN);
    expect(resolveContextAction(engine, keyFor)).toMatchObject({ kind: 'close_door', nativeKey: 'K' });
    engine.player.hp = 4;
    expect(resolveContextAction(engine, keyFor)).toMatchObject({ kind: 'rest', nativeKey: 'N' });
    // Unbound: no key named at all, rather than a stale one.
    expect(resolveContextAction(engine).nativeKey).toBeUndefined();
    engine.map.addTrap({ id: 't', type: 'pit', x: 11, y: 10, revealed: true, disarmed: false } as never);
    expect(resolveContextAction(engine, keyFor)).toMatchObject({ kind: 'disarm', nativeKey: '⇧X' });
    engine.map.setTile(10, 10, TILES.STAIRS_DOWN);
    expect(resolveContextAction(engine, keyFor)).toMatchObject({ kind: 'descend', nativeKey: 'Y' });
    // '>' climbs whatever is bound.
    expect(resolveContextAction(engine).nativeKey).toBe('>');
    engine.map.addItemAt(10, 10, item('gem', 'Ruby'));
    expect(resolveContextAction(engine, keyFor)).toMatchObject({ kind: 'pickup', nativeKey: ';' });
    engine.map.addItemAt(10, 10, item('rope', 'Rope'));
    expect(resolveContextAction(engine, keyFor)).toMatchObject({ kind: 'take_all', nativeKey: '⇧L' });
  });

  it('neither attacks nor rests short of a neutral beside the hero (R-ui-15)', () => {
    const engine = buildEngine();
    engine.map.setTile(10, 10, TILES.STAIRS_DOWN);
    engine.map.addEntity(new Monster({ id: 'calm', name: 'Haugbui', position: { x: 11, y: 10 }, faction: 'neutral', stats: { hp: 5, maxHp: 5, attack: 1, defense: 0 } }));
    engine.fov.update(engine.map, 10, 10, 8);
    expect(resolveContextAction(engine).kind).toBe('descend');
    engine.map.setTile(10, 10, TILES.FLOOR);
    engine.player.hp = 4;
    expect(resolveContextAction(engine).kind).toBe('rest');
  });
});

describe('getTrayChips', () => {
  it('is empty when nothing situational applies', () => {
    expect(getTrayChips(buildEngine(), 'the smith')).toEqual([]);
  });

  it('shows overflow debt, named and colored by the pack', () => {
    const engine = buildEngine({
      id: 'test_pack',
      name: 'Test',
      magic: { overflow: { debtName: 'Void Debt', tiers: [{ minDebt: 1, label: 'Tier 1', color: '#123456', burstRadius: 0, burstDurationMs: 0, outcomes: [] }] } },
    });
    engine.player.voidDebt = 7;
    expect(getTrayChips(engine, 'the smith')).toContainEqual(expect.objectContaining({ id: 'debt', label: 'Void Debt', value: '7', color: '#123456' }));
  });

  it("names the Recall chip's channel key as the player bound it, or none (R-ui-16)", () => {
    const engine = buildEngine();
    engine.player.hasDiscoveredRune = true;
    const recall = (keyFor?: (actionId: string) => string | undefined) =>
      getTrayChips(engine, 'the smith', keyFor).find((c) => c.id === 'rune')?.title ?? '';
    expect(recall((id) => (id === 'channel_rune_of_return' ? 'Y' : undefined))).toContain('Click or press Y to channel a recall.');
    expect(recall()).toContain('Click to channel a recall.');
  });
});

describe("the pacts chip's tooltip", () => {
  const tooltip = (...sealed: string[]) => {
    const engine = buildEngine({ id: 'test', name: 'Test', monsters: [], items: [], spells: [], pacts: COTW_PACTS });
    for (const id of sealed) engine.pacts.activatePact(id);
    return getTrayChips(engine, 'the smith').find((c) => c.id === 'pacts')!.title;
  };

  it('closes the cost with a full stop before the reward', () => {
    expect(tooltip('pact_blood')).toBe('Pact of the Blood Moon: -25% Maximum Health. Reward: 2.0x Gold drops, +20% Magic Find');
  });

  it('says where a pact pays, once, whether its cost is shown beside it or not', () => {
    const pays = 'On floors first entered while sealed (not the final floor): 2.5x Gold drops, 1.5x Megin Gained';
    for (const title of [tooltip('pact_swarm'), tooltip('pact_blood', 'pact_swarm')]) {
      expect(title).toContain(pays);
      expect(title!.match(/while sealed/g)).toHaveLength(1);
    }
    expect(tooltip('pact_blood', 'pact_swarm')).toBe(`Pact of the Blood Moon: 2.0x Gold drops, +20% Magic Find\nPact of the Swarm: ${pays}`);
  });
});

describe('getCompanionCard', () => {
  it('is undefined without a companion', () => {
    expect(getCompanionCard(buildEngine())).toBeUndefined();
  });
});

describe('getObjectiveLine', () => {
  it('shows the current objective with a bearing to the nearest known stairs down', () => {
    const engine = buildEngine({ id: 'test_pack', name: 'Test', objectives: [{ id: 'go', text: 'Go down.' }] });
    engine.map.setTile(13, 7, TILES.STAIRS_DOWN);
    engine.fov.update(engine.map, 10, 10, 8);
    expect(getObjectiveLine(engine)).toEqual({ text: 'Go down.', bearing: 'stairs down 3 steps NE' });
  });

  it('points at the nearest entity the objective names, while one is on the floor', () => {
    const engine = buildEngine({
      id: 'test_pack',
      name: 'Test',
      objectives: [{ id: 'free', text: 'Free them.', pointTo: { entityIds: ['far', 'near'], label: 'held villager' } }],
    });
    engine.map.setTile(13, 7, TILES.STAIRS_DOWN);
    engine.fov.update(engine.map, 10, 10, 8);
    const near = new NPC({ id: 'near', name: 'Near', role: 'villager', position: { x: 6, y: 12 } });
    engine.addEntity(new NPC({ id: 'far', name: 'Far', role: 'villager', position: { x: 2, y: 2 } }));
    engine.addEntity(near);
    expect(getObjectiveLine(engine)?.bearing).toBe('held villager 4 steps SW');

    engine.removeEntity(near);
    engine.removeEntity(engine.map.getEntityById('far')!);
    expect(getObjectiveLine(engine)?.bearing).toBe('stairs down 3 steps NE');
  });

  it('gives the bearing to every one of them when the objective says all, nearest first (AI playtest round 11)', () => {
    const engine = buildEngine({
      id: 'test_pack',
      name: 'Test',
      objectives: [{ id: 'free', text: 'Free them.', pointTo: { entityIds: ['far', 'near', 'mid'], label: 'held villager', all: true } }],
    });
    const place = (id: string, x: number, y: number) => engine.addEntity(new NPC({ id, name: id, role: 'villager', position: { x, y } }));
    place('far', 2, 2);
    place('near', 6, 12);
    place('mid', 15, 10);
    expect(getObjectiveLine(engine)?.bearing).toBe('held villager 4 steps SW; others 5 E, 8 NW');

    engine.removeEntity(engine.map.getEntityById('near')!);
    expect(getObjectiveLine(engine)?.bearing).toBe('held villager 5 steps E; other 8 NW');
    engine.removeEntity(engine.map.getEntityById('mid')!);
    expect(getObjectiveLine(engine)?.bearing).toBe('held villager 8 steps NW');
  });

  it('counts one step as a step', () => {
    const engine = buildEngine({ id: 'test_pack', name: 'Test', objectives: [{ id: 'go', text: 'Go down.' }] });
    engine.map.setTile(10, 9, TILES.STAIRS_DOWN);
    engine.fov.update(engine.map, 10, 10, 8);
    expect(getObjectiveLine(engine)?.bearing).toBe('stairs down 1 step N');
    engine.map.setTile(10, 10, TILES.STAIRS_DOWN);
    expect(getObjectiveLine(engine)?.bearing).toBe('stairs down here');
  });

  describe('when the figure stands on another floor (AI playtest round 6)', () => {
    /** The hero on floor 5 with both stairs in sight, and the figure on `figureFloor`, visited before. */
    const apart = (figureFloor: number, upSeen = true) => {
      const engine = buildEngine({ id: 'test_pack', name: 'Test', objectives: [{ id: 'meet', text: 'Go to her.', pointTo: { entityIds: ['sage'], label: 'the sage' } }] }, 5);
      engine.map.setTile(13, 7, TILES.STAIRS_DOWN);
      if (upSeen) engine.map.setTile(10, 14, TILES.STAIRS_UP);
      engine.fov.update(engine.map, 10, 10, 8);
      const other = new GameMap(20, 20, TILES.FLOOR);
      other.addEntity(new NPC({ id: 'sage', name: 'Sage', role: 'villager', position: { x: 3, y: 3 } }));
      engine.storedFloors.set(figureFloor, other);
      return engine;
    };

    it('leads to the stairs toward it: up from below, down from above', () => {
      expect(getObjectiveLine(apart(0))?.bearing).toBe('stairs up 4 steps S');
      expect(getObjectiveLine(apart(7))?.bearing).toBe('stairs down 3 steps NE');
    });

    it('gives no bearing, rather than the wrong stairs, while the right ones are unseen', () => {
      expect(getObjectiveLine(apart(0, false))).toEqual({ text: 'Go to her.', bearing: undefined });
    });
  });

  describe('on the way to a learning stone', () => {
    const STONE = { ...TILES.FLOOR, type: 'test_stone', name: 'Old Stone' };
    const stonePack = (floor: number) => {
      const engine = buildEngine({
        id: 'test_pack',
        name: 'Test',
        tiles: [STONE],
        objectives: [{ id: 'learn', text: 'Learn a spell.', pointToLearningStone: { carrier: 'bearer', shard: 'fragment', stone: 'old stone' } }],
        magic: { learningStones: { tileId: 'test_stone', shardItemId: 'test_shard', stones: [{ floor: 4 }], zones: [], messages: {} } },
      }, floor);
      engine.map.setTile(13, 7, TILES.STAIRS_DOWN);
      engine.map.setTile(4, 10, STONE);
      engine.fov.update(engine.map, 10, 10, 8);
      return engine;
    };
    const shard = () => new Item({ id: 'shard', definitionId: 'test_shard', name: 'Shard', category: 'quest', weight: 1, bulk: 1 });
    const bearer = () => {
      const m = new Monster({ id: 'bearer', name: 'Kin', position: { x: 12, y: 15 }, stats: { hp: 5, maxHp: 5, attack: 1, defense: 0 } });
      m.addItem(shard());
      return m;
    };

    it('leads to the carrier, then the dropped shard, then the stone once the shard is held', () => {
      const engine = stonePack(4);
      const m = bearer();
      engine.addEntity(m);
      expect(getObjectiveLine(engine)).toEqual({ text: 'Learn a spell.', bearing: 'bearer 5 steps S' });

      const dropped = m.getItems()[0];
      m.removeItem(dropped);
      engine.removeEntity(m);
      engine.map.addItemAt(10, 2, dropped);
      expect(getObjectiveLine(engine)?.bearing).toBe('fragment 8 steps N');

      engine.map.removeItemAt(10, 2, dropped.id);
      engine.player.addItem(dropped);
      expect(getObjectiveLine(engine)?.bearing).toBe('old stone 6 steps W');
    });

    it('falls back to the stairs down on a floor without a stone', () => {
      const engine = stonePack(5);
      engine.addEntity(bearer());
      expect(getObjectiveLine(engine)?.bearing).toBe('stairs down 3 steps NE');
    });
  });

  it('is undefined for a pack with no objectives', () => {
    expect(getObjectiveLine(buildEngine())).toBeUndefined();
  });
});

// AI playtest round 1: the bearing flipped between NE and SE on one tile of sideways drift.
describe('the objective bearing', () => {
  it('keeps to the axis within 22.5° of it, and turns diagonal past that', () => {
    expect(bearingTo(1, 11)).toBe('S');
    expect(bearingTo(-1, 11)).toBe('S');
    expect(bearingTo(5, 11)).toBe('SE');
    expect(bearingTo(-12, -1)).toBe('W');
    expect(bearingTo(5, -5)).toBe('NE');
    expect(bearingTo(0, 0)).toBe('');
  });
});
