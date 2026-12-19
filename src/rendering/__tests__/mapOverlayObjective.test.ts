import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installDom, removeDom } from '../../../tests/setup/happyDom';
import { MapOverlay } from '../map-overlay';
import { resolveThemeTokens } from '../theme';
import { GameEngine, GameMap, NPC, Player, TILES } from '../../engine';

const ALLY = resolveThemeTokens(undefined).ally;

/** The test page has no 2d context: this one counts the shapes filled in the ally color, the objective's marks. */
function recordMarks(): { count: () => number } {
  let marks = 0;
  const ctx = new Proxy({} as Record<string | symbol, unknown>, {
    get(target, prop) {
      if (prop === 'fill') return () => { if (target.fillStyle === ALLY) marks += 1; };
      return prop in target ? target[prop] : () => undefined;
    },
    set(target, prop, value) {
      target[prop] = value;
      return true;
    },
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never);
  return { count: () => marks };
}

function buildEngine(objectives: unknown[]): GameEngine {
  const map = new GameMap(20, 20, TILES.FLOOR);
  const player = new Player({ id: 'hero', name: 'Hero', position: { x: 10, y: 10 } });
  const engine = new GameEngine({ map, player, manifest: { id: 'test_pack', name: 'Test', objectives } as never });
  engine.fov.update(engine.map, player.x, player.y, 8);
  return engine;
}

/**
 * Owner, 19 Dec 2026 (AI playtest round 1): the map viewer marks where the current objective's
 * creatures stand, so a raid's held villagers can be found from the map.
 */
describe('the map viewer marks the objective', () => {
  let doc: Document;
  let overlay: MapOverlay;
  const legend = () => doc.querySelector('.mv-legend')?.textContent ?? '';

  beforeEach(() => {
    doc = installDom();
    overlay = new MapOverlay();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    removeDom();
  });

  it('marks each held villager still on the floor, and names them in the legend', () => {
    const engine = buildEngine([{ id: 'free', text: 'Free them.', pointTo: { entityIds: ['far', 'near'], label: 'held villager' } }]);
    engine.addEntity(new NPC({ id: 'far', name: 'Far', role: 'villager', position: { x: 2, y: 2 } }));
    engine.addEntity(new NPC({ id: 'near', name: 'Near', role: 'villager', position: { x: 15, y: 3 } }));

    const marks = recordMarks();
    overlay.open(engine);

    expect(marks.count()).toBe(2);
    expect(legend()).toContain('Held villager');
  });

  it('drops a villager once freed, and the legend entry once none is left', () => {
    const engine = buildEngine([{ id: 'free', text: 'Free them.', pointTo: { entityIds: ['far'], label: 'held villager' } }]);
    const far = new NPC({ id: 'far', name: 'Far', role: 'villager', position: { x: 2, y: 2 } });
    engine.addEntity(far);
    engine.removeEntity(far);

    const marks = recordMarks();
    overlay.open(engine);

    expect(marks.count()).toBe(0);
    expect(legend()).not.toContain('Held villager');
  });

  it('marks nothing, and names no one, on another floor than the hero\'s', () => {
    const engine = buildEngine([{ id: 'free', text: 'Free them.', pointTo: { entityIds: ['far'], label: 'held villager' } }]);
    engine.addEntity(new NPC({ id: 'far', name: 'Far', role: 'villager', position: { x: 2, y: 2 } }));
    overlay.open(engine);
    expect(legend()).toContain('Held villager');

    const marks = recordMarks();
    overlay.prevFloor(engine);

    expect(overlay.viewedFloor).not.toBe(engine.currentFloor);
    expect(marks.count()).toBe(0);
    expect(legend()).not.toContain('Held villager');
  });

  it('marks nothing without an objective that points at anyone', () => {
    const engine = buildEngine([{ id: 'go', text: 'Go down.' }]);
    const marks = recordMarks();
    overlay.open(engine);
    expect(marks.count()).toBe(0);
  });
});
