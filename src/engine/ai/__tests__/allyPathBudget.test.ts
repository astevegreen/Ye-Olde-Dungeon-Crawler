import { describe, it, expect, vi } from 'vitest';
import { GameEngine } from '../../engine';
import { GameMap } from '../../grid/map';
import { TILES } from '../../grid/tile';
import { Player } from '../../entities/player';
import { Monster } from '../../entities/monster';
import { MovementAction } from '../../actions/movement';
import { WaitAction } from '../../actions/wait';
import { AllyStrategy, seekSearchBudget } from '../aiRegistry';

const stats = { hp: 20, maxHp: 20, attack: 3, defense: 0 };
const strategy = new AllyStrategy();

/** A big open floor with the hero at (60, 60), an ally beside it, and a foe `foeDx` tiles to the ally's east. */
function build(foeDx: number) {
  const map = new GameMap(120, 120, TILES.FLOOR);
  const player = new Player({ id: 'hero', name: 'Hero', position: { x: 60, y: 60 } });
  const engine = new GameEngine({ map, player });
  const ally = new Monster({ id: 'ally', name: 'Ally', position: { x: 61, y: 60 }, stats, faction: 'player' });
  const foe = new Monster({ id: 'foe', name: 'Foe', position: { x: 61 + foeDx, y: 60 }, stats });
  engine.addEntity(ally);
  engine.addEntity(foe);
  return { engine, map, player, ally, foe };
}

/** Wall the foe in on all eight sides, so no path to it exists. */
function sealIn(map: GameMap, x: number, y: number) {
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (dx || dy) map.setTile(x + dx, y + dy, TILES.WALL);
}

describe('an ally\'s path search is capped', () => {
  it('a foe it cannot reach costs a bounded search, and the ally keeps with the hero', () => {
    const { engine, map, ally, foe } = build(4);
    sealIn(map, foe.x, foe.y);
    const looked = vi.spyOn(map, 'getTile');

    const action = strategy.decideAction(ally, engine);

    // Each tile the search visits looks at its eight neighbours; an uncapped search of this
    // 120x120 floor would look at some 100,000 tiles; the seek search is capped at a 37-tile square.
    expect(looked.mock.calls.length).toBeLessThanOrEqual(seekSearchBudget(6) * 12);
    expect(action).toBeInstanceOf(WaitAction);
  });

  it('a foe it can reach by a detour is still walked to', () => {
    const { engine, map, ally, foe } = build(4);
    // A wall across the way with its only gap 4 tiles north: a path of about 8 tiles, a detour a
    // normal fight has. (In open ground the cap reaches paths of about 10 tiles.)
    for (let y = 50; y <= 70; y++) if (y !== 56) map.setTile(foe.x - 2, y, TILES.WALL);
    const action = strategy.decideAction(ally, engine);
    expect(action).toBeInstanceOf(MovementAction);
    const move = action as MovementAction;
    expect(move.dy).toBeLessThan(0);
    expect(foe.isAlive()).toBe(true);
  });

  it.each([3, 12, 25])('an ally %i tiles from the hero on open floor still closes on it', (gap) => {
    const { engine, player, ally, foe } = build(8);
    engine.map.removeEntity(foe);
    engine.map.moveEntity(ally, player.x + gap, player.y);
    const action = strategy.decideAction(ally, engine);
    expect(action).toBeInstanceOf(MovementAction);
    expect((action as MovementAction).dx).toBeLessThan(0);
  });
});
