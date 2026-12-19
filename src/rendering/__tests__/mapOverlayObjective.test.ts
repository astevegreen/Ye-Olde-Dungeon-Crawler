import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installDom, removeDom } from '../../../tests/setup/happyDom';
import { MapOverlay, objectiveMarks } from '../map-overlay';
import { resolveThemeTokens } from '../theme';
import { GameEngine, GameMap, NPC, Player, TILES } from '../../engine';

function buildEngine(objectives: unknown[]): GameEngine {
  const map = new GameMap(20, 20, TILES.FLOOR);
  const player = new Player({ id: 'hero', name: 'Hero', position: { x: 10, y: 10 } });
  const engine = new GameEngine({ map, player, manifest: { id: 'test_pack', name: 'Test', objectives } as never });
  engine.fov.update(engine.map, player.x, player.y, 8);
  return engine;
}

const freeThem = (ids: string[]) => [{ id: 'free', text: 'Free them.', pointTo: { entityIds: ids, label: 'held villager' } }];
const villager = (id: string, x: number, y: number) => new NPC({ id, name: id, role: 'villager', position: { x, y } });

/**
 * Owner, 19 Dec 2026 (AI playtest round 4): the map viewer marks where the current objective's
 * creatures stand, so a raid's held villagers can be found from the map.
 */
describe('the map viewer marks the objective', () => {
  it('marks each held villager still on the floor, under the objective\'s own label', () => {
    const engine = buildEngine(freeThem(['far', 'near']));
    engine.addEntity(villager('far', 2, 2));
    engine.addEntity(villager('near', 15, 3));
    expect(objectiveMarks(engine)).toEqual({ label: 'held villager', at: [{ x: 2, y: 2 }, { x: 15, y: 3 }] });
  });

  it('drops a villager once freed, and marks nothing once none is left', () => {
    const engine = buildEngine(freeThem(['far', 'near']));
    const far = villager('far', 2, 2);
    engine.addEntity(far);
    engine.addEntity(villager('near', 15, 3));
    engine.removeEntity(far);
    expect(objectiveMarks(engine)?.at).toEqual([{ x: 15, y: 3 }]);
    engine.removeEntity(engine.map.getEntityById('near')!);
    expect(objectiveMarks(engine)).toBeUndefined();
  });

  it('marks nothing without an objective that points at anyone', () => {
    expect(objectiveMarks(buildEngine([{ id: 'go', text: 'Go down.' }]))).toBeUndefined();
  });

  it('draws each mark as a diamond in the ally color', async () => {
    // The real drawer: other files mock it, and tests share modules here (isolate: false).
    const { drawFloorMap } = await vi.importActual<typeof import('../floorMap')>('../floorMap');
    const theme = resolveThemeTokens(undefined);
    let allyFills = 0;
    const ctx = new Proxy({} as Record<string | symbol, unknown>, {
      get(target, prop) {
        if (prop === 'fill') return () => { if (target.fillStyle === theme.ally) allyFills += 1; };
        return prop in target ? target[prop] : () => undefined;
      },
      set(target, prop, value) {
        target[prop] = value;
        return true;
      },
    });
    const canvas = { width: 200, height: 200, getContext: () => ctx } as unknown as HTMLCanvasElement;
    const engine = buildEngine([]);
    drawFloorMap(canvas, engine.map, engine.fov, theme, { marks: [{ x: 2, y: 2 }, { x: 15, y: 3 }] });
    expect(allyFills).toBe(2);
  });

  describe('in the legend', () => {
    let doc: Document;
    beforeEach(() => {
      doc = installDom();
    });
    afterEach(() => removeDom());
    const legend = () => doc.querySelector('.mv-legend')?.textContent ?? '';

    it('names them on the hero\'s floor, and not on another', () => {
      const engine = buildEngine(freeThem(['far']));
      engine.addEntity(villager('far', 2, 2));
      const overlay = new MapOverlay();
      overlay.open(engine);
      expect(legend()).toContain('Held villager');

      overlay.prevFloor(engine);
      expect(overlay.viewedFloor).not.toBe(engine.currentFloor);
      expect(legend()).not.toContain('Held villager');
    });
  });
});
