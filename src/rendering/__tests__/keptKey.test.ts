import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { InputHandler } from '../input-handler';
import { GameEngine, GameMap, MemoryStorage, MovementAction, Player, TILES, WaitAction } from '../../engine';
import { SettingsManager } from '../../ui/settings/settingsManager';

/**
 * A gameplay key pressed while tactical effects held input vanished without a sign (AI playtest
 * rounds 7-8, seven testers). The last one is kept and played when they end (ARCHITECTURE §4).
 */
const ev = (code: string, extra: Partial<KeyboardEvent> = {}): KeyboardEvent =>
  ({ code, key: code, repeat: false, preventDefault() {}, stopPropagation() {}, target: null, ...extra }) as unknown as KeyboardEvent;

function setup() {
  const map = new GameMap(20, 20);
  for (let y = 1; y < 19; y++) for (let x = 1; x < 19; x++) map.setTile(x, y, TILES.FLOOR);
  const engine = new GameEngine({ map, player: new Player({ position: { x: 10, y: 10 } }) });
  const acted: string[] = [];
  const orig = engine.handlePlayerAction.bind(engine);
  engine.handlePlayerAction = ((a: never) => {
    acted.push((a as unknown) instanceof MovementAction ? `${(a as MovementAction).dx},${(a as MovementAction).dy}` : (a as object).constructor.name);
    return orig(a);
  }) as typeof engine.handlePlayerAction;
  const ih = new InputHandler(engine, () => {}, undefined, undefined, undefined, undefined, undefined, undefined, undefined, undefined, new SettingsManager(new MemoryStorage()));
  const spells: number[] = [];
  ih.onTriggerQuickSpell = (slot) => spells.push(slot);
  const down = (code: string, extra?: Partial<KeyboardEvent>) => ih.handleKeyDown(ev(code, extra));
  const up = (code: string) => ih.handleKeyUp(ev(code));
  const tap = (code: string, extra?: Partial<KeyboardEvent>) => { down(code, extra); up(code); };
  return { engine, map, ih, acted, spells, down, up, tap };
}

describe('the key kept while effects play', () => {
  let s: ReturnType<typeof setup>;
  let release: () => void;
  beforeEach(() => {
    vi.useFakeTimers();
    s = setup();
    release = s.ih.holdInput();
  });
  afterEach(() => {
    s.ih.destroy();
    vi.useRealTimers();
  });
  const end = () => { release(); vi.advanceTimersByTime(200); };

  it('acts once, when they end and not before', () => {
    s.tap('Space');
    vi.advanceTimersByTime(500);
    expect(s.acted).toEqual([]);
    end();
    expect(s.acted).toEqual([WaitAction.name]);
  });

  it('is the last pressed alone, never a queue', () => {
    s.tap('ArrowLeft');
    s.tap('ArrowLeft');
    s.tap('ArrowUp');
    end();
    expect(s.acted).toEqual(['0,-1']);
  });

  it('waits for the last of overlapping effects', () => {
    const second = s.ih.holdInput();
    s.tap('Space');
    release();
    expect(s.acted).toEqual([]);
    second();
    expect(s.acted).toEqual([WaitAction.name]);
  });

  it('is never an auto-repeat, so a held key does not run the hero on', () => {
    for (let i = 0; i < 5; i++) s.down('ArrowRight', { repeat: true });
    end();
    expect(s.acted).toEqual([]);
  });

  it('leaves no arrow held in the chord buffer once let go', () => {
    s.tap('ArrowUp');
    end();
    s.tap('ArrowRight');
    vi.advanceTimersByTime(200);
    expect(s.acted).toEqual(['0,-1', '1,0']);
  });

  it('is one diagonal for two arrows down together, and the last for two taps', () => {
    s.down('ArrowUp');
    s.down('ArrowRight');
    s.up('ArrowUp');
    s.up('ArrowRight');
    end();
    expect(s.acted).toEqual(['1,-1']);
    release = s.ih.holdInput();
    s.tap('ArrowDown');
    s.tap('ArrowLeft');
    end();
    expect(s.acted).toEqual(['1,-1', '-1,0']);
  });

  it.each(['Space', 'Enter', 'KeyF', 'ArrowUp'])("keeps a quick spell through the %s meant for its aim", (code) => {
    s.tap('Digit1');
    s.tap(code);
    end();
    expect(s.spells).toEqual([0]);
    expect(s.acted).toEqual([]);
  });

  /** A slot key opens an aim, as main.ts wires it; the aim takes the confirm. */
  function withAim() {
    const fired: string[] = [];
    const aim = { isOpen: false, handleKeyDown: (e: KeyboardEvent) => { fired.push(e.code); aim.isOpen = false; return true; } };
    s.ih.targetingOverlay = aim as never;
    s.ih.onTriggerQuickSpell = (slot) => { s.spells.push(slot); aim.isOpen = true; };
    return { aim, fired };
  }

  // AI playtest round 11, 4 of 4 testers: the second spell opened its aim and never fired.
  it.each(['Enter', 'NumpadEnter', 'Space', 'KeyF'])('fires the spell whose key was kept with the %s after it, once', (code) => {
    const { aim, fired } = withAim();
    s.tap('Digit1');
    s.tap(code);
    s.tap(code);
    end();
    expect(s.spells).toEqual([0]);
    expect(fired).toEqual([code]);
    expect(aim.isOpen).toBe(false);
    expect(s.acted).toEqual([]);
  });

  it('fires though more effects begin to play as the aim opens', () => {
    const { aim, fired } = withAim();
    const open = s.ih.onTriggerQuickSpell!;
    s.ih.onTriggerQuickSpell = (slot) => {
      open(slot);
      s.ih.modalStack.push({ id: 'targeting', isOpen: true, handleKeyDown: aim.handleKeyDown, close: () => {} });
      s.ih.holdInput();
    };
    s.tap('Digit1');
    s.tap('Enter');
    end();
    expect(fired).toEqual(['Enter']);
  });

  it('fires the last spell alone, never a queue of them', () => {
    const { fired } = withAim();
    for (const code of ['Digit1', 'Enter', 'Digit2', 'Enter']) s.tap(code);
    end();
    expect(s.spells).toEqual([1]);
    expect(fired).toEqual(['Enter']);
  });

  it('opens the aim and waits when the reticle was to be moved first: it would fire at another foe', () => {
    const { aim, fired } = withAim();
    for (const code of ['Digit1', 'ArrowLeft', 'Enter']) s.tap(code);
    end();
    expect(aim.isOpen).toBe(true);
    expect(fired).toEqual([]);
    expect(s.acted).toEqual([]);
  });

  it('gives the confirm to the aim alone: on the stairs with no aim up it climbs nothing', () => {
    s.map.setTile(10, 10, TILES.STAIRS_DOWN);
    s.tap('Digit1');
    s.tap('Enter');
    end();
    expect(s.spells).toEqual([0]);
    expect(s.acted).toEqual([]);
  });

  it('keeps the confirm for the aim while a first-time hint shows, as it would in play', () => {
    const { fired } = withAim();
    const hint = { isShown: true, dismiss: vi.fn() };
    s.ih.firstTimeHints = hint;
    s.tap('Digit1');
    s.tap('Enter');
    end();
    expect(fired).toEqual(['Enter']);
    expect(hint.dismiss).not.toHaveBeenCalled();
  });

  it('keeps no confirm for a key that opens something else', () => {
    const { fired } = withAim();
    const palette = vi.fn();
    s.ih.onToggleCommandPalette = palette;
    s.tap('KeyK', { ctrlKey: true });
    s.tap('Enter');
    end();
    expect(palette).toHaveBeenCalledTimes(1);
    expect(fired).toEqual([]);
  });

  it('is not a potion once another key follows: Shift+1 drinks, it opens no aim', () => {
    const drink = vi.fn();
    s.ih.onDrinkPotionSlot = drink;
    s.tap('Digit1', { shiftKey: true });
    s.tap('ArrowLeft');
    end();
    expect(drink).not.toHaveBeenCalled();
    expect(s.acted).toEqual(['-1,0']);
    release = s.ih.holdInput();
    s.tap('ArrowLeft');
    s.tap('Digit1', { shiftKey: true });
    end();
    expect(drink).toHaveBeenCalledExactlyOnceWith(0);
    expect(s.acted).toEqual(['-1,0']);
  });

  it('keeps the palette through the letters typed for it', () => {
    const palette = vi.fn();
    s.ih.onToggleCommandPalette = palette;
    s.tap('KeyK', { ctrlKey: true });
    s.tap('KeyR');
    end();
    expect(palette).toHaveBeenCalledTimes(1);
    expect(s.acted).toEqual([]);
  });

  it('keeps C through the direction when it will ask which door, and not when it just closes one', () => {
    s.map.setTile(9, 10, TILES.DOOR_OPEN);
    s.tap('KeyC');
    s.tap('ArrowUp');
    end();
    expect(s.acted).toEqual(['0,-1']);
    s.map.setTile(9, 9, TILES.DOOR_OPEN);
    s.map.setTile(11, 9, TILES.DOOR_OPEN);
    release = s.ih.holdInput();
    s.tap('KeyC');
    s.tap('ArrowLeft');
    end();
    expect(s.ih.pendingCloseDoorDirection).toBe(true);
    expect(s.acted).toEqual(['0,-1']);
  });

  it('is taken back by Escape, which opens nothing', () => {
    const menu = vi.fn();
    s.ih.onSaveAndExit = menu;
    s.tap('Space');
    s.tap('Escape');
    end();
    expect(s.acted).toEqual([]);
    expect(menu).not.toHaveBeenCalled();
  });

  it('is not an Enter away from the stairs, which said "There are no stairs here"', () => {
    s.tap('Enter');
    end();
    expect(s.engine.messages.join()).not.toContain('no stairs');
  });

  it('is an Enter on them', () => {
    s.map.setTile(10, 10, TILES.STAIRS_DOWN);
    s.tap('Enter');
    end();
    expect(s.acted).toEqual(['ClimbStairsAction']);
  });

  it.each<[string, () => void]>([
    ['a window opened, even if it closed again', () => {
      s.ih.modalStack.push({ id: 'w', isOpen: true, handleKeyDown: () => true, close() {} });
      s.ih.modalStack.remove('w');
    }],
    ['the hero died', () => { s.engine.player.hp = 0; }],
    ['a blow landed since', () => { s.engine.player.hp -= 1; }],
    ['a turn passed since', () => { s.engine.turnCount += 1; }],
    ['Look opened', () => { s.ih.inspectOverlay = { isOpen: true } as never; }],
    ['input went off', () => { s.ih.enabled = false; }],
    ['a new run began', () => { s.ih.reset(); }],
    ['another engine took over', () => { s.ih.setEngine(s.engine); }],
    ['the window lost focus', () => { (s.ih as unknown as { boundBlurHandler(): void }).boundBlurHandler(); }],
  ])('is dropped when %s', (_, happen) => {
    s.tap('Space');
    happen();
    end();
    expect(s.acted).toEqual([]);
  });

  it('stops a click-travel, which would walk on past it', () => {
    const cancel = vi.fn();
    s.ih.navigationController = { isNavigating: true, cancel } as never;
    s.tap('Space');
    expect(cancel).toHaveBeenCalledWith('Navigation halted by keypress.');
  });

  it('is no companion wheel once its key is let go', () => {
    const open = vi.fn();
    s.ih.radialMenuOverlay = { isOpen: false, open } as never;
    s.tap('KeyV');
    end();
    expect(open).not.toHaveBeenCalled();
    expect(s.engine.messages.join()).not.toContain('no companion');
  });
});

describe('Enter and the first-time hint', () => {
  function withHint() {
    const s = setup();
    s.map.setTile(10, 10, TILES.STAIRS_DOWN);
    const hint = { isShown: true, dismiss: vi.fn(() => { hint.isShown = false; }) };
    s.ih.firstTimeHints = hint;
    return { ...s, hint };
  }

  it.each(['Enter', 'NumpadEnter'])('%s closes it and does not reach the game, held down or not', (code) => {
    const { ih, acted, hint, down, up } = withHint();
    down(code);
    down(code, { repeat: true });
    expect(hint.dismiss).toHaveBeenCalledTimes(1);
    expect(acted).toEqual([]);
    up(code);
    if (code === 'Enter') {
      down(code);
      expect(acted, 'the next press is the game’s').toEqual(['ClimbStairsAction']);
    }
    ih.destroy();
  });

  it('closes it while effects play, and keeps nothing', () => {
    const { ih, acted, hint, tap } = withHint();
    const release = ih.holdInput();
    tap('Enter');
    expect(hint.dismiss).toHaveBeenCalledTimes(1);
    release();
    expect(acted).toEqual([]);
    ih.destroy();
  });

  it('other keys play on around it', () => {
    const { ih, acted, hint, tap } = withHint();
    tap('Space');
    expect(acted).toEqual([WaitAction.name]);
    expect(hint.dismiss).not.toHaveBeenCalled();
    ih.destroy();
  });

  it('leaves Enter to an open window and to the aim', () => {
    const { ih, hint, tap } = withHint();
    const handleKeyDown = vi.fn(() => true);
    ih.modalStack.push({ id: 'w', isOpen: true, handleKeyDown, close() {} });
    tap('Enter');
    expect(handleKeyDown).toHaveBeenCalledTimes(1);
    ih.modalStack.remove('w');
    const aim = { isOpen: true, handleKeyDown: vi.fn(() => true) };
    ih.targetingOverlay = aim as never;
    tap('Enter');
    expect(aim.handleKeyDown).toHaveBeenCalledTimes(1);
    expect(hint.dismiss).not.toHaveBeenCalled();
    ih.destroy();
  });

  it.each<[string, (ih: InputHandler) => void]>([
    ['Look', (ih) => { ih.inspectOverlay = { isOpen: true } as never; }],
    ['the map', (ih) => { ih.mapOverlay = { isOpen: true, handleKeyDown: () => true } as never; }],
    ['the door prompt', (ih) => { ih.pendingCloseDoorDirection = true; }],
  ])('leaves Enter to %s', (_, open) => {
    const { ih, acted, hint, tap } = withHint();
    open(ih);
    tap('Enter');
    expect(hint.dismiss).not.toHaveBeenCalled();
    expect(acted).toEqual([]);
    ih.destroy();
  });
});

describe("a drag's step is a movement key's tap (owner, 21 Dec 2026)", () => {
  let s: ReturnType<typeof setup>;
  beforeEach(() => {
    s = setup();
  });
  afterEach(() => s.ih.destroy());

  it('steps, opens a closed door in the way, and strikes nothing by itself', () => {
    expect(s.ih.tapStep(1, 0)).toBe('taken');
    s.map.setTile(12, 10, TILES.DOOR_CLOSED);
    expect(s.ih.tapStep(1, 0)).toBe('taken');
    expect(s.acted).toEqual(['1,0', 'OpenDoorAction']);
  });

  it('while effects play only the last is kept, in place of a key, and a key in place of it', () => {
    let release = s.ih.holdInput();
    s.tap('Space');
    expect(s.ih.tapStep(1, 0)).toBe('kept');
    expect(s.ih.tapStep(0, 1)).toBe('kept');
    release();
    expect(s.acted).toEqual(['0,1']);
    release = s.ih.holdInput();
    s.ih.tapStep(1, 0);
    s.tap('Space');
    release();
    expect(s.acted).toEqual(['0,1', WaitAction.name]);
  });

  it('a kept one is dropped by a blow', () => {
    const release = s.ih.holdInput();
    s.ih.tapStep(1, 0);
    s.engine.player.hp -= 1;
    release();
    expect(s.acted).toEqual([]);
  });

  it('ends a rest and does no more; ends a walk and steps', () => {
    const rest = { active: true, cancel: vi.fn() };
    s.ih.autoRestRunner = rest as never;
    expect(s.ih.tapStep(1, 0)).toBe('taken');
    expect(rest.cancel).toHaveBeenCalled();
    expect(s.acted).toEqual([]);
    rest.active = false;
    const cancel = vi.fn();
    s.ih.navigationController = { isNavigating: true, cancel } as never;
    s.ih.tapStep(1, 0);
    expect(cancel).toHaveBeenCalled();
    expect(s.acted).toEqual(['1,0']);
  });

  it.each<[string, (ih: InputHandler) => void]>([
    ['a window', (ih) => ih.modalStack.push({ id: 'w', isOpen: true, handleKeyDown: () => true, close() {} })],
    ['the aim', (ih) => { ih.targetingOverlay = { isOpen: true } as never; }],
    ['Look', (ih) => { ih.inspectOverlay = { isOpen: true } as never; }],
    ['the map', (ih) => { ih.mapOverlay = { isOpen: true } as never; }],
    ['the door prompt', (ih) => { ih.pendingCloseDoorDirection = true; }],
  ])('is refused under %s', (_, open) => {
    open(s.ih);
    expect(s.ih.tapStep(1, 0)).toBe('refused');
    expect(s.acted).toEqual([]);
  });

  it('a window opening tells the pointer', () => {
    const opened = vi.fn();
    s.ih.onWindowOpened = opened;
    s.ih.modalStack.push({ id: 'w', isOpen: true, handleKeyDown: () => true, close() {} });
    expect(opened).toHaveBeenCalledOnce();
  });
});

it('Shift+F walks to the stairs down', () => {
  const s = setup();
  const travelToStairsDown = vi.fn();
  s.ih.navigationController = { isNavigating: false, travelToStairsDown } as never;
  s.tap('KeyF', { shiftKey: true });
  expect(travelToStairsDown).toHaveBeenCalledOnce();
  s.ih.destroy();
});

// AI playtest round 13: a click on the map while an effect played was lost.
describe('a click on the map while effects play', () => {
  let s: ReturnType<typeof setup>;
  const click = vi.fn();
  beforeEach(() => {
    s = setup();
    click.mockClear();
  });
  afterEach(() => s.ih.destroy());

  it('is kept and plays once when they end, in place of a key, and a key in place of it', () => {
    let release = s.ih.holdInput();
    s.tap('Space');
    s.ih.keepClick(click);
    expect(click).not.toHaveBeenCalled();
    release();
    expect(click).toHaveBeenCalledOnce();
    expect(s.acted).toEqual([]);
    release = s.ih.holdInput();
    s.ih.keepClick(click);
    s.tap('Space');
    release();
    expect(click).toHaveBeenCalledOnce();
    expect(s.acted).toEqual([WaitAction.name]);
  });

  it('is dropped by a blow, by Escape and under a window, and is nothing once input is free', () => {
    let release = s.ih.holdInput();
    s.ih.keepClick(click);
    s.engine.player.hp -= 1;
    release();
    release = s.ih.holdInput();
    s.ih.keepClick(click);
    s.tap('Escape');
    release();
    s.ih.keepClick(click);
    s.ih.modalStack.push({ id: 'w', isOpen: true, handleKeyDown: () => true, close() {} });
    release = s.ih.holdInput();
    s.ih.keepClick(click);
    release();
    expect(click).not.toHaveBeenCalled();
  });
});
