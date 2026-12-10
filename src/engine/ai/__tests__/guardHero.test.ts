import { describe, expect, it } from 'vitest';
import { GameEngine } from '../../engine';
import { GameMap } from '../../grid/map';
import { TILES } from '../../grid/tile';
import { Player } from '../../entities/player';
import { Monster } from '../../entities/monster';
import { MovementAction } from '../../actions/movement';
import { AllyStrategy, CompanionSkirmisherStrategy } from '../aiRegistry';

/** A foe sealed in a walled cell at (4, 4), an ally beside the cell, the hero far off. */
function sealedFoe(): { engine: GameEngine; ally: Monster } {
  const map = new GameMap(20, 12, TILES.FLOOR);
  for (let y = 3; y <= 5; y++) {
    for (let x = 3; x <= 5; x++) {
      if (x !== 4 || y !== 4) map.setTile(x, y, TILES.WALL);
    }
  }
  const hero = new Player({ id: 'hero', name: 'Hero', position: { x: 15, y: 8 } });
  const engine = new GameEngine({ map, player: hero });
  const foe = new Monster({ id: 'foe', name: 'Foe', position: { x: 4, y: 4 }, stats: { hp: 10, maxHp: 10, attack: 1, defense: 0 }, aiType: 'melee' });
  const ally = new Monster({ id: 'ally', name: 'Ally', position: { x: 7, y: 4 }, stats: { hp: 10, maxHp: 10, attack: 1, defense: 0 }, aiType: 'melee', faction: 'player' });
  engine.addEntity(foe);
  engine.addEntity(ally);
  return { engine, ally };
}

describe('the hero\'s side and a foe it cannot reach', () => {
  it.each([
    ['a friendly summon', new AllyStrategy()],
    ['a skirmisher companion', new CompanionSkirmisherStrategy()],
  ])('%s follows the hero rather than stand by the foe', (_, strategy) => {
    const { engine, ally } = sealedFoe();

    const action = strategy.decideAction(ally, engine);

    expect(action).toBeInstanceOf(MovementAction);
    expect((action as MovementAction).dx).toBe(1);
  });
});
