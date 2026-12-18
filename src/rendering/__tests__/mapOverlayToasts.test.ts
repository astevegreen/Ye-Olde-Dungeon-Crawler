import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installDom, removeDom } from '../../../tests/setup/happyDom';
import * as toast from '../../ui/toast';
import { MapOverlay } from '../map-overlay';
import { GameEngine, GameMap, Player, TILES } from '../../engine';

vi.mock('../floorMap', () => ({ drawFloorMap: vi.fn() }));

describe('the map viewer and a toast already showing', () => {
  beforeEach(() => {
    installDom();
  });
  afterEach(() => removeDom());

  it('places the toasts again each time the viewer is shown', () => {
    const replaceToasts = vi.spyOn(toast, 'replaceToasts');
    const engine = new GameEngine({ map: new GameMap(10, 10, TILES.FLOOR), player: new Player({ position: { x: 5, y: 5 } }) });
    const overlay = new MapOverlay();
    overlay.open(engine);
    expect(replaceToasts).toHaveBeenCalled();
  });

  it('places them again when the viewer closes', () => {
    const engine = new GameEngine({ map: new GameMap(10, 10, TILES.FLOOR), player: new Player({ position: { x: 5, y: 5 } }) });
    const overlay = new MapOverlay();
    overlay.open(engine);
    const replaceToasts = vi.spyOn(toast, 'replaceToasts');
    overlay.close();
    expect(replaceToasts).toHaveBeenCalled();
  });
});
