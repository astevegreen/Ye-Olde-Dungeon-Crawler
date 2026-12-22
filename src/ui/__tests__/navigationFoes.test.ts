import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { GameEngine, GameMap, TILES, Player, Monster, NPC } from '../../engine';
import type { Position, TileDefinition } from '../../engine';
import { NavigationController } from '../navigation';

// The owner, 21 Dec 2026: "one click, one step" while an awake foe is in sight ("Sleeping enemies
// don't count"); a click strikes only a foe beside the hero, and one that goes nowhere says why.

const STALL: TileDefinition = { ...TILES.FLOOR, type: 'fountain', name: 'Fountain', passable: false };

let engine: GameEngine;
let nav: NavigationController;
let reasons: string[];
const strikes: string[] = [];

const at = (): Position => ({ x: engine.player.x, y: engine.player.y });
const see = (): void => engine.fov.update(engine.map, engine.player.x, engine.player.y, 20);
const last = (): string | undefined => engine.messages.at(-1);

function foe(x: number, y: number, aiState: 'sleeping' | 'hunting' | 'fleeing' = 'hunting'): Monster {
  const orc = new Monster({ id: `orc-${x}-${y}`, name: 'Orc', position: { x, y }, aiState, stats: { hp: 500, maxHp: 500, attack: 0, defense: 0 } });
  // It stands its ground: these tests are about the hero's steps.
  orc.takeTurn = (() => null) as never;
  engine.map.addEntity(orc);
  see();
  return orc;
}

function click(x: number, y: number, ms = 1000): boolean {
  const went = nav.navigatePlayerTo(x, y, { stepDelayMs: 10, onStep: see, onCancel: (r) => reasons.push(r) });
  vi.advanceTimersByTime(ms);
  return went;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('window', { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout });
  const player = new Player({ id: 'hero', name: 'Hero', position: { x: 2, y: 10 }, stats: { hp: 50, maxHp: 50, attack: 1, defense: 1 } });
  engine = new GameEngine({ map: new GameMap(20, 20, TILES.FLOOR), player });
  nav = new NavigationController(engine);
  reasons = [];
  strikes.length = 0;
  const act = engine.handlePlayerAction.bind(engine);
  engine.handlePlayerAction = (action) => {
    const move = action as unknown as { dx?: number; dy?: number };
    const target = engine.map.getEntityAt(engine.player.x + (move.dx ?? 0), engine.player.y + (move.dy ?? 0));
    if (target instanceof Monster) strikes.push(target.id);
    return act(action);
  };
  see();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('a click with an awake foe in sight', () => {
  it('is one step, taken at once, and says so once', () => {
    foe(15, 3);
    expect(nav.navigatePlayerTo(9, 10)).toBe(true);
    expect(at()).toEqual({ x: 3, y: 10 });
    expect(nav.isNavigating).toBe(false);
    vi.advanceTimersByTime(1000);
    expect(at()).toEqual({ x: 3, y: 10 });
    click(9, 10);
    expect(at()).toEqual({ x: 4, y: 10 });
    expect(engine.messages.filter((m) => m === 'One step at a time while an Orc is in sight.')).toHaveLength(1);
  });

  it('a sleeping one does not count: the walk is whole', () => {
    foe(15, 3, 'sleeping');
    click(9, 10);
    expect(at()).toEqual({ x: 9, y: 10 });
  });

  it('a fleeing one is awake, and counts: a click is one step, and travel will not begin', () => {
    foe(15, 3, 'fleeing');
    click(9, 10);
    expect(at()).toEqual({ x: 3, y: 10 });
    expect(nav.travelTo(9, 10)).toBe(false);
    expect(last()).toBe('Not while an Orc is in sight.');
  });

  it('one that turns to flee and back keeps each click one step, told once', () => {
    const orc = foe(15, 3);
    for (const state of ['hunting', 'fleeing', 'hunting'] as const) {
      orc.aiState = state;
      click(12, 10);
    }
    expect(at()).toEqual({ x: 5, y: 10 });
    expect(reasons).toEqual([]);
    expect(engine.messages.filter((m) => m.startsWith('One step at a time'))).toHaveLength(1);
  });

  it('one that flees out of view and back stops a walk once, as coming into view; the next click is one step', () => {
    const orc = foe(15, 3, 'fleeing');
    engine.map.removeEntity(orc);
    click(12, 10, 25);
    engine.map.addEntity(orc);
    vi.advanceTimersByTime(1000);
    expect(reasons).toEqual(['Path interrupted! An Orc comes into view!']);
    const { x } = at();
    click(12, 10);
    expect(at().x).toBe(x + 1);
    expect(reasons).toHaveLength(1);
  });

  it('a sleeper that left sight and comes back awake "comes into view"', () => {
    const orc = foe(15, 3, 'sleeping');
    click(14, 10, 25);
    engine.map.removeEntity(orc);
    vi.advanceTimersByTime(20);
    orc.aiState = 'hunting';
    engine.map.addEntity(orc);
    vi.advanceTimersByTime(1000);
    expect(reasons).toEqual(['Path interrupted! An Orc comes into view!']);
  });

  it('a sleeper that wakes on the way stops the walk', () => {
    const orc = foe(15, 3, 'sleeping');
    click(12, 10, 25);
    orc.aiState = 'hunting';
    const stopped = at();
    vi.advanceTimersByTime(1000);
    expect(at()).toEqual(stopped);
    expect(reasons).toEqual(['Path interrupted! An Orc wakes!']);
  });

  it('a foe out of sight and back again stops one walk only once', () => {
    const orc = foe(15, 3);
    click(9, 10);
    engine.map.removeEntity(orc);
    click(9, 10, 25);
    engine.map.addEntity(orc);
    vi.advanceTimersByTime(1000);
    expect(reasons).toEqual(['Path interrupted! An Orc comes into view!']);
  });
});

describe('a click never strikes a foe the hero is not beside', () => {
  it('beside: it strikes, awake or asleep, without a step', () => {
    foe(3, 11, 'sleeping');
    click(3, 11);
    expect(strikes).toEqual(['orc-3-11']);
    expect(at()).toEqual({ x: 2, y: 10 });
  });

  it('two steps off: it walks up and stops, awake or asleep', () => {
    foe(4, 10);
    click(4, 10);
    expect(at()).toEqual({ x: 3, y: 10 });
    expect(strikes).toEqual([]);
  });

  it('a far sleeper: the walk ends beside it', () => {
    const orc = foe(9, 10);
    // However near the hero comes, it sleeps on.
    Object.defineProperty(orc, 'aiState', { get: () => 'sleeping', set: () => {} });
    click(9, 10);
    expect(at()).toEqual({ x: 8, y: 10 });
    expect(strikes).toEqual([]);
    expect(reasons).toEqual([]);
  });

  it('one that steps onto the route after the click is not struck', () => {
    click(9, 10, 25);
    const { x, y } = at();
    foe(x + 1, y, 'sleeping');
    vi.advanceTimersByTime(1000);
    expect(strikes).toEqual([]);
    expect(reasons).toEqual(['Orc is in the way.']);
  });
});

describe('a click that goes nowhere says why', () => {
  it('stopped before the first step: "No path"', () => {
    nav.navigatePlayerTo(9, 10, { onCancel: (r) => reasons.push(r) });
    foe(15, 3);
    vi.advanceTimersByTime(1000);
    expect(at()).toEqual({ x: 2, y: 10 });
    expect(reasons).toEqual(['No path: an Orc comes into view.']);
  });

  it('on a wall, a villager beside the hero, and the dark', () => {
    engine.map.setTile(8, 10, TILES.WALL);
    engine.map.addEntity(new NPC({ id: 'eir', name: 'Eir', role: 'villager', position: { x: 3, y: 10 } }));
    see();
    expect(click(8, 10)).toBe(false);
    expect(last()).toBe('No path: that is a wall.');
    expect(click(3, 10)).toBe(false);
    expect(last()).toBe('No path: Eir stands there. Walk into them to talk.');
    expect(at()).toEqual({ x: 2, y: 10 });
  });

  it("not a word on the hero's own tile", () => {
    const before = engine.messages.length;
    expect(click(2, 10)).toBe(false);
    expect(engine.messages).toHaveLength(before);
  });

  it('on a fixture: walks up to it, and once beside it says it is in the way', () => {
    engine.map.setTile(8, 10, STALL);
    see();
    expect(click(8, 10)).toBe(true);
    expect(Math.max(Math.abs(at().x - 8), Math.abs(at().y - 10))).toBe(1);
    expect(click(8, 10)).toBe(false);
    expect(last()).toBe('No path: the fountain is in the way, right beside you.');
  });

  it('an unfound secret door is a wall like the rest', () => {
    engine.map.setTile(8, 10, TILES.SECRET_DOOR);
    see();
    expect(click(8, 10)).toBe(false);
    expect(last()).toBe('No path: that is a wall.');
  });
});

describe('travel to a place', () => {
  it('will not begin with an awake foe in sight, and does with a sleeping one', () => {
    const orc = foe(15, 3);
    expect(nav.travelTo(9, 10)).toBe(false);
    expect(last()).toBe('Not while an Orc is in sight.');
    orc.aiState = 'sleeping';
    expect(nav.travelTo(9, 10, { stepDelayMs: 10, onStep: see })).toBe(true);
    vi.advanceTimersByTime(1000);
    expect(at()).toEqual({ x: 9, y: 10 });
  });

  it('to the stairs: the nearest seen ones, and a word when none are found or the hero is on them', () => {
    expect(nav.travelToStairsDown()).toBe(false);
    expect(last()).toBe('You have not found stairs down on this floor.');
    engine.map.setTile(18, 10, TILES.STAIRS_DOWN);
    engine.map.setTile(6, 12, TILES.STAIRS_DOWN);
    expect(nav.travelToStairsDown({ stepDelayMs: 10, onStep: see })).toBe(true);
    vi.advanceTimersByTime(1000);
    expect(at()).toEqual({ x: 6, y: 12 });
    expect(nav.travelToStairsDown()).toBe(false);
    expect(last()).toBe('You are on the stairs down.');
  });
});

it('finds the way across the largest, most winding floor', () => {
  // One corridor, up and down every other column: some 2,600 tiles end to end.
  const map = new GameMap(80, 65, TILES.WALL);
  for (let x = 1; x < 79; x += 2) {
    for (let y = 1; y < 64; y++) map.setTile(x, y, TILES.FLOOR);
    if (x + 2 < 79) map.setTile(x + 1, x % 4 === 1 ? 63 : 1, TILES.FLOOR);
  }
  engine = new GameEngine({ map, player: new Player({ position: { x: 1, y: 1 } }) });
  engine.fov.revealAllTiles();
  nav = new NavigationController(engine);
  expect(nav.navigatePlayerTo(77, 63)).toBe(true);
  expect(nav.currentPath.length).toBeGreaterThan(1500);
});
