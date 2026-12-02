import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { CombatSidebar } from '../combatSidebar';
import { installDom, removeDom } from '../../../../tests/setup/happyDom';

describe('CombatSidebar minimap after a GPU reset', () => {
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
});
