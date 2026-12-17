import { describe, it, expect } from 'vitest';
import { GameEngine } from '../../engine';
import { GameMap } from '../../grid/map';
import { TILES } from '../../grid/tile';
import { Player } from '../../entities/player';
import { Monster } from '../../entities/monster';
import { CastSpellAction } from '../../actions/spell-actions';
import { useTestSpells } from '../../__fixtures__/testHelpers';

describe('ray spell impact message', () => {
  useTestSpells([
    { id: 'magic_arrow', name: 'Magic Arrow', school: 'Combat', manaCost: 3, element: 'arcane', range: 6, basePower: 8, areaOfEffect: 0, reflects: false, targetType: 'ray', targetingMode: 'ray', description: '', effects: [{ type: 'damage', amount: 8, element: 'arcane' }] },
    { id: 'bouncing_arrow', name: 'Bouncing Arrow', school: 'Combat', manaCost: 3, element: 'arcane', range: 12, basePower: 8, areaOfEffect: 0, reflects: true, targetType: 'ray', targetingMode: 'bounce_ray', description: '', effects: [{ type: 'damage', amount: 8, element: 'arcane' }] },
  ]);

  function castAt(map: GameMap, x: number, y: number, spellId = 'magic_arrow', log: string[] = []): string {
    const player = new Player({ id: 'p1', name: 'Sven', position: { x: 2, y: 2 }, stats: { hp: 50, maxHp: 50, attack: 10, defense: 5 } });
    player.mana = 50;
    player.maxMana = 50;
    const engine = new GameEngine({ map, player });
    const message = engine.handlePlayerAction(new CastSpellAction(player, spellId, x, y)).message ?? '';
    log.push(...engine.messages);
    return message;
  }

  it('says a wall was struck only when the ray met one', () => {
    const map = new GameMap(20, 20, TILES.FLOOR);
    map.setTile(5, 2, TILES.WALL);
    expect(castAt(map, 8, 2)).toContain('impacting a wall');
  });

  it('does not call an empty full-range flight a wall', () => {
    const map = new GameMap(20, 20, TILES.FLOOR);
    const message = castAt(map, 2, 10);
    expect(message).not.toContain('wall');
    expect(message).toContain('strikes nothing');
  });

  it('counts the bounces of a ray that turned off a wall', () => {
    const map = new GameMap(20, 20, TILES.FLOOR);
    map.setTile(5, 2, TILES.WALL);
    expect(castAt(map, 8, 2, 'bouncing_arrow')).toMatch(/ after (1 bounce|\d+ bounces)\.$/);

    // Back past the caster, onto a foe behind.
    map.addEntity(new Monster({ id: 'rat', name: 'Rat', position: { x: 1, y: 2 }, stats: { hp: 50, maxHp: 50, attack: 1, defense: 0 } }));
    const log: string[] = [];
    expect(castAt(map, 8, 2, 'bouncing_arrow', log)).toBe('Sven casts Bouncing Arrow at Rat.');
    expect(log).toContain("Sven's Bouncing Arrow ricochets after 1 bounce!");
  });
});
