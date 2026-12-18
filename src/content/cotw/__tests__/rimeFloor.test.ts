import { describe, it, expect } from 'vitest';
import { GameEngine } from '../../../engine/engine';
import { GameMap } from '../../../engine/grid/map';
import { TILES } from '../../../engine/grid/tile';
import { Player } from '../../../engine/entities/player';
import { Monster } from '../../../engine/entities/monster';
import { CastSpellAction } from '../../../engine/actions/spell-actions';
import { MovementAction } from '../../../engine/actions/movement';
import { cotwManifest } from '../index';
import { COTW_WAVE_ONE_SPELLS } from '../waveOneSpells';

/** Rime Floor's description promises a slide of 2 tiles and a stun on hitting a wall or a creature. */
describe('Rime Floor, cast and stepped on', () => {
  const stats = { hp: 100, maxHp: 100, attack: 0, defense: 0 };

  /** A hero who lays the patch at x 7..9, and a mover one step west of it, facing east. */
  function setup(mover: 'hero' | 'monster', beyond: 'floor' | 'wall' | 'door' | 'creature') {
    const map = new GameMap(20, 15, TILES.FLOOR);
    const hero = new Player({
      id: 'hero',
      name: 'Hero',
      position: { x: 3, y: 7 },
      stats: { hp: 100, maxHp: 100, attack: 10, defense: 5 },
      mana: 50,
      maxMana: 50,
      spellsKnown: ['rime_floor'],
    });
    map.addEntity(hero);
    const engine = new GameEngine({ map, player: hero, seed: 7, manifest: cotwManifest });
    expect(new CastSpellAction(hero, 'rime_floor', 8, 7).perform(engine).success).toBe(true);
    if (beyond === 'wall') map.setTile(9, 7, TILES.WALL);
    if (beyond === 'door') map.setTile(9, 7, TILES.DOOR_CLOSED);
    if (beyond === 'creature') engine.addEntity(new Monster({ id: 'blocker', name: 'Blocker', position: { x: 9, y: 7 }, stats }));
    let who: Player | Monster = hero;
    if (mover === 'monster') {
      who = new Monster({ id: 'slider', name: 'Slider', position: { x: 6, y: 7 }, stats });
      engine.addEntity(who);
    } else {
      map.moveEntity(hero, 6, 7);
    }
    return { engine, who };
  }

  it.each(['hero', 'monster'] as const)('a %s sliding on open floor is not stunned', (mover) => {
    const { engine, who } = setup(mover, 'floor');
    new MovementAction(who, 1, 0).perform(engine);
    expect(who.x).toBe(9);
    expect(who.statusManager.hasStatus('stunned')).toBe(false);
  });

  it.each([
    ['hero', 'wall'],
    ['hero', 'door'],
    ['hero', 'creature'],
    ['monster', 'wall'],
    ['monster', 'door'],
    ['monster', 'creature'],
  ] as const)('a %s sliding into a %s is stunned for one turn', (mover, beyond) => {
    const { engine, who } = setup(mover, beyond);
    new MovementAction(who, 1, 0).perform(engine);
    expect(who.x).toBe(8);
    expect(who.statusManager.hasStatus('stunned')).toBe(true);
    expect(who.statusManager.getStatus('stunned')?.duration).toBe(1);
  });

  it('its description names the slide and the stun', () => {
    const text = COTW_WAVE_ONE_SPELLS.find((s) => s.id === 'rime_floor')?.description ?? '';
    expect(text).toContain('slides 2 tiles');
    expect(text).toContain('Hitting a wall or another creature hurts and stuns them for a turn.');
  });
});
