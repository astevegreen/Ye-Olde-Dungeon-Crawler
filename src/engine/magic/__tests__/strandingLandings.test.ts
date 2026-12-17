import { describe, it, expect } from 'vitest';
import { fixtureManifest, FIXTURE_SPELLS } from '../../../../tests/fixtures/fixture-pack';
import { GameEngine } from '../../engine';
import { GameMap } from '../../grid/map';
import { getTileDefinition } from '../../grid/tile';
import { Player } from '../../entities/player';
import { Monster } from '../../entities/monster';
import type { Entity } from '../../entities/entity';
import { CastSpellAction } from '../../actions/spell-actions';
import { MovementAction } from '../../actions/movement';
import { Item } from '../../items/item';
import { ManaOverflowManager } from '../manaOverflow';
import { SpellPipeline } from '../spellPipeline';
import type { SpellDefinition } from '../types';
import type { Position } from '../../types';
import type { GameContentManifest } from '../../types/manifest';

/**
 * D2-1: the hero's own blink or swap never sets them down where no staircase can be walked to
 * (a rock in a chasm, a barred cage); one already cut off can still blink or swap their way out.
 */
const FLOOR = [
  '##################',
  '#<...............#',
  '#.....XXXXX......#',
  '#.....X...X......#',
  '#.....X...X......#',
  '#.....XXXXX......#',
  '#................#',
  '##################',
];
const SHORE = { x: 5, y: 3 };
const ROCK = { x: 8, y: 3 };
const onRock = (p: Position) => p.x >= 7 && p.x <= 9 && (p.y === 3 || p.y === 4);

/** The same floor with the rock a cage behind iron bars, as floor 22 has. */
const CAGE_FLOOR = FLOOR.map((row) => row.replaceAll('X', 'B'));

function build(at: Position, rows = FLOOR, manifest: GameContentManifest = fixtureManifest) {
  const types: Record<string, string> = { '#': 'wall', X: 'chasm', B: 'iron_bars', '<': 'stairs_up' };
  const map = new GameMap(rows[0].length, rows.length);
  rows.forEach((row, y) => [...row].forEach((ch, x) => map.setTile(x, y, getTileDefinition(types[ch] ?? 'floor'))));
  const hero = new Player({ position: at, spellsKnown: ['switch', 'steered_blink'] });
  map.addEntity(hero);
  const engine = new GameEngine({ map, player: hero, manifest });
  hero.restoreMana(hero.maxMana);
  const foe = (p: Position) => {
    const m = new Monster({ id: `foe_${p.x}_${p.y}`, name: 'Foe', position: p, stats: { hp: 50, maxHp: 50, attack: 1, defense: 0 } });
    map.addEntity(m);
    return m;
  };
  const cast = (id: string, p: Position) => new CastSpellAction(hero, id, p.x, p.y).perform(engine);
  /** Where 200 random teleports from `from` land. */
  const landings = (who: Entity, from: Position, range: number) =>
    Array.from({ length: 200 }, () => {
      map.moveEntity(who, from.x, from.y);
      expect(SpellPipeline.teleportEntity(engine, who, range)).toBe(true);
      return { x: who.x, y: who.y };
    });
  return { engine, map, hero, foe, cast, landings };
}

describe('a random teleport', () => {
  it.each([['across the floor', 0], ['of a few tiles', 6]])('%s never maroons the hero', (_, range) => {
    const { hero, landings } = build(SHORE);
    expect(landings(hero, SHORE, range).filter(onRock)).toEqual([]);
  });

  it('takes a marooned hero back to where the stairs are', () => {
    const { hero, landings } = build(ROCK);
    expect(landings(hero, ROCK, 6).filter(onRock)).toEqual([]);
  });

  it('still moves a marooned hero when every tile in range is as cut off', () => {
    const far = { x: 11, y: 1 };
    const { hero, landings } = build(far, ['#############', '#<.#####....#', '#############']);
    expect(landings(hero, far, 3).every((p) => p.x >= 8)).toBe(true);
  });

  it('leaves a hero with a way out where they stand when no tile in range has one: the cast is spent, nothing drawn', () => {
    const hop: SpellDefinition = {
      ...FIXTURE_SPELLS.find((s) => s.id === 'steered_blink')!,
      id: 'hop',
      manaCost: 1,
      targetType: 'self',
      targetingMode: 'self',
      effects: [{ type: 'teleport', range: 3, random: true }],
    };
    // The only tiles two or three off are the sealed ones.
    const at = { x: 1, y: 1 };
    const { engine, hero, cast } = build(at, ['######', '#<#..#', '######'], { ...fixtureManifest, spells: [...FIXTURE_SPELLS, hop] });
    hero.learnSpell('hop');
    const { mana, energy } = hero;
    const draws = engine.prng.getState();
    const result = cast('hop', at);
    expect(result.success).toBe(true);
    expect(result.cost).toBeGreaterThan(0);
    expect(hero.position).toEqual(at);
    expect(hero.mana).toBe(mana - 1);
    expect(hero.energy).toBeLessThan(energy);
    expect(engine.prng.getState()).toBe(draws);
  });

  it('lands anywhere on a floor with no staircase, and lands a monster anywhere', () => {
    const bare = build(SHORE, FLOOR.map((row) => row.replaceAll('<', '.')));
    expect(bare.landings(bare.hero, SHORE, 6).some(onRock)).toBe(true);
    const { foe, landings } = build({ x: 1, y: 1 });
    expect(landings(foe(SHORE), SHORE, 6).some(onRock)).toBe(true);
  });
});

describe('a blink or a swap the player aims', () => {
  it.each([
    ['a blink onto the rock', 'steered_blink', false],
    ['a blink beside a foe on the rock', 'steered_blink', true],
    ['a swap with a foe on the rock', 'switch', true],
  ])('%s is refused before anything is spent', (_, spellId, withFoe) => {
    const { hero, foe, cast } = build(SHORE);
    if (withFoe) foe(ROCK);
    const { mana, energy } = hero;
    expect(cast(spellId, ROCK)).toEqual({ success: false, cost: 0, message: SpellPipeline.WOULD_STRAND, aimAgain: true });
    expect(hero.position).toEqual(SHORE);
    expect([hero.mana, hero.energy]).toEqual([mana, energy]);
  });

  it('beside a foe puts the hero down where the stairs are, though a sealed cell is nearer', () => {
    // The foe at (4,1) has two neighbours: an ally to its left, and the sealed cell at (5,2).
    const { hero, foe, cast } = build({ x: 1, y: 1 }, ['#######', '#<...##', '#####.#', '#######']);
    foe({ x: 4, y: 1 });
    foe({ x: 3, y: 1 });
    expect(cast('steered_blink', { x: 4, y: 1 }).success).toBe(true);
    expect(hero.position).toEqual({ x: 2, y: 1 });
  });

  it('is allowed to a marooned hero, along the rock or off it', () => {
    const along = build(ROCK);
    expect(along.cast('steered_blink', { x: 9, y: 4 }).success).toBe(true);
    expect(along.hero.position).toEqual({ x: 9, y: 4 });
    const off = build(ROCK);
    off.foe(SHORE);
    expect(off.cast('switch', SHORE).success).toBe(true);
    expect(off.hero.position).toEqual(SHORE);
  });

  it('is allowed anywhere on a floor with no staircase', () => {
    const { hero, cast } = build(SHORE, FLOOR.map((row) => row.replaceAll('<', '.')));
    expect(cast('steered_blink', ROCK).success).toBe(true);
    expect(hero.position).toEqual(ROCK);
  });

  it('that would fail anyway says why, not that the ground is cut off', () => {
    const { cast } = build({ x: 1, y: 6 });
    expect(cast('steered_blink', { x: 9, y: 3 }).message).not.toBe(SpellPipeline.WOULD_STRAND);
  });
});

describe('a move the hero does not choose, beside a cage', () => {
  it("a Trickster's fling never lands in it", () => {
    const { engine, map, hero } = build(SHORE, CAGE_FLOOR);
    const ring = new Item({ id: 'ring', name: 'Ring', category: 'ring', slot: 'fingerLeft', weight: 1, bulk: 1, identified: true });
    ring.addModifier({ id: 'fling', name: 'Fling', alignment: 'chaotic', category: 'chaotic', blinkEverySteps: 1, blinkRange: [2, 4] });
    hero.inventory.paperdoll.equip(ring, 'fingerLeft');
    const landed = Array.from({ length: 200 }, () => {
      map.moveEntity(hero, SHORE.x - 1, SHORE.y);
      expect(new MovementAction(hero, 1, 0).perform(engine).success).toBe(true);
      return { x: hero.x, y: hero.y };
    });
    expect(landed.filter((p) => p.x === SHORE.x && p.y === SHORE.y)).toEqual([]);
    expect(landed.filter(onRock)).toEqual([]);
  });

  it('a surge that displaces the caster never lands them in it', () => {
    const displace = { kind: 'displace' as const, weight: 1, radius: 4, message: 'Displaced.', blockedMessage: 'Blocked.' };
    const tier = { minDebt: 1, label: 'Surge', color: '#fff', burstRadius: 1, burstDurationMs: 1, outcomes: [displace] };
    const { engine, map, hero } = build(SHORE, CAGE_FLOOR, { ...fixtureManifest, magic: { ...fixtureManifest.magic, overflow: { debtName: 'Debt', tiers: [tier] } } });
    const landed = Array.from({ length: 200 }, () => {
      map.moveEntity(hero, SHORE.x, SHORE.y);
      expect(ManaOverflowManager.evaluateOverflow(engine, hero, 5).message).toBe('Displaced.');
      return { x: hero.x, y: hero.y };
    });
    expect(landed.filter(onRock)).toEqual([]);
  });
});
