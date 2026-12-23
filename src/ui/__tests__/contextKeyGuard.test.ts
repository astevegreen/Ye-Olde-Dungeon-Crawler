import { describe, it, expect } from 'vitest';
import { GameEngine, GameMap, TILES, Player, Monster } from '../../engine';
import type { ContextAction } from '../console/consoleModel';
import { ContextKeyGuard } from '../console/contextKeyGuard';

function world() {
  const engine = new GameEngine({ map: new GameMap(8, 8, TILES.FLOOR), player: new Player({ id: 'hero', name: 'Hero', position: { x: 2, y: 2 } }) });
  const foe = new Monster({ id: 'rat', name: 'Rat', position: { x: 3, y: 2 }, stats: { hp: 3, maxHp: 3, attack: 1, defense: 0 } });
  engine.map.addEntity(foe);
  return { engine, foe };
}
const rest: ContextAction = { kind: 'rest', verb: 'Rest', icon: 'rest' };
const pickup: ContextAction = { kind: 'pickup', verb: 'Pick up', icon: 'loot' };
const slay = (foe: Monster) => () => foe.takeDamage(99);

// AI playtest round 1: a second F after a kill started a rest.
describe('the context key after a kill', () => {
  it('holds the one press that would rest straight after a kill, with a word, and rests on the next', () => {
    const { engine, foe } = world();
    const guard = new ContextKeyGuard();
    guard.attack(engine, 1, 0, slay(foe));
    expect(guard.hold(engine, rest)).toBe('The fight is over. Press again to rest.');
    expect(guard.hold(engine, rest)).toBeUndefined();
  });

  it.each([
    ['descend', 'The fight is over. Press again to go down the stairs.'],
    ['ascend', 'The fight is over. Press again to go up the stairs.'],
  ] as const)('holds a press that would %s as the foe falls (AI playtest round 12)', (kind, line) => {
    const { engine, foe } = world();
    const guard = new ContextKeyGuard();
    guard.attack(engine, 1, 0, slay(foe));
    const stairs: ContextAction = { kind, verb: 'Stairs', icon: 'stairs' } as ContextAction;
    expect(guard.hold(engine, stairs)).toBe(line);
    expect(guard.hold(engine, stairs)).toBeUndefined();
  });

  it('holds no other action, nothing after a blow that killed no one, and nothing once a turn has passed', () => {
    const { engine, foe } = world();
    const guard = new ContextKeyGuard();
    guard.attack(engine, 1, 0, slay(foe));
    expect(guard.hold(engine, pickup)).toBeUndefined();
    const { engine: other, foe: tough } = world();
    guard.attack(other, 1, 0, () => tough.takeDamage(1));
    expect(guard.hold(other, rest)).toBeUndefined();
    guard.attack(engine, 1, 0, () => {}); // at a foe already fallen
    expect(guard.hold(engine, rest)).toBeUndefined();
    const { engine: third, foe: next } = world();
    guard.attack(third, 1, 0, slay(next));
    third.turnCount += 1;
    expect(guard.hold(third, rest)).toBeUndefined();
  });

  it('holds nothing in another engine: a load or a new run since the kill', () => {
    const { engine, foe } = world();
    const guard = new ContextKeyGuard();
    guard.attack(engine, 1, 0, slay(foe));
    expect(guard.hold(world().engine, rest)).toBeUndefined();
  });
});
