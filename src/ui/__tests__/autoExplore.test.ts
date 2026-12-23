import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { GameEngine, GameMap, TILES, TrapInstance, Player, Monster, Item } from '../../engine';
import { NavigationController } from '../navigation';
import { AutoExplorer, nearestFrontier } from '../autoExplore';

// Auto-explore (owner, 19 Dec 2026, AI playtest round 1's question 5): a key that walks to the
// nearest unexplored ground and stops when a monster comes into sight.

/** A corridor of floor along y = 5 from x = 1 to x = 28, walled in; the hero at its west end. */
function corridor(sight = 4): GameEngine {
  const map = new GameMap(30, 11, TILES.WALL);
  for (let x = 1; x <= 28; x++) map.setTile(x, 5, TILES.FLOOR);
  const player = new Player({ id: 'hero', name: 'Hero', position: { x: 1, y: 5 }, stats: { hp: 50, maxHp: 50, attack: 1, defense: 1 } });
  const engine = new GameEngine({ map, player, fovRadius: sight });
  engine.fov.update(engine.map, player.x, player.y, sight);
  return engine;
}

/** Runs the timers, refreshing sight after every step, as the game's own turn does. */
function walk(engine: GameEngine, ms: number, sight = 4): void {
  for (let t = 0; t < ms; t += 10) {
    vi.advanceTimersByTime(10);
    engine.fov.update(engine.map, engine.player.x, engine.player.y, sight);
  }
}

describe('nearestFrontier', () => {
  it('picks the nearest reachable tile beside unexplored ground', () => {
    const engine = corridor();
    // Sight 4 from x = 1 leaves the walls beside x = 5 unseen: x = 4 is the edge of what is known.
    expect(nearestFrontier(engine)).toEqual({ x: 4, y: 5 });
  });

  it('skips tiles already walked to, and is null once everything reachable is seen', () => {
    const engine = corridor();
    expect(nearestFrontier(engine, new Set(['4,5']))).toEqual({ x: 5, y: 5 });
    engine.fov.update(engine.map, 14, 5, 40);
    expect(nearestFrontier(engine)).toBeNull();
  });
});

describe('AutoExplorer', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('window', { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('walks on, leg after leg, until nothing reachable is left unseen, and says so', () => {
    const engine = corridor();
    const logs = engine.messages;
    let done = 0;
    const explorer = new AutoExplorer(engine, new NavigationController(engine));
    explorer.start({ onDone: () => done++ });
    walk(engine, 5000);

    expect(engine.player.x).toBeGreaterThanOrEqual(24);
    expect(explorer.active).toBe(false);
    expect(done).toBe(1);
    expect(logs.at(-1)).toBe('Nothing you can reach is left unexplored here.');
  });

  it('stops when a monster comes into view, with the walk saying why', () => {
    const engine = corridor();
    engine.map.addEntity(new Monster({ id: 'orc', name: 'Orc', position: { x: 14, y: 5 }, stats: { hp: 5, maxHp: 5, attack: 1, defense: 0 } }));
    const explorer = new AutoExplorer(engine, new NavigationController(engine));
    explorer.start();
    walk(engine, 5000);

    expect(explorer.active).toBe(false);
    expect(engine.player.x).toBeLessThan(14);
    expect(Math.abs(engine.player.x - 14)).toBeGreaterThan(1);
  });

  /** An orc that stays put in the state given, whatever the turns do. */
  function still(engine: GameEngine, x: number, y: number, aiState: 'fleeing' | 'hunting'): Monster {
    const orc = new Monster({ id: 'orc', name: 'Orc', position: { x, y }, aiState, stats: { hp: 500, maxHp: 500, attack: 0, defense: 0 } });
    orc.takeTurn = (() => null) as never;
    engine.map.addEntity(orc);
    engine.fov.update(engine.map, engine.player.x, engine.player.y, 5);
    return orc;
  }

  it('goes on past a fleeing foe, to the end, though a click would be one step', () => {
    const { engine, explorer, steps } = hall([]);
    still(engine, 3, 2, 'fleeing');
    explorer.start();
    walk(engine, 8000, 5);
    expect(engine.messages.at(-1)).toBe('Nothing you can reach is left unexplored here.');
    expect(engine.messages.join()).not.toMatch(/One step at a time|comes into view|in sight/);
    expect(Math.max(...steps().map(([x]) => x))).toBeGreaterThan(8);
    expect(engine.fov.isExplored(16, 5)).toBe(true);
  });

  it('stops when the fleeing foe turns, and says that, not that it came into view', () => {
    const { engine, explorer } = hall([]);
    const orc = still(engine, 3, 2, 'fleeing');
    explorer.start();
    walk(engine, 80, 5);
    expect(explorer.active).toBe(true);
    orc.aiState = 'hunting';
    walk(engine, 200, 5);
    expect(explorer.active).toBe(false);
    expect(engine.messages.at(-1)).toBe('Path interrupted! An Orc turns on you!');
  });

  it('neither strikes a fleeing foe that steps onto the ground it walks to, nor counts that ground as reached', () => {
    const engine = corridor();
    const explorer = new AutoExplorer(engine, new NavigationController(engine));
    explorer.start(); // to x = 4
    walk(engine, 80);
    const orc = still(engine, engine.player.x + 1, 5, 'fleeing');
    walk(engine, 1000);
    expect(orc.hp).toBe(500);
    expect(explorer.active).toBe(false);
    expect(engine.messages.at(-1)).toBe('Orc is in the way.');
    const { x } = engine.player;
    engine.map.removeEntity(orc);
    explorer.start();
    walk(engine, 5000);
    expect(engine.player.x).toBeGreaterThan(x + 3);
  });

  it('will not set out with a monster already in sight', () => {
    const engine = corridor();
    engine.map.addEntity(new Monster({ id: 'orc', name: 'Orc', position: { x: 3, y: 5 }, stats: { hp: 5, maxHp: 5, attack: 1, defense: 0 } }));
    engine.fov.update(engine.map, 1, 5, 4);
    const logs = engine.messages;
    const explorer = new AutoExplorer(engine, new NavigationController(engine));
    explorer.start();
    walk(engine, 200);

    expect(engine.player.x).toBe(1);
    expect(logs).toContain('Not while an Orc is in sight.');
  });

  it('stop() ends it at once, the walk too', () => {
    const engine = corridor();
    const nav = new NavigationController(engine);
    const explorer = new AutoExplorer(engine, nav);
    explorer.start();
    walk(engine, 25);
    explorer.stop();
    const at = engine.player.x;
    walk(engine, 500);

    expect(explorer.active).toBe(false);
    expect(nav.isNavigating).toBe(false);
    expect(engine.player.x).toBe(at);
  });

  const thing = (id: string, category: 'currency' | 'armor', extra: { junk?: boolean; weight?: number } = {}): Item => {
    const item = new Item({ id, name: id, category, weight: extra.weight ?? 10, bulk: 10, identified: true } as ConstructorParameters<typeof Item>[0]);
    if (extra.junk) item.junk = true;
    return item;
  };

  /** A hall sixteen wide and nine deep, so an item can lie off the way through it. */
  function hall(items: [Item, number, number][], sight = 5, gathers?: (item: Item) => boolean): { engine: GameEngine; explorer: AutoExplorer; steps: () => [number, number][] } {
    const map = new GameMap(18, 11, TILES.WALL);
    for (let x = 1; x <= 16; x++) for (let y = 1; y <= 9; y++) map.setTile(x, y, TILES.FLOOR);
    const player = new Player({ id: 'hero', name: 'Hero', position: { x: 1, y: 5 }, stats: { hp: 50, maxHp: 50, attack: 1, defense: 1 } });
    const engine = new GameEngine({ map, player, fovRadius: sight });
    for (const [item, x, y] of items) map.addItemAt(x, y, item);
    engine.fov.update(map, player.x, player.y, sight);
    const trail: [number, number][] = [];
    const act = engine.handlePlayerAction.bind(engine);
    const explorer = new AutoExplorer(engine, new NavigationController(engine), gathers);
    engine.handlePlayerAction = (action) => {
      const result = act(action);
      engine.fov.update(map, player.x, player.y, sight);
      trail.push([player.x, player.y]);
      return result;
    };
    return { engine, explorer, steps: () => trail };
  }

  it('goes to the coins it uncovers', () => {
    const { engine, explorer, steps } = hall([[thing('Gold', 'currency'), 12, 9]], 8);
    explorer.start();
    walk(engine, 8000, 8);
    expect(steps()).toContainEqual([12, 9]);
    expect(explorer.active).toBe(false);
  });

  it('stops once at the first sight of an item the hero must decide about, and then goes on', () => {
    const { engine, explorer, steps } = hall([[thing('Boots', 'armor'), 12, 5]]);
    explorer.start();
    walk(engine, 8000, 5);
    expect(explorer.active).toBe(false);
    expect(engine.messages.at(-1)).toBe('You stop exploring: something lies in sight (Boots).');
    const stopped = steps().length;
    explorer.start();
    walk(engine, 8000, 5);
    expect(steps().length).toBeGreaterThan(stopped);
    expect(engine.messages.at(-1)).toBe('Nothing you can reach is left unexplored here.');
  });

  it('passes by junk, and coins the hero stood on and left', () => {
    const { engine, explorer } = hall([[thing('Rags', 'armor', { junk: true }), 12, 5], [thing('Gold', 'currency'), 1, 5]]);
    explorer.start();
    walk(engine, 8000, 5);
    expect(engine.messages.at(-1)).toBe('Nothing you can reach is left unexplored here.');
    explorer.start();
    walk(engine, 1000, 5);
    expect(explorer.active).toBe(false);
  });

  it('goes to what auto-pickup takes, unless its weight would pin the hero', () => {
    for (const [weight, reached] of [[10, true], [10_000_000, false]] as const) {
      const { engine, explorer, steps } = hall([[thing('Boots', 'armor', { weight }), 12, 9]], 8, () => true);
      explorer.start();
      walk(engine, 8000, 8);
      expect(steps().some(([x, y]) => x === 12 && y === 9)).toBe(reached);
    }
  });

  it('does not stop for an item there is no room for', () => {
    const { engine, explorer } = hall([[thing('Anvil', 'armor', { weight: 10_000_000 }), 12, 5]]);
    explorer.start();
    walk(engine, 8000, 5);
    expect(engine.messages.at(-1)).toBe('Nothing you can reach is left unexplored here.');
  });

  it('names the known trap that bars the way to more', () => {
    const engine = corridor();
    engine.map.addTrap(new TrapInstance({ id: 't', type: 'pit', x: 4, y: 5, revealed: true }));
    const explorer = new AutoExplorer(engine, new NavigationController(engine));
    explorer.start();
    walk(engine, 2000);
    expect(engine.messages.at(-1)).toBe('Nothing you can reach is left unexplored here. The pit trap you found bars the way to more.');
  });

  it('never walks back to what the hero dropped', () => {
    const { engine, explorer, steps } = hall([]);
    explorer.start();
    walk(engine, 100, 5);
    explorer.stop();
    const { x, y } = engine.player;
    engine.map.addItemAt(x, y, thing('Dropped', 'currency'));
    explorer.look();
    const from = steps().length;
    explorer.start();
    walk(engine, 8000, 5);
    expect(steps().slice(from)).not.toContainEqual([x, y]);
  });
});
