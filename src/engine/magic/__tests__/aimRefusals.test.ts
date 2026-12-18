import { describe, it, expect } from 'vitest';
import { fixtureManifest, FIXTURE_SPELLS } from '../../../../tests/fixtures/fixture-pack';
import { GameEngine } from '../../engine';
import { GameMap } from '../../grid/map';
import { TILES } from '../../grid/tile';
import { Player } from '../../entities/player';
import { Monster } from '../../entities/monster';
import { ScrollItem, WandItem } from '../../items/consumables';
import { SpellPipeline } from '../spellPipeline';
import type { SpellDefinition } from '../types';

/**
 * The hero's aimed blink or swap that could come to nothing is refused before it costs anything,
 * and says why; of ground the hero can't see it says one thing, whatever is there.
 */
const HERO = { x: 5, y: 5 };
const BLOOD = 4;
const bloodBlink: SpellDefinition = { ...FIXTURE_SPELLS.find((s) => s.id === 'steered_blink')!, id: 'blood_blink', hpCost: BLOOD };

function build(fovRadius = 8) {
  const map = new GameMap(30, 12, TILES.WALL);
  for (let y = 1; y < 11; y++) for (let x = 1; x < 29; x++) map.setTile(x, y, TILES.FLOOR);
  map.setTile(1, 1, TILES.STAIRS_UP);
  map.setTile(8, 5, TILES.WALL);
  map.setTile(7, 7, TILES.CHASM);
  const hero = new Player({ position: HERO, spellsKnown: ['switch', 'steered_blink', 'blood_blink'] });
  map.addEntity(hero);
  const engine = new GameEngine({ map, player: hero, floor: 1, fovRadius, manifest: { ...fixtureManifest, spells: [...FIXTURE_SPELLS, bloodBlink] } });
  hero.restoreMana(hero.maxMana);
  const foe = (x: number, y: number) =>
    map.addEntity(new Monster({ id: `foe_${x}_${y}`, name: 'Foe', position: { x, y }, stats: { hp: 50, maxHp: 50, attack: 1, defense: 0 } }));
  const state = () => ({ at: hero.position, hp: hero.hp, mana: hero.mana, energy: hero.energy, turn: engine.turnCount, draws: engine.prng.getState() });
  const order = (type: string, payload: object, x: number, y: number) => engine.commandBus.dispatch({ type, payload: { ...payload, targetX: x, targetY: y } });
  const cast = (spellId: string, x: number, y: number) => order('cast_spell', { spellId }, x, y);
  return { engine, map, hero, foe, state, order, cast };
}

describe('an aimed blink or swap that would come to nothing', () => {
  it.each([
    ['a blink onto a wall', 'steered_blink', 8, 5, SpellPipeline.NO_FOOTING],
    ['a blink over a chasm', 'steered_blink', 7, 7, SpellPipeline.NO_FOOTING],
    ['a blink out of range', 'steered_blink', 5 + 6, 4, 'Too far: Steered Blink reaches 5 tiles.'],
    ['a blink where the hero stands', 'steered_blink', 5, 5, SpellPipeline.STAYS_PUT],
    ['a blink paid in blood', 'blood_blink', 8, 5, SpellPipeline.NO_FOOTING],
    ['a swap with bare floor', 'switch', 6, 4, SpellPipeline.NO_ONE_TO_SWAP],
    ['a swap with oneself', 'switch', 5, 5, 'Switch needs a direction: aim it away from yourself.'],
    ['a swap out of range', 'switch', 5 + 9, 4, 'Too far: Switch reaches 8 tiles.'],
  ])('%s is refused with its reason, and spends nothing', (_, spellId, x, y, message) => {
    const { cast, state } = build();
    const before = state();
    expect(cast(spellId, x, y)).toMatchObject({ success: false, message });
    expect(state()).toEqual(before);
  });

  it.each([
    ['blink', 'steered_blink'],
    ['swap', 'switch'],
  ])('a %s at ground the hero sees, past a corner that bars the way, is refused for that, and spends nothing', (_, spellId) => {
    const { engine, map, foe, cast, state } = build();
    map.setTile(6, 3, TILES.WALL);
    if (spellId === 'switch') foe(6, 2);
    engine.updateFov();
    expect(engine.fov.isVisible(6, 2)).toBe(true);
    const before = state();
    expect(cast(spellId, 6, 2)).toMatchObject({ success: false, message: SpellPipeline.NO_CLEAR_WAY });
    expect(state()).toEqual(before);
  });

  it('spends neither the scroll nor the charge it was cast from', () => {
    const { hero, order, state } = build();
    const scroll = new ScrollItem({ id: 'scroll', name: 'Scroll of Blinking', spellId: 'steered_blink' });
    const wand = new WandItem({ id: 'wand', name: 'Wand of Switching', spellId: 'switch', charges: 3 });
    for (const item of [scroll, wand]) hero.inventory.primaryPack.addItem(item);
    const before = state();
    expect(order('read_scroll', { itemId: 'scroll' }, 8, 5)).toMatchObject({ success: false, message: SpellPipeline.NO_FOOTING });
    expect(order('zap_wand', { itemId: 'wand' }, 6, 4)).toMatchObject({ success: false, message: SpellPipeline.NO_ONE_TO_SWAP });
    expect(hero.inventory.findItemById('scroll')).toBeDefined();
    expect(wand.charges).toBe(3);
    expect(state()).toEqual(before);
  });

  it('is cast, and takes its turn, once it is aimed where it can work', () => {
    const { hero, foe, cast } = build();
    const { mana } = hero;
    expect(cast('steered_blink', 7, 4).success).toBe(true);
    expect(hero.position).toEqual({ x: 7, y: 4 });
    expect(hero.mana).toBeLessThan(mana);
    foe(5, 3);
    expect(cast('switch', 5, 3).success).toBe(true);
    expect(hero.position).toEqual({ x: 5, y: 3 });
  });
});

describe('ground the hero cannot see', () => {
  const contents: Array<[string, (b: ReturnType<typeof build>, x: number, y: number) => void]> = [
    ['floor', () => {}],
    ['rock', ({ map }, x, y) => map.setTile(x, y, TILES.WALL)],
    ['a chasm', ({ map }, x, y) => map.setTile(x, y, TILES.CHASM)],
    ['a creature', ({ foe }, x, y) => foe(x, y)],
    ['a sealed cell', ({ map }, x, y) => {
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) map.setTile(x + dx, y + dy, TILES.CHASM);
    }],
  ];

  it.each([
    ['behind a wall', 8, 9, 5],
    ['in the dark, past the hero’s sight', 2, 9, 3],
  ])('%s gets one answer, whatever is there', (_, fovRadius, x, y) => {
    for (const [what, put] of contents) {
      const b = build(fovRadius);
      put(b, x, y);
      const before = b.state();
      expect(b.cast('steered_blink', x, y).message, what).toBe(SpellPipeline.UNSEEN_LANDING);
      expect(b.cast('switch', x, y).message, what).toBe(SpellPipeline.NO_ONE_TO_SWAP);
      expect(b.state(), what).toEqual(before);
    }
  });
});

describe('a ground spell aimed where it can take no hold', () => {
  /** A rock column at x = 9 the hero sees the face of; with `solidBeyond`, rock on to x = 14, out of sight. */
  function walled(solidBeyond: boolean) {
    const built = build();
    built.map.setTile(8, 5, TILES.FLOOR);
    for (let y = 1; y < 11; y++) built.map.setTile(9, y, TILES.WALL);
    if (solidBeyond) for (let y = 1; y < 11; y++) for (let x = 10; x < 15; x++) built.map.setTile(x, y, TILES.WALL);
    built.engine.updateFov();
    return built;
  }

  it('is refused when every tile it covers is rock the hero knows, and spends nothing', () => {
    const { cast, state, engine } = walled(false);
    expect([4, 5, 6].every((y) => engine.fov.isExplored(9, y))).toBe(true);
    const before = state();
    expect(cast('cairn', 9, 5)).toMatchObject({ success: false, message: SpellPipeline.NO_GROUND, aimAgain: true });
    expect(state()).toEqual(before);
  });

  it('is refused over a chasm the hero sees, as over rock', () => {
    const { cast, state, map, engine } = build();
    for (let y = 4; y < 7; y++) map.setTile(7, y, TILES.CHASM);
    engine.updateFov();
    const before = state();
    expect(cast('cairn', 7, 5)).toMatchObject({ success: false, message: SpellPipeline.NO_GROUND });
    expect(state()).toEqual(before);
  });

  it('spends neither the scroll nor the charge it was cast from', () => {
    const { hero, order, state } = walled(false);
    const scroll = new ScrollItem({ id: 'scroll', name: 'Scroll of Cairns', spellId: 'cairn' });
    const wand = new WandItem({ id: 'wand', name: 'Wand of Cairns', spellId: 'cairn', charges: 3 });
    for (const item of [scroll, wand]) hero.inventory.primaryPack.addItem(item);
    const before = state();
    expect(order('read_scroll', { itemId: 'scroll' }, 9, 5)).toMatchObject({ success: false, message: SpellPipeline.NO_GROUND });
    expect(order('zap_wand', { itemId: 'wand' }, 9, 5)).toMatchObject({ success: false, message: SpellPipeline.NO_GROUND });
    expect(hero.inventory.findItemById('scroll')).toBeDefined();
    expect(wand.charges).toBe(3);
    expect(state()).toEqual(before);
  });

  it('is cast when its shape still covers open ground beside the rock it was aimed at', () => {
    const { cast } = walled(false);
    expect(cast('shroud', 9, 5)).toMatchObject({ success: true });
  });

  it('gets the same answer at rock out of sight as at open ground there', () => {
    for (const solid of [false, true]) {
      const { cast } = walled(solid);
      expect(cast('shroud', 12, 5)).toMatchObject({ success: true });
    }
  });

  it('is cast at a temporary wall it can strike', () => {
    const { cast, engine, map } = build();
    map.setTile(8, 5, TILES.FLOOR);
    for (let y = 1; y < 11; y++) if (y !== 5) map.setTile(9, y, TILES.WALL);
    expect(map.tempWalls.raise(map, 9, 5, { hp: 30, turns: 15, name: 'cairn' })).toBe(true);
    engine.updateFov();
    expect(cast('cairn', 9, 5)).toMatchObject({ success: true });
  });

  it('is cast at a creature the hero sees in the rock', () => {
    const { cast, engine, foe } = walled(false);
    foe(9, 5);
    engine.updateFov();
    expect(engine.fov.isVisible(9, 5)).toBe(true);
    expect(cast('cairn', 9, 5)).toMatchObject({ success: true });
  });
});

describe('a Wildfire caster', () => {
  const reap: SpellDefinition = {
    id: 'reap',
    name: 'Reap',
    school: 'Combat',
    manaCost: 5,
    element: 'arcane',
    range: 8,
    basePower: 10,
    areaOfEffect: 0,
    reflects: false,
    targetType: 'tile',
    targetingMode: 'target_entity',
    maxTargetHpPercent: 0.25,
    description: 'Reap',
    effects: [{ type: 'damage', amount: 30, element: 'arcane' }],
  };

  it('whose cast is refused hears nothing of Wildfire and draws no element', () => {
    const map = new GameMap(20, 12, TILES.FLOOR);
    const hero = new Player({ position: HERO, spellsKnown: ['reap'] });
    hero.perkModifiers.push({ id: 'test:wildfire', name: 'Wildfire', alignment: 'positive', category: 'blessed', randomSpellElement: true } as never);
    map.addEntity(hero);
    const engine = new GameEngine({ map, player: hero, floor: 1, manifest: { ...fixtureManifest, spells: [...FIXTURE_SPELLS, reap] } });
    hero.restoreMana(hero.maxMana);
    map.addEntity(new Monster({ id: 'foe', name: 'Foe', position: { x: 7, y: 5 }, stats: { hp: 50, maxHp: 50, attack: 1, defense: 0 } }));
    const draws = engine.prng.getState();
    const logged = engine.messages.length;
    const result = engine.commandBus.dispatch({ type: 'cast_spell', payload: { spellId: 'reap', targetX: 7, targetY: 5 } });
    expect(result).toMatchObject({ success: false, message: expect.stringContaining('too healthy to reap') });
    expect(engine.messages.slice(logged).some((m) => m.includes('Wildfire'))).toBe(false);
    expect(engine.prng.getState()).toEqual(draws);
  });
});
