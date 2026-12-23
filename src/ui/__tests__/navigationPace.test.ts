import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { GameEngine, GameMap, TILES, Player, Monster } from '../../engine';
import { AutoExplorer } from '../autoExplore';
import { NavigationController } from '../navigation';

// AI playtest round 11, 4 of 4 testers: a walk across the floor took 55 ms a step at any distance.
describe('the pace of a walk', () => {
  let engine: GameEngine;
  let nav: NavigationController;
  const see = (radius: number): void => engine.fov.update(engine.map, engine.player.x, engine.player.y, radius);

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('window', { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout });
    const player = new Player({ id: 'hero', name: 'Hero', position: { x: 1, y: 1 }, stats: { hp: 50, maxHp: 50, attack: 1, defense: 1 } });
    engine = new GameEngine({ map: new GameMap(60, 3, TILES.FLOOR), player });
    nav = new NavigationController(engine);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  /** When each step of a walk across the floor came, in ms between one and the next. */
  const gaps = (sight: number): number[] => {
    const at: number[] = [];
    nav.navigatePlayerTo(41, 1, { onStep: () => { at.push(Date.now()); see(sight); } });
    vi.advanceTimersByTime(5000);
    expect(engine.player.x).toBe(41);
    return at.slice(1).map((t, i) => t - at[i]);
  };

  it('starts as before and quickens on a long way', () => {
    see(60);
    const pace = gaps(60);
    expect(pace.slice(0, 7)).toEqual(Array(7).fill(55));
    expect(pace.slice(7)).toEqual(Array(pace.length - 7).fill(22));
  });

  it('keeps to its first pace with a foe in sight, even one asleep', () => {
    const orc = new Monster({ id: 'orc', name: 'Orc', position: { x: 50, y: 1 }, aiState: 'sleeping', stats: { hp: 5, maxHp: 5, attack: 0, defense: 0 } });
    orc.takeTurn = (() => null) as never;
    engine.map.addEntity(orc);
    see(60);
    expect(new Set(gaps(60))).toEqual(new Set([55]));
  });

  it('carries over the short legs of auto-explore', () => {
    see(4);
    const at: number[] = [];
    const explorer = new AutoExplorer(engine, nav);
    explorer.start({ onStep: () => { at.push(Date.now()); see(4); } });
    vi.advanceTimersByTime(5000);
    const pace = at.slice(1).map((t, i) => t - at[i]);
    expect(at.length).toBeGreaterThan(20);
    // A leg's first step comes at once, on a timer of its own.
    expect(Math.max(...pace.slice(0, 7))).toBeGreaterThanOrEqual(55);
    expect(Math.max(...pace.slice(8))).toBeLessThan(30);
  });
});
