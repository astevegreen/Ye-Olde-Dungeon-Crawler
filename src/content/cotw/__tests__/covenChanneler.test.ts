import { describe, expect, it } from 'vitest';
import { GameEngine } from '../../../engine/engine';
import { GameMap } from '../../../engine/grid/map';
import { TILES } from '../../../engine/grid/tile';
import { Player } from '../../../engine/entities/player';
import { Monster } from '../../../engine/entities/monster';
import { MonsterAI } from '../../../engine/ai/behaviorTree';
import { MovementAction } from '../../../engine/actions/movement';
import { cotwManifest } from '../index';
import { COVEN_CHANNELER_STRATEGY } from '../prologue';

describe('the coven channeler', () => {
  it('keeps to the fountain when badly hurt: it holds its ground and never flees', () => {
    const player = new Player({ id: 'hero', position: { x: 8, y: 8 }, stats: { hp: 100, maxHp: 100, attack: 1, defense: 0 } });
    const engine = new GameEngine({ map: new GameMap(16, 16, TILES.FLOOR), player, manifest: cotwManifest });
    const warlock = new Monster({
      id: 'warlock',
      name: 'Warlock',
      position: { x: 5, y: 8 },
      stats: { hp: 1, maxHp: 20, attack: 6, defense: 0 },
      aiType: COVEN_CHANNELER_STRATEGY.id,
      aiState: 'hunting',
      fleeHealthPercent: 0.5,
    });
    engine.addEntity(warlock);

    expect(MonsterAI.decideAction(warlock, engine)).not.toBeInstanceOf(MovementAction);
    expect(warlock.aiState).not.toBe('fleeing');
  });
});
