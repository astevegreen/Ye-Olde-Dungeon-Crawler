import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installDom, removeDom } from '../../../tests/setup/happyDom';
import { resolveThemeTokens } from '../theme';
import { GameEngine, GameMap, Player, TILES } from '../../engine';

vi.mock('../floorMap', () => ({ drawFloorMap: vi.fn() }));

const buildings = [
  { name: 'Store', buildingType: 'shop', bounds: { x1: 2, y1: 1, x2: 8, y2: 4 }, door: { x: 5, y: 4 } },
  { name: 'Hall', buildingType: 'house', bounds: { x1: 2, y1: 7, x2: 8, y2: 11 }, door: { x: 5, y: 7 } },
];

function townEngine(): GameEngine {
  const map = new GameMap(20, 12, TILES.FLOOR);
  const manifest = { id: 'test_pack', name: 'Test', town: { name: 'Town', buildings } } as never;
  const engine = new GameEngine({ map, player: new Player({ id: 'hero', name: 'Hero', position: { x: 5, y: 5 } }), manifest, floor: 0 });
  engine.updateFov();
  return engine;
}

/** AI playtest round 5: all four testers looked for the shops and found only the plaza's stalls. */
describe("the map viewer names the town's buildings", () => {
  beforeEach(() => {
    installDom();
  });
  afterEach(() => removeDom());

  it('hands the drawer a sign for each door the hero has seen, on the town page', async () => {
    // Fresh modules, so the viewer holds this file's mock of the drawer: tests share modules
    // here (isolate: false), and another file may have loaded the viewer first.
    vi.resetModules();
    const { MapOverlay } = await import('../map-overlay');
    const { drawFloorMap } = await import('../floorMap');
    const overlay = new MapOverlay();
    overlay.open(townEngine());
    const opts = vi.mocked(drawFloorMap).mock.calls.at(-1)?.[4];
    expect(opts?.signs).toEqual([
      { x: 5, y: 4, name: 'Store', streetBelow: true },
      { x: 5, y: 7, name: 'Hall', streetBelow: false },
    ]);
    overlay.close();
  });

  it('writes each name on the street side of its door, in the title color', async () => {
    // The real drawer: this file mocks it, and tests share modules here (isolate: false).
    const real = await vi.importActual<typeof import('../floorMap')>('../floorMap');
    const theme = resolveThemeTokens(undefined);
    const texts: { text: string; y: number; fill: unknown }[] = [];
    const ctx = new Proxy({} as Record<string | symbol, unknown>, {
      get(target, prop) {
        if (prop === 'fillText') return (text: string, _x: number, y: number) => texts.push({ text, y, fill: target.fillStyle });
        return prop in target ? target[prop] : () => undefined;
      },
      set(target, prop, value) {
        target[prop] = value;
        return true;
      },
    });
    const engine = townEngine();
    const canvas = { width: 200, height: 120, getContext: () => ctx } as unknown as HTMLCanvasElement;
    real.drawFloorMap(canvas, engine.map, engine.fov, theme, {
      signs: [
        { x: 5, y: 4, name: 'Store', streetBelow: true },
        { x: 5, y: 7, name: 'Hall', streetBelow: false },
      ],
    });
    const cell = 10; // 200 / 20 and 120 / 12
    expect(texts.map((t) => [t.text, t.fill])).toEqual([
      ['Store', theme.title],
      ['Hall', theme.title],
    ]);
    expect(texts[0].y).toBeGreaterThanOrEqual(5 * cell); // under the door's row
    expect(texts[1].y).toBeLessThanOrEqual(7 * cell); // over the door's row
  });
});
