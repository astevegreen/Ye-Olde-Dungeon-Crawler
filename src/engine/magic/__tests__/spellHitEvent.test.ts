import { describe, it, expect } from 'vitest';
import { FIXTURE_SPELLS, fixtureManifest } from '../../../../tests/fixtures/fixture-pack';
import { GameEngine } from '../../engine';
import { GameMap } from '../../grid/map';
import { TILES } from '../../grid/tile';
import { Player } from '../../entities/player';
import { Monster } from '../../entities/monster';
import { SpellPipeline } from '../spellPipeline';
import { isGameEvent, type GameEvent } from '../../events';
import type { SpellDefinition } from '../types';

/**
 * Each creature a spell hurts gets a `spell_hit` event, as a melee blow gets `damage_dealt`, so
 * presentation can show the number for a monster it never saw before the hit. A separate
 * type: `damage_dealt` also plays the melee blow's sound and swing.
 */

const base = (id: string) => FIXTURE_SPELLS.find((s) => s.id === id)!;

function build() {
  const map = new GameMap(20, 20, TILES.FLOOR);
  const hero = new Player({ id: 'hero', name: 'Hero', position: { x: 5, y: 5 }, stats: { hp: 100, maxHp: 100, attack: 10, defense: 0 } });
  map.addEntity(hero);
  const engine = new GameEngine({ map, player: hero, manifest: fixtureManifest, seed: 3 });
  const events: GameEvent[] = [];
  engine.onGameEvent = (e) => void events.push(e);
  const foe = (id: string, x: number, y: number, hp = 50) => {
    const m = new Monster({ id, name: id, position: { x, y }, stats: { hp, maxHp: 50, attack: 1, defense: 0 }, speed: 100 });
    map.addEntity(m);
    return m;
  };
  const hits = () => events.filter((e) => isGameEvent(e, 'spell_hit'));
  return { engine, hero, foe, events, hits };
}

describe('a spell hit emits spell_hit', () => {
  it('names the caster, the creature, what it took and whether it died', () => {
    const { engine, hero, foe, events, hits } = build();
    const a = foe('a', 8, 5);
    SpellPipeline.executeSpell(engine, base('flame_burst'), hero, { x: 8, y: 5 });
    const [hit] = hits();
    expect(hit).toMatchObject({ actorId: 'hero', targetId: 'a', amount: a.maxHp - a.hp, killed: false, element: 'fire' });
    expect(hit.amount).toBeGreaterThan(0);
    expect(events.some((e) => e.type === 'damage_dealt')).toBe(false);
  });

  it('reports a kill', () => {
    const { engine, hero, foe, hits } = build();
    foe('a', 8, 5, 1);
    SpellPipeline.executeSpell(engine, base('flame_burst'), hero, { x: 8, y: 5 });
    expect(hits()).toMatchObject([{ targetId: 'a', amount: 1, killed: true }]);
  });

  it('one for each creature a chain hop strikes', () => {
    const { engine, hero, foe, hits } = build();
    foe('a', 8, 5);
    const b = foe('b', 10, 5);
    const chained: SpellDefinition = { ...base('storm_burst'), areaOfEffect: 0, effects: [...base('storm_burst').effects, { type: 'chain', maxHops: 1, hopRange: 4, damageDecay: 0.5 }] };
    SpellPipeline.executeSpell(engine, chained, hero, { x: 8, y: 5 });
    expect(hits().map((h) => h.targetId)).toEqual(['a', 'b']);
    expect(hits()[1].amount).toBe(b.maxHp - b.hp);
  });

  it.each(['immune', 'absorbing'] as const)('none for a creature %s to it, struck or reached by a chain hop', (affinity) => {
    const { engine, hero, foe, hits } = build();
    foe('a', 8, 5);
    const b = foe('b', 10, 5);
    b.elementalResistances = { lightning: affinity };
    const chained: SpellDefinition = { ...base('storm_burst'), areaOfEffect: 0, effects: [...base('storm_burst').effects, { type: 'chain', maxHops: 1, hopRange: 4, damageDecay: 0.5 }] };
    SpellPipeline.executeSpell(engine, chained, hero, { x: 8, y: 5 });
    expect(hits().map((h) => h.targetId)).toEqual(['a']);
  });

  it('none for a creature that absorbs the first hit', () => {
    const { engine, hero, foe, hits } = build();
    const a = foe('a', 8, 5);
    a.elementalResistances = { fire: 'absorbing' };
    SpellPipeline.executeSpell(engine, base('flame_burst'), hero, { x: 8, y: 5 });
    expect(hits()).toEqual([]);
  });

  it('none for a creature immune to it', () => {
    const { engine, hero, foe, hits } = build();
    const a = foe('a', 8, 5);
    a.elementalResistances = { fire: 'immune' };
    SpellPipeline.executeSpell(engine, base('flame_burst'), hero, { x: 8, y: 5 });
    expect(hits()).toEqual([]);
  });
});
