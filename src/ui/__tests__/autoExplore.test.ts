import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { GameEngine, GameMap, TILES, Player, Monster } from '../../engine';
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
});
