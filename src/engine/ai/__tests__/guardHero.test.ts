import { describe, expect, it } from 'vitest';
import { GameEngine } from '../../engine';
import { GameMap } from '../../grid/map';
import { TILES } from '../../grid/tile';
import { Player } from '../../entities/player';
import { Monster } from '../../entities/monster';
import { MovementAction } from '../../actions/movement';
import { OpenDoorAction } from '../../actions/door';
import { WaitAction } from '../../actions/wait';
import { TrapInstance } from '../../dungeon/traps';
import type { Action } from '../../actions/action';
import { AllyStrategy, CompanionSkirmisherStrategy } from '../aiRegistry';
import { huntUnseenAction, stepTowardAction } from '../pursuit';

const stats = { hp: 10, maxHp: 10, attack: 1, defense: 0 };

function foeAt(id: string, x: number, y: number): Monster {
  return new Monster({ id, name: 'Foe', position: { x, y }, stats, aiType: 'melee' });
}

function allyAt(id: string, x: number, y: number): Monster {
  return new Monster({ id, name: 'Ally', position: { x, y }, stats, aiType: 'melee', faction: 'player' });
}

/** Walls in the eight tiles round (x, y). */
function sealIn(map: GameMap, x: number, y: number): void {
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (dx || dy) map.setTile(x + dx, y + dy, TILES.WALL);
}

/** A foe sealed in a walled cell at (4, 4), an ally beside the cell, the hero far off. */
function sealedFoe(): { engine: GameEngine; ally: Monster; map: GameMap } {
  const map = new GameMap(20, 12, TILES.FLOOR);
  sealIn(map, 4, 4);
  const hero = new Player({ id: 'hero', name: 'Hero', position: { x: 15, y: 8 } });
  const engine = new GameEngine({ map, player: hero });
  engine.addEntity(foeAt('foe', 4, 4));
  const ally = allyAt('ally', 7, 4);
  engine.addEntity(ally);
  return { engine, ally, map };
}

const step = (action: Action) => {
  expect(action).toBeInstanceOf(MovementAction);
  const move = action as MovementAction;
  return { dx: move.dx, dy: move.dy };
};

describe('the hero\'s side and a foe it cannot reach', () => {
  it.each([
    ['a friendly summon', new AllyStrategy()],
    ['a skirmisher companion', new CompanionSkirmisherStrategy()],
  ])('%s follows the hero rather than stand by the foe', (_, strategy) => {
    const { engine, ally } = sealedFoe();

    const action = strategy.decideAction(ally, engine);

    expect(step(action).dx).toBe(1);
  });

  it('goes for a farther foe it can reach when the nearest is walled off', () => {
    const { engine, ally } = sealedFoe();
    // Five tiles east of the ally, in the open: farther than the sealed foe (three west).
    engine.addEntity(foeAt('reachable', 12, 4));
    // The hero sits west, so a step east is toward the reachable foe, not the hero.
    engine.map.moveEntity(engine.player, 1, 10);

    const action = new AllyStrategy().decideAction(ally, engine);

    expect(step(action).dx).toBe(1);
    expect(ally.intent).toMatchObject({ type: 'attack', targetTile: { x: 12, y: 4 } });
  });

  it('walks a long way round to a foe within its seek radius in the open', () => {
    // A wall between ally and foe, open only far to the south: some 14 tiles round.
    const map = new GameMap(30, 30, TILES.FLOOR);
    for (let y = 0; y <= 20; y++) map.setTile(10, y, TILES.WALL);
    const hero = new Player({ id: 'hero', name: 'Hero', position: { x: 8, y: 2 } });
    const engine = new GameEngine({ map, player: hero });
    const ally = allyAt('ally', 8, 5);
    engine.addEntity(ally);
    engine.addEntity(foeAt('foe', 13, 5));

    const action = new AllyStrategy().decideAction(ally, engine);

    expect(step(action).dy).toBe(1);
    expect(ally.intent).toMatchObject({ type: 'attack', targetTile: { x: 13, y: 5 } });
  });
});

/**
 * A corridor along y = 2 with a loop round its middle through y = 9; the hero waits at the
 * corridor's east end, (24, 2). A creature at (16, 2) jams the corridor.
 */
function jammedCorridor(): { engine: GameEngine; hero: Player } {
  const map = new GameMap(32, 12, TILES.WALL);
  for (let x = 2; x <= 26; x++) map.setTile(x, 2, TILES.FLOOR);
  for (let y = 2; y <= 9; y++) {
    map.setTile(10, y, TILES.FLOOR);
    map.setTile(22, y, TILES.FLOOR);
  }
  for (let x = 10; x <= 22; x++) map.setTile(x, 9, TILES.FLOOR);
  const hero = new Player({ id: 'hero', name: 'Hero', position: { x: 24, y: 2 } });
  return { engine: new GameEngine({ map, player: hero }), hero };
}

const chebyshev = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

describe('an ally on its way', () => {
  it('opens a closed door between it and a foe', () => {
    const map = new GameMap(20, 7, TILES.WALL);
    for (let x = 1; x < 19; x++) map.setTile(x, 3, TILES.FLOOR);
    map.setTile(8, 3, TILES.DOOR_CLOSED);
    const hero = new Player({ id: 'hero', name: 'Hero', position: { x: 2, y: 3 } });
    const engine = new GameEngine({ map, player: hero });
    const ally = allyAt('ally', 7, 3);
    engine.addEntity(ally);
    engine.addEntity(foeAt('foe', 11, 3));

    const action = new AllyStrategy().decideAction(ally, engine);

    expect(action).toBeInstanceOf(OpenDoorAction);
    expect(action).toMatchObject({ x: 8, y: 3 });
  });

  it('steps round a trap the hero has revealed', () => {
    const map = GameMap.createBoxRoom(20, 7);
    map.addTrap(new TrapInstance({ id: 'pit', type: 'pit', x: 8, y: 3, damage: 50, revealed: true }));
    const hero = new Player({ id: 'hero', name: 'Hero', position: { x: 2, y: 3 } });
    const engine = new GameEngine({ map, player: hero });
    const ally = allyAt('ally', 7, 3);
    engine.addEntity(ally);
    engine.addEntity(foeAt('foe', 11, 3));

    const { dx, dy } = step(new AllyStrategy().decideAction(ally, engine));

    expect({ x: ally.x + dx, y: ally.y + dy }).not.toEqual({ x: 8, y: 3 });
  });

  it('waits when the hero is walled off and no foe is near', () => {
    const map = new GameMap(20, 12, TILES.FLOOR);
    sealIn(map, 15, 8);
    const hero = new Player({ id: 'hero', name: 'Hero', position: { x: 15, y: 8 } });
    const engine = new GameEngine({ map, player: hero });
    const ally = allyAt('ally', 3, 3);
    engine.addEntity(ally);

    expect(new AllyStrategy().decideAction(ally, engine)).toBeInstanceOf(WaitAction);
  });

  it('goes round a creature blocking the corridor to a hero more than 10 tiles off', () => {
    const { engine, hero } = jammedCorridor();
    engine.addEntity(allyAt('blocker', 16, 2));
    const ally = allyAt('ally', 4, 2);
    engine.addEntity(ally);
    const strategy = new AllyStrategy();

    for (let turn = 0; turn < 50 && chebyshev(ally, hero) > 2; turn++) {
      strategy.decideAction(ally, engine).perform(engine);
      engine.turnCount++;
    }

    expect(chebyshev(ally, hero)).toBeLessThanOrEqual(2);
  });

  it('a hostile hunter far off goes round the same jam', () => {
    const { engine, hero } = jammedCorridor();
    engine.addEntity(foeAt('blocker', 16, 2));
    const hunter = foeAt('hunter', 4, 2);
    engine.addEntity(hunter);

    for (let turn = 0; turn < 50 && chebyshev(hunter, hero) > 1; turn++) {
      stepTowardAction(engine, hunter, hero.position)?.perform(engine);
      engine.turnCount++;
    }

    expect(chebyshev(hunter, hero)).toBe(1);
  });

  it('a hunter that lost its target goes round the jam to where it last saw it', () => {
    const { engine } = jammedCorridor();
    engine.addEntity(foeAt('blocker', 16, 2));
    const hunter = foeAt('hunter', 4, 2);
    engine.addEntity(hunter);
    const lastSeen = { x: 24, y: 2 };
    hunter.pursuit = { ...lastSeen, searchTurns: 10 };

    let nearest = chebyshev(hunter, lastSeen);
    for (let turn = 0; turn < 50 && !hunter.pursuit.searching; turn++) {
      huntUnseenAction(engine, hunter).perform(engine);
      engine.turnCount++;
      nearest = Math.min(nearest, chebyshev(hunter, lastSeen));
    }

    expect(nearest).toBeLessThanOrEqual(1);
  });
});
