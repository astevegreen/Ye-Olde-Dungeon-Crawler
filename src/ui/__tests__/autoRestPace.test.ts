import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { GameEngine, GameMap, Player } from '../../engine';
import { AutoRestRunner } from '../autoRestRunner';

// AI playtest round 12: a long rest took seconds at one pace. Its first turns keep the old pace,
// so a short rest still reads turn by turn; the rest of it runs quicker.
describe('the pace of a rest', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('window', { setTimeout: globalThis.setTimeout, clearTimeout: globalThis.clearTimeout });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('quickens after the first turns, and a cancel still ends it at once', () => {
    const player = new Player({ id: 'hero', position: { x: 3, y: 3 }, stats: { hp: 1, maxHp: 4000, attack: 1, defense: 0 } });
    const engine = new GameEngine({ map: GameMap.createBoxRoom(8, 8), player });
    const runner = new AutoRestRunner(engine);
    let steps = 0;
    runner.start({ onStep: () => steps++ });
    vi.advanceTimersByTime(290);
    const early = steps;
    expect(early).toBeLessThanOrEqual(12);
    vi.advanceTimersByTime(300);
    expect(steps - early).toBeGreaterThan(2 * early);
    const at = steps;
    runner.cancel('stop');
    vi.advanceTimersByTime(300);
    expect(steps).toBe(at);
  });
});
