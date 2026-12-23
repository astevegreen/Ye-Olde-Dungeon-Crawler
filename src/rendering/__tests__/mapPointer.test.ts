import { describe, it, expect, vi } from 'vitest';
import { MapPointer, type MapPointerHost } from '../mapPointer';
import { HeroDrag } from '../heroDrag';
import { GameEngine, GameMap, Monster, Player, TILES } from '../../engine';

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
      map: { getTile: () => ({ type: 'floor' }), getItemsAt: vi.fn(() => []), getEntityAt: (): unknown => null },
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

  it('a click made while the hero may not act is handed over, and walks to its own tile when played', () => {
    const navigatePlayerTo = vi.fn();
    let free = false;
    const held: Array<() => void> = [];
    const host = fakeHost({ canAct: () => free, onClickHeld: (play: () => void) => held.push(play), navigationController: { navigatePlayerTo } });
    mount(host).fire('click', 9, 9);
    expect(navigatePlayerTo).not.toHaveBeenCalled();
    free = true;
    host.frame.camera.screenToWorld = () => ({ x: 1, y: 1 }); // the camera moved meanwhile
    held[0]();
    expect(navigatePlayerTo).toHaveBeenCalledWith(9, 9, expect.any(Object));
  });

  it('a click beside the hero on an open door closes it', () => {
    const host = fakeHost();
    host.engine.map.getTile = () => ({ type: 'door_open' });
    mount(host).fire('click', 6, 5);
    expect(host.engine.handlePlayerAction).toHaveBeenCalledTimes(1);
    expect(host.afterAction).toHaveBeenCalled();
  });

  it('a click beside the hero ends a walk under way: a door closed, a Hover Ring step', () => {
    const cancel = vi.fn();
    const door = fakeHost({ navigationController: { cancel } });
    door.engine.map.getTile = () => ({ type: 'door_open' });
    mount(door).fire('click', 6, 5);
    expect(cancel).toHaveBeenCalledTimes(1);
    const ring = fakeHost({ navigationController: { cancel }, mouseVectoringEnabled: true });
    ring.mouseVectorOverlay.handleClick = vi.fn(() => ({ handled: true, action: {} }));
    mount(ring).fire('click', 6, 5);
    expect(cancel).toHaveBeenCalledTimes(2);
  });

  it('a click on a foe standing in an open door is a strike, not a door to close', () => {
    const navigatePlayerTo = vi.fn();
    const host = fakeHost({ navigationController: { navigatePlayerTo } });
    host.engine.map.getTile = () => ({ type: 'door_open' });
    host.engine.map.getEntityAt = () => ({ id: 'orc' });
    mount(host).fire('click', 6, 5);
    expect(host.engine.handlePlayerAction).not.toHaveBeenCalled();
    expect(navigatePlayerTo).toHaveBeenCalledWith(6, 5, expect.any(Object));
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

describe('HeroDrag: the spaces a pointer crosses', () => {
  const steps = (drag: HeroDrag, x: number, y: number, place = 'a') => drag.moveTo({ x, y }, place);

  it('is one step for each, straight or diagonal, and joins a jump up', () => {
    const drag = new HeroDrag({ x: 5.5, y: 5.5 }, 'a');
    expect(steps(drag, 6.5, 5.5)).toEqual([[1, 0]]);
    expect(steps(drag, 7.5, 4.5)).toEqual([[1, -1]]);
    expect(steps(drag, 3.5, 4.5)).toEqual([[-1, 0], [-1, 0], [-1, 0], [-1, 0]]);
  });

  it('is none for a hand trembling on an edge', () => {
    const drag = new HeroDrag({ x: 5.9, y: 5.5 }, 'a');
    expect([6.1, 5.95, 6.1, 5.9].flatMap((x) => steps(drag, x, 5.5))).toEqual([]);
    expect(steps(drag, 6.2, 5.5)).toHaveLength(1);
    expect([5.9, 6.1, 5.95].flatMap((x) => steps(drag, x, 5.5))).toEqual([]);
  });

  it('is none when the grid moved under a still pointer', () => {
    const drag = new HeroDrag({ x: 5.5, y: 5.5 }, 'a');
    expect(steps(drag, 9.5, 2.5, 'b')).toEqual([]);
    expect(steps(drag, 10.5, 2.5, 'b')).toEqual([[1, 0]]);
  });
});

describe('MapPointer: dragging the hero', () => {
  function dragging(onStep?: (engine: GameEngine) => 'taken' | 'kept' | 'refused') {
    const player = new Player({ position: { x: 5, y: 5 } });
    const engine = new GameEngine({ map: new GameMap(20, 20, TILES.FLOOR), player });
    engine.fov.update(engine.map, 5, 5, 20);
    const navigatePlayerTo = vi.fn();
    const steps: string[] = [];
    const onDragStep = vi.fn((dx: number, dy: number) => {
      steps.push(`${dx},${dy}`);
      if (!onStep) engine.map.moveEntity(player, player.x + dx, player.y + dy);
      return onStep?.(engine) ?? 'taken';
    });
    const host = fakeHost({ engine, onDragStep, navigationController: { navigatePlayerTo } });
    (host.frame.camera as { screenToWorld: unknown }).screenToWorld = (x: number, y: number) => ({ x: Math.floor(x), y: Math.floor(y) });
    const { listeners, pointer } = mount(host);
    const send = (type: string, x: number, y: number, extra = {}) =>
      listeners.get(type)!({ clientX: x, clientY: y, pointerId: 1, isPrimary: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, ...extra });
    return { engine, player, steps, send, navigatePlayerTo, pointer, host };
  }

  it('steps once a space, and its release is no click', () => {
    const { send, steps, navigatePlayerTo } = dragging();
    send('pointerdown', 5.5, 5.5);
    send('pointermove', 6.5, 5.5);
    send('pointermove', 7.5, 5.5);
    send('pointermove', 7.5, 5.5);
    send('pointerup', 7.5, 5.5);
    send('click', 7.5, 5.5);
    expect(steps).toEqual(['1,0', '1,0']);
    expect(navigatePlayerTo).not.toHaveBeenCalled();
  });

  it('a press and release in place is still a click', () => {
    const { send, steps, navigatePlayerTo } = dragging();
    send('pointerdown', 5.5, 5.5);
    send('pointermove', 5.6, 5.4);
    send('pointerup', 5.6, 5.4);
    send('click', 5.6, 5.4);
    expect(steps).toEqual([]);
    expect(navigatePlayerTo).toHaveBeenCalledOnce();
  });

  it('a press beside the hero, with another button or by a second finger drags nothing', () => {
    const { send, steps } = dragging();
    send('pointerdown', 8.5, 5.5);
    send('pointermove', 9.5, 5.5);
    send('pointerdown', 5.5, 5.5, { button: 2 });
    send('pointermove', 7.5, 5.5);
    send('pointerdown', 5.5, 5.5);
    send('pointerdown', 9, 9, { isPrimary: false, pointerId: 2 });
    send('pointermove', 7.5, 5.5);
    expect(steps).toEqual([]);
  });

  it('a jump over several spaces stops where the hero did not move, as at a wall', () => {
    const { send, steps } = dragging(() => 'taken');
    send('pointerdown', 5.5, 5.5);
    send('pointermove', 9.5, 5.5);
    expect(steps).toEqual(['1,0']);
    send('pointermove', 9.5, 6.5);
    expect(steps).toEqual(['1,0', '0,1']);
  });

  it('drops the rest of a flick once an awake foe comes into sight or the hero is hurt, and steps again after a moment', () => {
    vi.useFakeTimers({ toFake: ['performance'] });
    try {
      const { send, steps, engine, player } = dragging();
      send('pointerdown', 5.5, 5.5);
      const move = engine.map.moveEntity.bind(engine.map);
      engine.map.moveEntity = ((...a: Parameters<typeof move>) => {
        engine.map.moveEntity = move;
        engine.map.addEntity(new Monster({ id: 'orc', name: 'Orc', position: { x: 12, y: 12 }, aiState: 'hunting', stats: { hp: 5, maxHp: 5, attack: 1, defense: 0 } }));
        return move(...a);
      }) as typeof move;
      send('pointermove', 9.5, 5.5);
      send('pointermove', 10.5, 5.5);
      expect(player.x).toBe(6);
      vi.advanceTimersByTime(300);
      send('pointermove', 11.5, 5.5);
      expect(steps).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('a fleeing foe coming into sight stops the flick; one in sight that turns to flee does not', () => {
    const { send, steps, engine } = dragging();
    const orc = new Monster({ id: 'orc', name: 'Orc', position: { x: 12, y: 12 }, aiState: 'hunting', stats: { hp: 5, maxHp: 5, attack: 1, defense: 0 } });
    engine.map.addEntity(orc);
    send('pointerdown', 5.5, 5.5);
    orc.aiState = 'fleeing';
    send('pointermove', 7.5, 5.5);
    expect(steps).toHaveLength(2);
    engine.map.addEntity(new Monster({ id: 'rat', name: 'Rat', position: { x: 12, y: 10 }, aiState: 'fleeing', stats: { hp: 5, maxHp: 5, attack: 1, defense: 0 } }));
    send('pointermove', 9.5, 5.5);
    expect(steps).toHaveLength(2);
  });

  it('a kept step that played since and showed a foe stops the flick as well', () => {
    const { send, steps, engine } = dragging(() => 'kept');
    send('pointerdown', 5.5, 5.5);
    send('pointermove', 6.5, 5.5);
    engine.map.addEntity(new Monster({ id: 'orc', name: 'Orc', position: { x: 12, y: 12 }, aiState: 'hunting', stats: { hp: 5, maxHp: 5, attack: 1, defense: 0 } }));
    send('pointermove', 9.5, 5.5);
    expect(steps).toHaveLength(1);
  });

  it.each<[string, (d: ReturnType<typeof dragging>) => void]>([
    ['a window pausing the game', (d) => { d.engine.isPaused = true; }],
    ['Look', (d) => { (d.host as { inspectOverlay: unknown }).inspectOverlay = { isOpen: true }; d.pointer.afterRender(); }],
    ['the button found up', (d) => d.send('pointermove', 5.5, 5.5, { buttons: 0 })],
    ['the pointer cancelled', (d) => d.send('pointercancel', 5.5, 5.5)],
    ['the renderer ending it', (d) => d.pointer.endDrag()],
  ])('is ended by %s, and its click is dropped', (_, end) => {
    const d = dragging();
    d.send('pointerdown', 5.5, 5.5);
    end(d);
    d.send('pointermove', 8.5, 5.5);
    d.engine.isPaused = false;
    (d.host as { inspectOverlay: unknown }).inspectOverlay = { isOpen: false };
    d.send('pointerup', 8.5, 5.5);
    d.send('click', 8.5, 5.5);
    expect(d.steps).toEqual([]);
    expect(d.navigatePlayerTo).not.toHaveBeenCalled();
  });

  it('a refused step ends it', () => {
    const { send, steps } = dragging(() => 'refused');
    send('pointerdown', 5.5, 5.5);
    send('pointermove', 7.5, 5.5);
    send('pointermove', 9.5, 5.5);
    expect(steps).toEqual(['1,0']);
  });
});

it('a click that goes nowhere refreshes the log, whose line says why', () => {
  const host = fakeHost({ navigationController: { navigatePlayerTo: () => false } });
  mount(host).fire('click', 20, 20);
  expect(host.afterAction).toHaveBeenCalled();
});
