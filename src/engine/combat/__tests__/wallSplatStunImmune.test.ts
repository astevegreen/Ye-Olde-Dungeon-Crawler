import { describe, expect, it } from 'vitest';
import { GameEngine } from '../../engine';
import { GameMap } from '../../grid/map';
import { TILES } from '../../grid/tile';
import { Player } from '../../entities/player';
import { Monster } from '../../entities/monster';
import { applyImpulse } from '../impulse';

function scene(): { engine: GameEngine; hero: Player; brute: Monster } {
  const map = new GameMap(10, 10, TILES.FLOOR);
  for (let y = 0; y < 10; y++) map.setTile(9, y, TILES.WALL);
  const hero = new Player({ id: 'hero', name: 'Hero', position: { x: 8, y: 5 }, stats: { hp: 50, maxHp: 50, attack: 5, defense: 0 } });
  const brute = new Monster({
    id: 'brute',
    name: 'Brute',
    position: { x: 7, y: 5 },
    stats: { hp: 30, maxHp: 30, attack: 6, defense: 0 },
    speed: 100,
    definitionId: 'brute',
    aiType: 'melee',
  });
  map.addEntity(hero);
  map.addEntity(brute);
  return { engine: new GameEngine({ map, player: hero }), hero, brute };
}

describe('a wall splat on a target that cannot be stunned', () => {
  it('neither says nor reports a stun that did not take (Stalwart)', () => {
    const { engine, hero, brute } = scene();
    hero.grantPerk({ id: 'stalwart_test', name: 'Stalwart', description: '', source: 'milestone', effects: { grantsStatusImmunities: ['stunned'] } });

    const result = applyImpulse(engine, brute, hero, 1, 0, 2);

    expect(result.wallSplat).toBe(true);
    expect(hero.statusManager.hasStatus('stunned')).toBe(false);
    expect(result.stunned).toBe(false);
    const splat = engine.messages.find((m) => m.includes('WALL SPLAT'));
    expect(splat).toBeDefined();
    expect(splat).not.toContain('stunned');
  });

  it('still stuns, and says so, a target that can be', () => {
    const { engine, hero, brute } = scene();

    const result = applyImpulse(engine, brute, hero, 1, 0, 2);

    expect(hero.statusManager.hasStatus('stunned')).toBe(true);
    expect(result.stunned).toBe(true);
    expect(engine.messages.find((m) => m.includes('WALL SPLAT'))).toContain('is stunned');
  });
});
