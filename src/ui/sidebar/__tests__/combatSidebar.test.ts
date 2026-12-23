import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { CombatSidebar } from '../combatSidebar';
import { GameEngine, GameMap, Item, Player, TILES } from '../../../engine';
import { installDom, removeDom } from '../../../../tests/setup/happyDom';

describe('CombatSidebar', () => {
  beforeEach(() => {
    installDom();
  });
  afterEach(() => {
    removeDom();
  });

  it('draws the minimap again, once, when the browser restores its canvas', () => {
    const drawMinimap = vi.fn();
    const sidebar = new CombatSidebar({ drawMinimap, drawEntityIcon: vi.fn(), drawItemIcon: vi.fn(), onPointAt: vi.fn(), onOpenMap: vi.fn() });
    const minimap = sidebar.element.querySelector('canvas.sb-minimap');
    expect(minimap).not.toBeNull();
    drawMinimap.mockClear();

    minimap!.dispatchEvent(new Event('contextrestored'));
    expect(drawMinimap).toHaveBeenCalledTimes(1);
    expect(drawMinimap).toHaveBeenCalledWith(minimap);
  });

  it('counts the rest of a ground pile in words, not as an enchantment (rounds 12-13: "Potion +2")', () => {
    const map = new GameMap(20, 20, TILES.FLOOR);
    const engine = new GameEngine({ map, player: new Player({ id: 'hero', name: 'Hero', position: { x: 10, y: 10 } }) });
    for (const name of ['Potion', 'Rope', 'Nail']) map.addItemAt(12, 10, new Item({ id: name, name, category: 'misc', weight: 1, bulk: 1 }));
    engine.fov.update(map, 10, 10, 8);
    const sidebar = new CombatSidebar({ drawMinimap: vi.fn(), drawEntityIcon: vi.fn(), drawItemIcon: vi.fn(), onPointAt: vi.fn(), onOpenMap: vi.fn() });
    sidebar.update(engine);
    expect(sidebar.element.textContent).toContain('Potion and 2 more');
    expect(sidebar.element.textContent).not.toContain('Potion +2');
  });
});
