import { describe, it, expect } from 'vitest';
import { GameEngine } from '../../engine';
import { Monster } from '../../entities/monster';
import { Player } from '../../entities/player';
import { GameMap } from '../../grid/map';
import { TILES } from '../../grid/tile';
import { Item } from '../../items/item';
import { ReadLearningStoneAction } from '../../magic/learningStones';
import { flightRecorder } from '../../debug/flightRecorder';
import { loadReplayState, replayActionTrail } from '../../debug/replay';
import { deserializeGame, serializeGame } from '../../storage/serializer';
import type { ChoiceDefinition } from '../../types/choice';
import type { GameContentManifest } from '../../types/manifest';
import { BASE_ACTION_COST } from '../../types';
import { MovementAction } from '../movement';
import { WaitAction } from '../wait';

/**
 * A choice the hero answers while stunned or paralysed is lost: its answer is an action, and a
 * held hero's action is a forced pass. So a step that ends in a hold (a slide into a wall) opens
 * none: the tile it ends on is met when the hold ends, a progress choice on the next step.
 */

const choice = (id: string, flag: string): ChoiceDefinition => ({
  id,
  title: id,
  description: '',
  options: [{ id: 'take', label: 'Take', consequences: [{ type: 'setFlag', flag, value: true }] }],
  cancelable: true,
});

const tile = (type: string) => ({ type, name: type, passable: true, walkable: true, transparent: true, glyph: '?', interactionHandlerId: type });
const ALTAR = { id: 'altar', name: 'The Altar', description: '', rite: 'mirror', performedMessage: '', spentMessage: 'Spent.' };

const MANIFEST = {
  id: 'test',
  name: 'Test',
  tiles: [tile('shrine'), tile('altar')],
  // A pack's own expiry line replaces the handler's, never what a hold's end does.
  statusEffects: [{ id: 'stunned', name: 'Stunned', expireMessage: '{name} recovers.' }],
  choices: { shrine: choice('shrine', 'shrine_taken'), perk: choice('perk', 'perk_taken') },
  levelMilestones: [{ id: 'saga', level: 5, choiceId: 'perk' }],
  magic: { altars: [ALTAR] },
} as unknown as GameContentManifest;

/** The dialogs a run opened, as the game shows them: an open one pauses the world until it is answered. */
function watchDialogs(engine: GameEngine) {
  const open: { id: string; answer: () => void; cancel: () => void }[] = [];
  const close = () => {
    open.shift();
    engine.setPaused(false);
  };
  engine.onChoiceInteract = (def, onSelect) => {
    engine.setPaused(true);
    open.push({ id: def.id, answer: () => { close(); onSelect('take'); }, cancel: close });
  };
  return open;
}

/** The hero's next step east slides over ice onto (5, 5) and into the wall beyond it. */
function scene(level = 1, landing?: string, manifest = MANIFEST) {
  const map = new GameMap(14, 14, TILES.FLOOR);
  map.setTile(6, 5, TILES.WALL);
  if (landing) map.setTile(5, 5, tile(landing) as never);
  const hero = new Player({ id: 'hero', name: 'Hero', position: { x: 3, y: 5 }, stats: { hp: 90, maxHp: 90, attack: 5, defense: 0 } });
  hero.level = level;
  const engine = new GameEngine({ map, player: hero, floor: 1, seed: 11, manifest });
  engine.surfaces.setSurface(4, 5, 'ice_sheet', 20, 1);
  return { engine, hero, map };
}

function splat(engine: GameEngine) {
  engine.handlePlayerAction(new MovementAction(engine.player, 1, 0));
  expect(engine.messages.find((m) => m.includes('WALL SPLAT'))).toContain('is stunned');
  expect({ x: engine.player.x, y: engine.player.y }).toEqual({ x: 5, y: 5 });
}

const pass = (engine: GameEngine) => {
  expect(engine.handlePlayerAction(new WaitAction(engine.player)).message).toBe('You are stunned!');
};

describe('a choice due on the step that stuns the hero', () => {
  it('a level milestone opens on the next step, and its answer takes', () => {
    const { engine, hero } = scene(5);
    const open = watchDialogs(engine);

    splat(engine);
    expect(open).toEqual([]);
    expect(engine.getWorldFlag('saga_offered')).toBeFalsy();
    pass(engine);
    engine.handlePlayerAction(new MovementAction(hero, 0, 1));

    expect(open.map((d) => d.id)).toEqual(['perk']);
    open[0].answer();
    expect(engine.getWorldFlag('perk_taken')).toBe(true);
  });

  it('the choice of the tile it slid onto opens as the stun ends, and its answer takes', () => {
    const { engine } = scene(1, 'shrine');
    const open = watchDialogs(engine);

    splat(engine);
    expect(open).toEqual([]);
    pass(engine);

    expect(open.map((d) => d.id)).toEqual(['shrine']);
    open[0].answer();
    expect(engine.getWorldFlag('shrine_taken')).toBe(true);
    expect(engine.getWorldFlag('shrine_resolved')).toBe(true);
  });

  it('so it does after a save and load in between', () => {
    const { engine: before } = scene(1, 'shrine');
    splat(before);
    const { engine } = deserializeGame(JSON.parse(JSON.stringify(serializeGame(before))), MANIFEST);
    const open = watchDialogs(engine);

    pass(engine);

    expect(open.map((d) => d.id)).toEqual(['shrine']);
  });

  it('waits for the last hold: a paralysis that outlives the stun', () => {
    const { engine, hero } = scene(1, 'shrine');
    const open = watchDialogs(engine);
    splat(engine);
    hero.statusManager.applyStatus('paralysis', 2);

    pass(engine);
    expect(open).toEqual([]);
    engine.handlePlayerAction(new WaitAction(hero));

    expect(open.map((d) => d.id)).toEqual(['shrine']);
  });

  it('an altar is reached as the stun ends, not under it', () => {
    const { engine } = scene(1, 'altar');
    const reached: string[] = [];
    engine.onGameEvent = (e) => void reached.push(e.type);

    splat(engine);
    expect(reached).not.toContain('altar_reached');
    pass(engine);

    expect(reached).toContain('altar_reached');
  });

  it('a hero shoved off the tile meets it on stepping back, not where they were shoved', () => {
    const { engine, hero, map } = scene(1, 'shrine');
    const open = watchDialogs(engine);
    splat(engine);
    map.moveEntity(hero, 5, 6);
    pass(engine);
    expect(open).toEqual([]);

    engine.handlePlayerAction(new MovementAction(hero, 0, -1));

    expect(open.map((d) => d.id)).toEqual(['shrine']);
  });
});

describe('an offer due on the step that stuns the hero, answered as soon as it opens', () => {
  /** The choice both progress triggers open; the counter tells a second take from the first. */
  const GIFT = {
    ...choice('gift', ''),
    options: [{ id: 'take', label: 'Take', consequences: [{ type: 'modifyCounter', counter: 'gifts', delta: 1 }] }],
  } as ChoiceDefinition;
  const gifts = (engine: GameEngine) => engine.getWorldCounter('gifts');
  const SPELL = {
    id: 'ember', name: 'Ember', school: 'Combat', manaCost: 5, element: 'fire', range: 6, basePower: 5, areaOfEffect: 0,
    reflects: false, targetType: 'ray', targetingMode: 'ray', description: '', effects: [{ type: 'damage', amount: 5, element: 'fire' }],
  };
  const STONES = {
    tileId: 'stone',
    shardItemId: 'shard',
    stones: [{ floor: 1, faces: ['ember'] }],
    zones: [{ minFloor: 1, maxFloor: 5, spellIds: ['ember'], carrierIds: [] }],
    messages: { arrival: '', stoneFound: '', shardMarks: '', shortcut: '', learned: 'You read {spell}.', rune: '' },
  };

  it.each([
    {
      offer: 'a learning stone',
      landing: 'stone',
      pack: { tiles: [tile('stone')], spells: [SPELL], magic: { learningStones: STONES } },
      taken: (engine: GameEngine) => engine.messages.filter((m) => m.includes('You read Ember.')).length,
      turnsToAnswer: 1, // reading is an action
    },
    {
      offer: 'a story choice',
      pack: { choices: { gift: GIFT }, storyChoiceTriggers: [{ id: 'tale', choiceId: 'gift' }] },
      taken: gifts,
      turnsToAnswer: 0,
    },
    {
      offer: 'an attribute milestone',
      pack: { choices: { gift: GIFT }, attributeMilestones: [{ id: 'might', attribute: 'strength', threshold: 1, choiceId: 'gift' }] },
      taken: gifts,
      turnsToAnswer: 0,
    },
  ])('$offer takes effect once, and the stun costs its one turn', ({ landing, pack, taken, turnsToAnswer }) => {
    const { engine, hero } = scene(1, landing, { id: 'test', name: 'Test', tiles: [], ...pack } as unknown as GameContentManifest);
    hero.addItem(new Item({ id: 'shard-1', definitionId: 'shard', name: 'Shard', category: 'quest', weight: 1, bulk: 1 }));
    const open = watchDialogs(engine);
    engine.onGameEvent = (e) => {
      if (e.type !== 'learning_stone_reached') return;
      engine.setPaused(true);
      const close = () => { open.shift(); engine.setPaused(false); };
      open.push({ id: 'stone', cancel: close, answer: () => { close(); engine.handlePlayerAction(new ReadLearningStoneAction(hero, 'ember')); } });
    };
    let offers = 0;
    const settle = () => {
      while (open.length > 0) {
        offers++;
        open[0].answer();
      }
    };
    const passes = () => engine.messages.filter((m) => m.includes('unable to act')).length;
    const start = engine.turnCount;

    splat(engine);
    settle();
    engine.handlePlayerAction(new WaitAction(hero)); // the turn the stun takes
    settle();
    expect(passes()).toBe(1);
    for (const dy of [1, -1, 1]) { // off the tile, back onto it, off again
      engine.handlePlayerAction(new MovementAction(hero, 0, dy));
      settle();
    }

    expect(taken(engine)).toBe(1);
    expect(offers).toBe(1);
    expect(passes()).toBe(1);
    expect([hero.x, hero.y]).toEqual([5, 6]);
    expect(engine.turnCount - start).toBe(5 + turnsToAnswer);
  });
});

it('a stun taken while standing on a tile already declined does not ask again', () => {
  const { engine, hero, map } = scene();
  map.setTile(3, 6, tile('shrine') as never);
  const open = watchDialogs(engine);
  engine.handlePlayerAction(new MovementAction(hero, 0, 1));
  open[0].cancel();
  hero.statusManager.applyStatus('stunned', 1);

  pass(engine);

  expect(open).toEqual([]);
});

describe('the replay of a splat', () => {
  /** A brute at the hero's landing tile; its blows tell the order of its turns and the hero's. */
  function live(landing?: string) {
    const made = scene(1, landing);
    made.engine.addEntity(new Monster({ id: 'brute', name: 'Brute', position: { x: 5, y: 7 }, stats: { hp: 30, maxHp: 30, attack: 6, defense: 0 }, speed: 100, definitionId: 'brute', aiType: 'melee', aiState: 'hunting' }));
    flightRecorder.requestCheckpoint('splat');
    return made;
  }
  const state = (engine: GameEngine) => {
    const brute = engine.map.getEntityById('brute')!;
    return { turn: engine.turnCount, hero: [engine.player.x, engine.player.y, engine.player.hp, engine.player.energy], brute: [brute.x, brute.y, brute.hp, brute.energy], rolls: engine.prng.getState() };
  };
  function replayed(engine: GameEngine): GameEngine {
    const loaded = loadReplayState(JSON.stringify(flightRecorder.getReplayData(engine)), MANIFEST);
    if (!loaded.ok) throw new Error(loaded.message);
    const result = replayActionTrail(loaded.value.engine, loaded.value.trail);
    expect(result.stoppedAt).toBeUndefined();
    return loaded.value.engine;
  }

  it.each([undefined, 'shrine'])('lands where the live run did (landing tile: %s)', (landing) => {
    const { engine, hero } = live(landing);
    const open = watchDialogs(engine);
    splat(engine);
    pass(engine);
    open[0]?.cancel();
    for (let i = 0; i < 3; i++) engine.handlePlayerAction(new WaitAction(hero));

    expect(state(replayed(engine))).toEqual(state(engine));
  });

  it('monster turns a dialog put off come before the forced pass, as in the replay', () => {
    const { engine, hero, map } = live();
    map.moveEntity(hero, 4, 7);
    engine.setPaused(true); // a card the action opened (a mastery, a stone's) holds the world
    engine.handlePlayerAction(new WaitAction(hero));
    engine.setPaused(false);
    hero.statusManager.applyStatus('stunned', 1);
    expect(hero.energy).toBeLessThan(BASE_ACTION_COST);
    const before = engine.messages.length;

    pass(engine);

    const lines = engine.messages.slice(before);
    const blow = lines.findIndex((m) => m.startsWith('Brute'));
    expect(blow).toBeGreaterThanOrEqual(0);
    expect(blow).toBeLessThan(lines.findIndex((m) => m.includes('unable to act')));
  });
});
