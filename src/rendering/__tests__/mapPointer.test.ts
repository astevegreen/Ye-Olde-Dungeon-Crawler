import { describe, it, expect, vi } from 'vitest';
import { MapPointer, type MapPointerHost } from '../mapPointer';

type Listener = (e: unknown) => void;

function fakeCanvas() {
  const listeners = new Map<string, Listener>();
  const canvas = {
    addEventListener: (type: string, fn: Listener) => listeners.set(type, fn),
    removeEventListener: (type: string, fn: Listener) => {
      if (listeners.get(type) === fn) listeners.delete(type);
    },
  };
  return { canvas: canvas as unknown as HTMLCanvasElement, listeners };
}

/** A host whose map band starts at y=0 and whose virtual point (x, y) is tile (x, y). */
function fakeHost(overrides: Partial<Record<string, unknown>> = {}) {
  const closed = { isOpen: false };
  const host = {
    engine: {
      player: { x: 5, y: 5 },
      map: { getTile: () => ({ type: 'floor' }), getItemsAt: vi.fn(() => []) },
      handlePlayerAction: vi.fn(),
      commandBus: { dispatch: vi.fn(() => ({ success: true })) },
    },
    viewport: { virtualHeight: 600, clientToVirtual: (x: number, y: number) => ({ x, y }) },
    frame: {
      camera: { screenToWorld: (x: number, y: number) => ({ x, y }) },
      cellSize: 1,
      offsetX: 0,
      offsetY: 0,
      topBarHeight: 0,
    },
    targetingOverlay: { mode: 'off', isOpen: false, aimAt: vi.fn(() => true) },
    inspectOverlay: closed,
    shopOverlay: closed,
    mapOverlay: closed,
    mouseVectorOverlay: {
      handleClick: vi.fn(() => ({ handled: false })),
      handleMouseMove: vi.fn(),
      handleMouseLeave: vi.fn(),
    },
    tacticalTargetOverlay: { hoveredTile: null as { x: number; y: number } | null, setHoveredTile: vi.fn(), clearHover: vi.fn() },
    mouseAimEnabled: true,
    mouseVectoringEnabled: false,
    mapTileAt: (x: number, y: number) => ({ x, y }),
    render: vi.fn(),
    afterAction: vi.fn(),
    ...overrides,
  };
  return host;
}

const mount = (host: ReturnType<typeof fakeHost>) => {
  const { canvas, listeners } = fakeCanvas();
  const pointer = new MapPointer(canvas, host as unknown as MapPointerHost);
  const fire = (type: string, x = 0, y = 0) => listeners.get(type)!({ clientX: x, clientY: y });
  return { pointer, listeners, fire };
};

describe('MapPointer', () => {
  it('a click while aiming fires at the tile clicked and moves nothing', () => {
    const onAimFire = vi.fn();
    const host = fakeHost({ onAimFire });
    host.targetingOverlay.mode = 'reticle';
    mount(host).fire('click', 7, 8);
    expect(host.targetingOverlay.aimAt).toHaveBeenCalledWith(7, 8, host.engine);
    expect(onAimFire).toHaveBeenCalled();
    expect(host.engine.handlePlayerAction).not.toHaveBeenCalled();
  });

  it('a click does nothing while the hero may not act', () => {
    const navigatePlayerTo = vi.fn();
    const host = fakeHost({ canAct: () => false, navigationController: { navigatePlayerTo } });
    mount(host).fire('click', 9, 9);
    expect(navigatePlayerTo).not.toHaveBeenCalled();
  });

  it('a click beside the hero on an open door closes it', () => {
    const host = fakeHost();
    host.engine.map.getTile = () => ({ type: 'door_open' });
    mount(host).fire('click', 6, 5);
    expect(host.engine.handlePlayerAction).toHaveBeenCalledTimes(1);
    expect(host.afterAction).toHaveBeenCalled();
  });

  it('a distant click travels there', () => {
    const navigatePlayerTo = vi.fn();
    const host = fakeHost({ navigationController: { navigatePlayerTo } });
    mount(host).fire('click', 20, 20);
    expect(navigatePlayerTo).toHaveBeenCalledWith(20, 20, expect.any(Object));
  });

  it('a click that acts clears the hover card, whose tile the camera moves from under the pointer', () => {
    const host = fakeHost({ navigationController: { navigatePlayerTo: vi.fn() } });
    mount(host).fire('click', 20, 20);
    expect(host.tacticalTargetOverlay.clearHover).toHaveBeenCalled();
    const idle = fakeHost({ canAct: () => false, navigationController: { navigatePlayerTo: vi.fn() } });
    mount(idle).fire('click', 20, 20);
    expect(idle.tacticalTargetOverlay.clearHover).not.toHaveBeenCalled();
  });

  it('a double-click underfoot picks up the top item', () => {
    const host = fakeHost();
    host.engine.map.getItemsAt = vi.fn(() => [{ id: 'a' }, { id: 'b' }] as never[]);
    mount(host).fire('dblclick', 5, 5);
    expect(host.engine.commandBus.dispatch).toHaveBeenCalledWith({ type: 'pickup_item', payload: { itemId: 'b' } });
    expect(host.afterAction).toHaveBeenCalled();
  });

  it('a double-click beside the hero on a container opens it and picks nothing up', async () => {
    const { Container } = await import('../../engine');
    const chest = Object.create(Container.prototype) as InstanceType<typeof Container>;
    const onOpenContainer = vi.fn();
    const host = fakeHost({ onOpenContainer });
    host.engine.map.getItemsAt = vi.fn(() => [chest] as never[]);
    mount(host).fire('dblclick', 6, 5);
    expect(onOpenContainer).toHaveBeenCalledWith(chest);
    expect(host.render).toHaveBeenCalled();
    expect(host.engine.commandBus.dispatch).not.toHaveBeenCalled();
  });

  it('a double-click underfoot picks nothing up while the hero may not act', () => {
    const host = fakeHost({ canAct: () => false });
    host.engine.map.getItemsAt = vi.fn(() => [{ id: 'a' }] as never[]);
    mount(host).fire('dblclick', 5, 5);
    expect(host.engine.commandBus.dispatch).not.toHaveBeenCalled();
  });

  it('a refused pickup does not refresh as after an action', () => {
    const host = fakeHost();
    host.engine.map.getItemsAt = vi.fn(() => [{ id: 'a' }] as never[]);
    host.engine.commandBus.dispatch = vi.fn(() => ({ success: false }));
    mount(host).fire('dblclick', 5, 5);
    expect(host.afterAction).not.toHaveBeenCalled();
  });

  it('with vectoring on, moving over the map drives the arrow and redraws', () => {
    const host = fakeHost({ mouseVectoringEnabled: true });
    mount(host).fire('mousemove', 3, 4);
    expect(host.mouseVectorOverlay.handleMouseMove).toHaveBeenCalled();
    expect(host.render).toHaveBeenCalled();
  });

  it('with vectoring off, the map redraws only when the hover reaches another tile', () => {
    const host = fakeHost();
    host.tacticalTargetOverlay.setHoveredTile = vi.fn((x: number, y: number) => {
      host.tacticalTargetOverlay.hoveredTile = { x, y };
    });
    const { fire } = mount(host);
    fire('mousemove', 3, 4);
    fire('mousemove', 3, 4);
    expect(host.render).toHaveBeenCalledTimes(1);
  });

  it('moving over the map hovers the tile; leaving clears it and redraws', () => {
    const host = fakeHost();
    const { fire } = mount(host);
    fire('mousemove', 3, 4);
    expect(host.tacticalTargetOverlay.setHoveredTile).toHaveBeenCalledWith(3, 4);
    fire('mouseleave');
    expect(host.tacticalTargetOverlay.clearHover).toHaveBeenCalled();
    expect(host.render).toHaveBeenCalled();
  });

  it('detach removes every listener', () => {
    const { pointer, listeners } = mount(fakeHost());
    pointer.detach();
    expect(listeners.size).toBe(0);
  });
});
