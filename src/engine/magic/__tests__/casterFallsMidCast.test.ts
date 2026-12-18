import { describe, it, expect } from 'vitest';
import { FIXTURE_SPELLS, fixtureManifest } from '../../../../tests/fixtures/fixture-pack';
import { GameEngine } from '../../engine';
import { GameMap } from '../../grid/map';
import { TILES } from '../../grid/tile';
import { Player } from '../../entities/player';
import { Monster } from '../../entities/monster';
import { TrapInstance } from '../../dungeon/traps';
import { SpellPipeline, type CastShaping } from '../spellPipeline';
import type { SpellDefinition } from '../types';

/**
 * A caster its own blink, teleport or swap kills where it lands (a pit) casts nothing more: the
 * spell's later effects and what its neighbours lent it stop with it.
 */

const LAY_WATER = { type: 'lay' as const, layer: 'surface' as const, kind: 'water', duration: 10 };
const LEND_HARM: CastShaping = { lends: { delivery: 'departure', effects: [{ type: 'damage', amount: 7, element: 'physical' }] } };
const base = (id: string) => FIXTURE_SPELLS.find((s) => s.id === id)!;
const spells: Record<string, SpellDefinition> = {
  blink: { ...base('steered_blink'), effects: [...base('steered_blink').effects, LAY_WATER] },
  swap: { ...base('switch'), effects: [...base('switch').effects, LAY_WATER] },
  teleport: { ...base('steered_blink'), targetType: 'self', targetingMode: 'self', effects: [{ type: 'teleport', range: 5, random: true }, LAY_WATER] },
};

function build(casterHp: number) {
  const map = new GameMap(20, 20, TILES.FLOOR);
  const hero = new Player({ id: 'hero', name: 'Hero', position: { x: 1, y: 1 }, stats: { hp: 100, maxHp: 100, attack: 10, defense: 0 } });
  map.addEntity(hero);
  const engine = new GameEngine({ map, player: hero, manifest: fixtureManifest });
  const monster = (id: string, x: number, y: number, hp: number) => {
    const m = new Monster({ id, name: id, position: { x, y }, stats: { hp, maxHp: 50, attack: 1, defense: 0 }, speed: 100, definitionId: 'raider', aiType: 'melee', xpValue: 1 });
    map.addEntity(m);
    return m;
  };
  const caster = monster('caster', 10, 10, casterHp);
  // A foe of the caster's beside the tile it leaves, for a lend delivered there.
  const bystander = monster('bystander', 9, 10, 50);
  bystander.isHostileTo = (e) => e === caster;
  for (let y = 0; y < 20; y++) for (let x = 0; x < 20; x++) {
    if ((x !== 10 || y !== 10) && !map.getEntityAt(x, y)) map.addTrap(new TrapInstance({ id: `pit_${x}_${y}`, type: 'pit', x, y }));
  }
  const wet = (x: number, y: number) => engine.surfaces.getCell(x, y)?.surface?.type === 'water';
  return { engine, map, caster, bystander, monster, wet };
}

describe('a caster killed where its own spell sets it down', () => {
  it.each([
    ['an aimed blink', 'blink'],
    ['a random teleport', 'teleport'],
  ])('%s stops there: no later effect, no lend', (_, key) => {
    const { engine, caster, bystander, wet } = build(5);
    SpellPipeline.executeSpell(engine, spells[key], caster, { x: 13, y: 12 }, undefined, 100, LEND_HARM);
    expect(caster.isAlive()).toBe(false);
    expect(wet(13, 12) || wet(10, 10) || wet(caster.x, caster.y)).toBe(false);
    expect(bystander.hp).toBe(50);
  });

  it('a swap stops there too', () => {
    const { engine, caster, bystander, monster, wet } = build(5);
    monster('other', 13, 12, 50);
    engine.map.addTrap(new TrapInstance({ id: 'pit_target', type: 'pit', x: 13, y: 12 }));
    SpellPipeline.executeSpell(engine, spells.swap, caster, { x: 13, y: 12 }, undefined, 100, LEND_HARM);
    expect(caster.isAlive()).toBe(false);
    expect(wet(13, 12)).toBe(false);
    expect(bystander.hp).toBe(50);
  });

  it('a caster that lives through the landing still casts the rest', () => {
    const { engine, caster, bystander, wet } = build(50);
    SpellPipeline.executeSpell(engine, spells.blink, caster, { x: 13, y: 12 }, undefined, 100, LEND_HARM);
    expect(caster.isAlive()).toBe(true);
    expect(wet(13, 12)).toBe(true);
    expect(bystander.hp).toBeLessThan(50);
  });

  it('a blink that kills its caster strikes no wall with the damage it never cast', () => {
    const { engine, map, caster } = build(5);
    const struck: SpellDefinition = { ...base('steered_blink'), areaOfEffect: 3, shape: 'square', effects: [...base('steered_blink').effects, { type: 'damage', amount: 10, element: 'physical' }] };
    map.removeTrapAt(13, 13);
    expect(map.tempWalls.raise(map, 13, 13, { hp: 30, turns: 15 })).toBe(true);
    SpellPipeline.executeSpell(engine, struck, caster, { x: 13, y: 12 }, undefined, 100);
    expect(caster.isAlive()).toBe(false);
    expect(map.tempWalls.has(13, 13)).toBe(true);
    expect(map.tempWalls.hpAt(13, 13)).toBe(30);
  });

  it('a caster dead before its delayed blast goes off still casts all of it', () => {
    const { engine, caster, wet } = build(5);
    caster.takeDamage(50);
    expect(caster.isAlive()).toBe(false);
    const rockslide = base('rockslide');
    SpellPipeline.executeSpell(engine, rockslide, caster, { x: 13, y: 12 }, undefined, 100, {}, { x: 10, y: 10 });
    expect(wet(13, 12)).toBe(true);
  });
});
