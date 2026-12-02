import { describe, it, expect, vi } from 'vitest';
import { FIXTURE_SPELLS, fixtureManifest } from '../../../../tests/fixtures/fixture-pack';
import { GameEngine } from '../../engine';
import { GameMap } from '../../grid/map';
import { TILES } from '../../grid/tile';
import { Player } from '../../entities/player';
import { Monster } from '../../entities/monster';
import { SpellPipeline, type CastShaping } from '../spellPipeline';
import type { EffectPrimitive, SpellDefinition } from '../types';

/*
 * What a borrowed effect is worth (owner, 1 Dec, Y33 and Y34): it lands at its own strength,
 * whatever the slot's Power or a lending form adds to the cast's own effect; a lent chain on
 * a spell with no damage of its own leaps for 16, and a burst with no base power strikes the
 * ground for 10.
 */

const fixture = (id: string): SpellDefinition => {
  const found = FIXTURE_SPELLS.find((s) => s.id === id);
  if (!found) throw new Error(`no fixture spell ${id}`);
  return found;
};

const LEAP: EffectPrimitive = { type: 'chain', maxHops: 1, hopRange: 4, damageDecay: 0.5 };

/** A hit with no damage of its own: whatever hurts the second foe came from what it borrowed. */
const jolt = (basePower: number): SpellDefinition => ({ ...fixture('forge_bolt'), id: 'jolt', basePower, effects: [], lends: undefined });

function build() {
  const map = new GameMap(30, 30, TILES.FLOOR);
  const hero = new Player({ id: 'hero', name: 'Hero', position: { x: 10, y: 10 }, stats: { hp: 100, maxHp: 100, attack: 10, defense: 0 } });
  map.addEntity(hero);
  const engine = new GameEngine({ map, player: hero, manifest: fixtureManifest, seed: 7 });
  const foe = (id: string, x: number) => {
    const m = new Monster({ id, name: id, position: { x, y: 10 }, stats: { hp: 500, maxHp: 500, attack: 1, defense: 0 }, speed: 100 });
    map.addEntity(m);
    return m;
  };
  return { engine, hero, foe };
}

/** HP the lent leap takes off the foe beyond the one the spell struck. */
function leapDamage(spell: SpellDefinition, powerMultiplier: number): number {
  const { engine, hero, foe } = build();
  foe('struck', 13);
  const beyond = foe('beyond', 15);
  const shaping: CastShaping = { powerMultiplier, lends: { delivery: 'hit', effects: [LEAP] } };
  expect(SpellPipeline.executeSpell(engine, spell, hero, { x: 13, y: 10 }, undefined, 100, shaping).success).toBe(true);
  return beyond.maxHp - beyond.hp;
}

describe('borrowed effects at their own strength (Y33)', () => {
  it('neither the slot’s Power nor a lending form’s bonus reaches a borrowed leap', () => {
    const plain = leapDamage(jolt(0), 1);
    expect(plain).toBeGreaterThan(0);
    expect(leapDamage(jolt(0), 1.2)).toBe(plain);
    expect(leapDamage(jolt(0), 1.2 * 1.25)).toBe(plain);
  });

  it('a borrowed damage effect hits as hard as its own amount says', () => {
    const run = (powerMultiplier: number) => {
      const { engine, hero, foe } = build();
      const struck = foe('struck', 13);
      const shaping: CastShaping = { powerMultiplier, lends: { delivery: 'hit', effects: [{ type: 'damage', amount: 10, element: 'physical' }] } };
      SpellPipeline.executeSpell(engine, jolt(0), hero, { x: 13, y: 10 }, undefined, 100, shaping);
      return struck.maxHp - struck.hp;
    };
    expect(run(2)).toBe(run(1));
  });
});

describe('fallback powers (Y34)', () => {
  it('a lent leap on a spell with no damage of its own leaps for 16', () => {
    const fallback = leapDamage(jolt(0), 1);
    expect(leapDamage(jolt(16), 1)).toBe(fallback);
    expect(leapDamage(jolt(32), 1)).toBeGreaterThan(fallback);
  });

  it('a burst with no base power strikes the empty ground for 10', () => {
    const potencies = (basePower: number) => {
      const { engine, hero } = build();
      const reactions = vi.spyOn(engine.surfaces, 'triggerElementalReaction');
      SpellPipeline.executeSpell(engine, { ...fixture('flame_burst'), basePower }, hero, { x: 15, y: 10 });
      return new Set(reactions.mock.calls.map((call) => call[3]));
    };
    expect([...potencies(0)]).toEqual([10]);
    expect([...potencies(7)]).toEqual([7]);
  });
});
