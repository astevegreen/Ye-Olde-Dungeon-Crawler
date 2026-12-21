import { describe, it, expect } from 'vitest';
import { fixtureManifest, FIXTURE_SPELLS } from '../../../../tests/fixtures/fixture-pack';
import { CastSpellAction } from '../../actions/spell-actions';
import { GameEngine } from '../../engine';
import { GameMap } from '../../grid/map';
import { TILES } from '../../grid/tile';
import { Player } from '../../entities/player';
import { Monster } from '../../entities/monster';
import { ScrollItem, WandItem } from '../../items/consumables';
import type { SpellDefinition } from '../types';

/**
 * A ray aimed at a creature it would not reach flew into the wall or faded short and still cost
 * the Seiðr and the turn (AI playtest rounds 1-4). The hero's is refused free, with the reason.
 */
const HERO = { x: 5, y: 5 };
const ray = (id: string, extra: Partial<SpellDefinition> = {}): SpellDefinition => ({
  id, name: id, school: 'Combat', manaCost: 3, element: 'arcane', range: 6, basePower: 8, areaOfEffect: 0, reflects: false,
  targetType: 'ray', targetingMode: 'ray', description: id, effects: [{ type: 'damage', amount: 8, element: 'arcane' }], ...extra,
});
const SPELLS = [
  ray('bolt'),
  ray('bouncer', { targetingMode: 'bounce_ray', range: 12 }),
  ray('hammer', { shape: 'outAndBack' }),
  ray('shock', { element: 'lightning', effects: [{ type: 'damage', amount: 8, element: 'lightning' }] }),
];

function build() {
  const map = new GameMap(30, 12, TILES.WALL);
  for (let y = 1; y < 11; y++) for (let x = 1; x < 29; x++) map.setTile(x, y, TILES.FLOOR);
  map.setTile(1, 1, TILES.STAIRS_UP);
  const hero = new Player({ position: HERO, spellsKnown: SPELLS.map((s) => s.id) });
  map.addEntity(hero);
  const engine = new GameEngine({ map, player: hero, floor: 1, fovRadius: 12, manifest: { ...fixtureManifest, spells: [...FIXTURE_SPELLS, ...SPELLS] } });
  hero.restoreMana(hero.maxMana);
  const foe = (x: number, y: number, name = 'Foe') => {
    const m = new Monster({ id: `foe_${x}_${y}`, name, position: { x, y }, stats: { hp: 50, maxHp: 50, attack: 1, defense: 0 } });
    map.addEntity(m);
    engine.updateFov();
    return m;
  };
  const state = () => ({ mana: hero.mana, energy: hero.energy, turn: engine.turnCount, draws: engine.prng.getState() });
  const order = (type: string, payload: object, x: number, y: number) => engine.commandBus.dispatch({ type, payload: { ...payload, targetX: x, targetY: y } });
  const cast = (spellId: string, x: number, y: number) => order('cast_spell', { spellId }, x, y);
  return { engine, map, hero, foe, state, order, cast };
}

/** Seen past, but solid to a flight. */
const FOUNTAIN = { ...TILES.WALL, type: 'fountain', name: 'Fountain', transparent: true };

const TOO_FAR = 'Too far: Foe is out of range.';
const NO_LINE = 'No clear line to Foe: something solid is in the way.';

describe('a ray that would not reach the creature it is aimed at', () => {
  it.each(['bolt', 'hammer'])('%s past its range is refused, and spends nothing', (spellId) => {
    const { foe, cast, state } = build();
    foe(HERO.x + 7, HERO.y);
    const before = state();
    expect(cast(spellId, HERO.x + 7, HERO.y)).toMatchObject({ success: false, message: TOO_FAR, aimAgain: true });
    expect(state()).toEqual(before);
  });

  it.each(['bolt', 'hammer', 'bouncer'])('%s is refused for a fountain first, though the foe is in sight', (spellId) => {
    const { map, engine, foe, cast, state } = build();
    map.setTile(7, 5, FOUNTAIN);
    foe(9, 5);
    expect(engine.fov.isVisible(9, 5)).toBe(true);
    const before = state();
    expect(cast(spellId, 9, 5)).toMatchObject({ success: false, message: NO_LINE, aimAgain: true });
    expect(state()).toEqual(before);
  });

  it('spends neither the scroll nor the charge, and leaves an unknown wand unknown', () => {
    const { hero, foe, order, state } = build();
    const scroll = new ScrollItem({ id: 'scroll', name: 'Scroll', spellId: 'bolt' });
    const wand = new WandItem({ id: 'wand', name: 'Wand', spellId: 'bolt', charges: 3 });
    wand.identified = false;
    for (const item of [scroll, wand]) hero.inventory.primaryPack.addItem(item);
    foe(HERO.x + 7, HERO.y);
    const before = state();
    expect(order('read_scroll', { itemId: 'scroll' }, HERO.x + 7, HERO.y)).toMatchObject({ success: false, message: TOO_FAR, aimAgain: true });
    expect(order('zap_wand', { itemId: 'wand' }, HERO.x + 7, HERO.y)).toMatchObject({ success: false, message: TOO_FAR, aimAgain: true });
    expect(hero.inventory.findItemById('scroll')).toBeDefined();
    expect([wand.charges, wand.identified]).toEqual([3, false]);
    expect(state()).toEqual(before);
  });
});

describe('a ray that is cast as before', () => {
  it.each(['bolt', 'hammer'])('%s, when another creature stands in its way', (spellId) => {
    const { foe, cast } = build();
    const near = foe(HERO.x + 3, HERO.y, 'Near');
    foe(HERO.x + 7, HERO.y);
    expect(cast(spellId, HERO.x + 7, HERO.y).success).toBe(true);
    expect(near.hp).toBeLessThan(50);
  });

  it('at an empty tile past its range, and at a wall', () => {
    const { cast, hero } = build();
    expect(cast('bolt', HERO.x + 9, HERO.y).success).toBe(true);
    hero.restoreMana(hero.maxMana);
    expect(cast('bolt', HERO.x, 0).success).toBe(true);
  });

  it('at a creature the hero cannot see, which it does not give away', () => {
    const { map, foe, cast, engine } = build();
    for (let y = 1; y < 11; y++) map.setTile(9, y, TILES.WALL);
    foe(11, 5);
    expect(engine.fov.isVisible(11, 5)).toBe(false);
    expect(cast('bolt', 11, 5).success).toBe(true);
  });

  it('at a creature behind a temporary wall, which it strikes', () => {
    const { map, foe, cast, engine } = build();
    foe(9, 5);
    expect(engine.fov.isVisible(9, 5)).toBe(true);
    expect(map.tempWalls.raise(map, 7, 5, { hp: 30, turns: 15, name: 'cairn' })).toBe(true);
    // The hero still sees over it until the next look around.
    expect(cast('bolt', 9, 5).success).toBe(true);
  });

  it('when it is lightning over water, which it shocks', () => {
    const { map, foe, cast } = build();
    map.setTile(8, 5, TILES.SHALLOW_WATER);
    foe(HERO.x + 7, HERO.y);
    expect(cast('shock', HERO.x + 7, HERO.y).success).toBe(true);
  });

  it('when it bounces and reaches its mark', () => {
    const { foe, cast } = build();
    const m = foe(HERO.x + 7, HERO.y);
    expect(cast('bouncer', m.x, m.y).success).toBe(true);
    expect(m.hp).toBeLessThan(50);
  });

  it("when a monster casts it: the refusal is the hero's alone", () => {
    const { engine, foe } = build();
    const caster = foe(HERO.x + 7, HERO.y);
    const result = new CastSpellAction(caster, 'bolt', HERO.x, HERO.y).perform(engine);
    expect(result).toMatchObject({ success: true });
    expect(result.cost).toBeGreaterThan(0);
  });
});
