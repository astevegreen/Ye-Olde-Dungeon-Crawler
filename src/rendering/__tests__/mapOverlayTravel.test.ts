import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installDom, removeDom } from '../../../tests/setup/happyDom';
import { MapOverlay } from '../map-overlay';
import { GameEngine, GameMap, Player, TILES } from '../../engine';

// Travel by the full map (21 Dec 2026): a click on explored ground of the hero's own floor walks there.
describe('the map viewer sends the hero to a tile clicked', () => {
  let doc: Document;
  let engine: GameEngine;
  let overlay: MapOverlay;
  let onTravel: ReturnType<typeof vi.fn<(x: number, y: number) => void>>;

  beforeEach(() => {
    doc = installDom();
    engine = new GameEngine({ map: new GameMap(10, 10, TILES.FLOOR), player: new Player({ position: { x: 5, y: 5 } }), fovRadius: 2 });
    
    overlay = new MapOverlay();
    onTravel = vi.fn<(x: number, y: number) => void>();
    overlay.onTravel = onTravel;
    overlay.open(engine);
  });
  afterEach(removeDom);

  /** Clicks a tile of a 400 px canvas, twice as large on the page and with a 1 px border. */
  function click(x: number, y: number): void {
    const canvas = doc.getElementById('map-viewer-canvas') as HTMLCanvasElement;
    Object.assign(canvas, { width: 400, height: 400 });
    const sizes = { clientWidth: 400, clientHeight: 400, offsetWidth: 402, offsetHeight: 402, clientLeft: 1, clientTop: 1 };
    for (const [name, value] of Object.entries(sizes)) Object.defineProperty(canvas, name, { value, configurable: true });
    canvas.getBoundingClientRect = () => ({ left: 10, top: 20, width: 804, height: 804 }) as DOMRect;
    canvas.dispatchEvent(new MouseEvent('click', { clientX: 10 + (1 + x * 40 + 20) * 2, clientY: 20 + (1 + y * 40 + 20) * 2 }));
  }

  it('explored: closes and goes there', () => {
    click(6, 4);
    expect(onTravel).toHaveBeenCalledExactlyOnceWith(6, 4);
    expect(overlay.isOpen).toBe(false);
  });

  it('unexplored: nothing', () => {
    click(0, 0);
    expect(onTravel).not.toHaveBeenCalled();
    expect(overlay.isOpen).toBe(true);
  });

  it('another floor on show: nothing, and no such hint', () => {
    const hints = () => doc.getElementById('map-viewer')?.textContent ?? '';
    expect(hints()).toContain('walk there');
    overlay.viewedFloor = engine.currentFloor + 1;
    click(6, 4);
    expect(onTravel).not.toHaveBeenCalled();
  });
});
