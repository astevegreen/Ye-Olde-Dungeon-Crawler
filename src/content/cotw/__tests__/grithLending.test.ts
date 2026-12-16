import { describe, expect, it } from 'vitest';
import { GameEngine } from '../../../engine/engine';
import { GameMap } from '../../../engine/grid/map';
import { TILES } from '../../../engine/grid/tile';
import { Player } from '../../../engine/entities/player';
import { Monster } from '../../../engine/entities/monster';
import { CastSpellAction } from '../../../engine/actions/spell-actions';
import { WaitAction } from '../../../engine/actions/wait';
import { TrapInstance } from '../../../engine/dungeon/traps';
import { cotwManifest } from '../index';
import { COTW_GRIMOIRES } from '../grimoires';
import { COTW_ESSENCE_BY_ELEMENT } from '../items/essences';

/**
 * Grið's peace ends at any wound, so no slot may make the spell wound the foe it spares, nor move
 * it into harm (owner, 16 Dec): beside any spell of the pack, doubled or not, and forged with any
 * element an older save may carry.
 */
interface Setup {
  neighbour?: string;
  doubled?: boolean;
  forged?: string;
  /** What lies around the foe; open ground unless set. */
  ground?: (engine: GameEngine, foe: Monster) => void;
}

/** The hero's row with Grið in the middle, and a foe in open ground three tiles off. */
function setup({ neighbour, doubled, forged }: Setup) {
  const hero = new Player({
    id: 'hero',
    name: 'Hero',
    position: { x: 8, y: 10 },
    stats: { hp: 100, maxHp: 100, attack: 5, defense: 5 },
    mana: 100,
    maxMana: 100,
    spellsKnown: neighbour ? ['grith', neighbour] : ['grith'],
    grimoireSystem: COTW_GRIMOIRES,
  });
  const state = hero.grimoireState!;
  state.opened = ['mani'];
  state.statPicks = [];
  state.placements = [{ grimoireId: 'mani', x: 0, y: 0, spellId: 'grith' }];
  if (neighbour) state.placements.push({ grimoireId: 'mani', x: 1, y: 0, spellId: neighbour });
  if (doubled) state.doubledSlots.push({ grimoireId: 'mani', x: 1, y: 0 });
  if (forged) state.forged.push({ spellId: 'grith', element: forged });
  const engine = new GameEngine({ map: new GameMap(24, 20, TILES.FLOOR), player: hero, floor: 1, seed: 3, manifest: cotwManifest });
  const foe = new Monster({ id: 'foe', name: 'Foe', position: { x: 11, y: 10 }, stats: { hp: 60, maxHp: 60, attack: 0, defense: 0 }, speed: 100 });
  foe.aiState = 'hunting';
  engine.addEntity(foe);
  return { engine, hero, foe };
}

const lendNames = (s: Setup) =>
  setup(s)
    .engine.diagnostics.resolvedCasts()
    .find((c) => c.spellId === 'grith')!
    .lends.map((l) => l.name);

/** Casts Grið at the foe, then waits `turns`, and says whether the peace held and what the foe lost. */
function castAndWait(s: Setup, turns = 4) {
  const { engine, hero, foe } = setup(s);
  s.ground?.(engine, foe);
  expect(engine.handlePlayerAction(new CastSpellAction(hero, 'grith', 11, 10)).success).toBe(true);
  for (let i = 0; i < turns; i++) engine.handlePlayerAction(new WaitAction(hero));
  return { peace: foe.statusManager.hasStatus('pacified'), lost: foe.maxHp - foe.hp };
}

const KEPT = { peace: true, lost: 0 };
const NEIGHBOURS = cotwManifest.spells!.map((s) => s.id).filter((id) => id !== 'grith');
const ELEMENTS = Object.keys(COTW_ESSENCE_BY_ELEMENT).filter((e) => e !== 'healing');

/** Every tile up to 4 off the foe but its own and the hero's: wherever a push, pull or blink could put it. */
function around(engine: GameEngine, foe: Monster): Array<{ x: number; y: number }> {
  const out: Array<{ x: number; y: number }> = [];
  for (let y = foe.y - 4; y <= foe.y + 4; y++) for (let x = foe.x - 4; x <= foe.x + 4; x++) if (!engine.map.getEntityAt(x, y)) out.push({ x, y });
  return out;
}

const GROUNDS: Array<[string, NonNullable<Setup['ground']>]> = [
  ['a wall behind the foe', (engine, foe) => engine.map.setTile(foe.x + 1, foe.y, TILES.WALL)],
  ['traps about the foe', (engine, foe) => around(engine, foe).forEach((p, i) => engine.map.addTrap(new TrapInstance({ id: `t${i}`, type: 'pit', ...p })))],
  ['burning ground about the foe', (engine, foe) => around(engine, foe).forEach((p) => engine.surfaces.laySurface(engine, p.x, p.y, 'fire', 20))],
];
const MOVERS = ['rockfall', 'call_the_pack', 'raise_cairn', 'loki_switch', 'phase_door'];

describe('Grið keeps its peace wherever it is placed', () => {
  it.each(NEIGHBOURS)('beside %s', (neighbour) => {
    expect(castAndWait({ neighbour })).toEqual(KEPT);
    expect(castAndWait({ neighbour, doubled: true })).toEqual(KEPT);
  });

  it.each(ELEMENTS)('forged with %s', (forged) => {
    expect(castAndWait({ forged })).toEqual(KEPT);
  });

  describe.each(GROUNDS)('with %s', (_ground, ground) => {
    it.each(MOVERS)('beside %s', (neighbour) => {
      expect(castAndWait({ neighbour, ground })).toEqual(KEPT);
      expect(castAndWait({ neighbour, doubled: true, ground })).toEqual(KEPT);
    });

    it('forged with physical', () => {
      expect(castAndWait({ forged: 'physical', ground })).toEqual(KEPT);
    });
  });

  it.each(['burning', 'poison'])('does not hold a foe already under %s: its next tick wakes it', (type) => {
    const { engine, hero, foe } = setup({});
    foe.statusManager.applyStatus({ type, duration: 5 });
    engine.handlePlayerAction(new CastSpellAction(hero, 'grith', 11, 10));
    engine.handlePlayerAction(new WaitAction(hero));

    expect(foe.hp).toBeLessThan(foe.maxHp);
    expect(foe.statusManager.hasStatus('pacified')).toBe(false);
    expect(engine.messages.filter((m) => m === 'Foe takes up arms again!')).toHaveLength(1);
  });

  it('is not said to borrow what would wound or move the foe, and still borrows the rest', () => {
    for (const neighbour of ['firebolt', 'mire', ...MOVERS]) {
      expect(lendNames({ neighbour }), neighbour).toEqual([]);
      expect(lendNames({ neighbour, doubled: true }), neighbour).toEqual([]);
    }
    for (const forged of ['fire', 'poison', 'physical']) expect(lendNames({ forged }), forged).toEqual([]);
    expect(lendNames({ neighbour: 'cold_ray' })).toEqual(['Chill']);
    expect(lendNames({ neighbour: 'hammer_throw' })).toEqual(['Leaping']);
  });
});
