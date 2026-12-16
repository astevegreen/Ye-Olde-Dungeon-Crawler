import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installDom, removeDom } from '../../../tests/setup/happyDom';
import { InputHandler } from '../input-handler';
import { MapOverlay } from '../map-overlay';
import { GameEngine, GameMap, Player, TILES } from '../../engine';
import { CommandPalette } from '../../ui/help/commandPalette';
import { ModalStackManager } from '../../ui/modalStack';

// The canvas drawer needs a 2d context, which the test page has none of.
vi.mock('../floorMap', () => ({ drawFloorMap: vi.fn() }));

function key(init: KeyboardEventInit): KeyboardEvent {
  return new KeyboardEvent('keydown', { cancelable: true, ...init });
}

const tab = (shiftKey = false): KeyboardEvent => key({ key: 'Tab', code: 'Tab', shiftKey });

/**
 * W13: the map viewer sits outside the modal stack but is a dialog all the same (ARCHITECTURE.md
 * §6): Tab stays inside it, its buttons take Enter and Space, and closing returns focus.
 */
describe('the map viewer as a keyboard dialog', () => {
  let doc: Document;
  let hudButton: HTMLElement;
  let engine: GameEngine;
  let mapOverlay: MapOverlay;
  let input: InputHandler;

  const scrim = (): HTMLElement => doc.getElementById('map-viewer') as HTMLElement;
  const focusables = (): HTMLElement[] => Array.from(scrim().querySelectorAll<HTMLElement>('button:not([disabled])'));

  beforeEach(() => {
    doc = installDom();
    hudButton = doc.createElement('button');
    hudButton.id = 'hud-button';
    doc.body.appendChild(hudButton);
    hudButton.focus();
    engine = new GameEngine({ map: new GameMap(10, 10, TILES.FLOOR), player: new Player({ position: { x: 5, y: 5 } }) });
    mapOverlay = new MapOverlay();
    input = new InputHandler(engine, vi.fn(), vi.fn(), undefined, undefined, undefined, undefined, undefined, undefined, mapOverlay);
    input.enabled = true;
    mapOverlay.open(engine);
  });

  afterEach(() => {
    input.destroy();
    removeDom();
  });

  it('keeps Tab inside the viewer and wraps at both ends', () => {
    const items = focusables();
    expect(items.length).toBeGreaterThan(1);
    for (let i = 0; i < items.length + 1; i += 1) {
      const e = tab();
      input.handleKeyDown(e);
      expect(e.defaultPrevented).toBe(true);
      expect(scrim().contains(doc.activeElement)).toBe(true);
    }
    const back = tab(true);
    input.handleKeyDown(back);
    expect(scrim().contains(doc.activeElement)).toBe(true);
    expect(doc.activeElement).not.toBe(hudButton);
  });

  it('gives focus back to where it was when the viewer closes', () => {
    input.handleKeyDown(tab());
    expect(doc.activeElement).not.toBe(hudButton);
    input.handleKeyDown(key({ key: 'Escape', code: 'Escape' }));
    expect(mapOverlay.isOpen).toBe(false);
    expect(doc.activeElement).toBe(hudButton);
  });

  it.each([
    ['Enter', { key: 'Enter', code: 'Enter' }],
    ['NumpadEnter', { key: 'Enter', code: 'NumpadEnter' }],
    ['Space', { key: ' ', code: 'Space' }],
  ])('%s presses the focused viewer button', (_name, init) => {
    const close = doc.getElementById('btn-map-close') as HTMLElement;
    close.focus();
    input.handleKeyDown(key(init));
    expect(mapOverlay.isOpen).toBe(false);
  });

  it('Space on a focused floor button pages on, keeps focus there through each redraw, and at the last floor moves it to the floor chip', () => {
    vi.spyOn(engine, 'getVisitedFloors').mockReturnValue([1, 2, 3]);
    mapOverlay.close();
    mapOverlay.open(engine);
    const space = () => input.handleKeyDown(key({ key: ' ', code: 'Space' }));
    (doc.getElementById('btn-map-down') as HTMLElement).focus();

    space();
    expect(mapOverlay.viewedFloor).toBe(2);
    expect(doc.activeElement?.id).toBe('btn-map-down');

    space();
    expect(mapOverlay.viewedFloor).toBe(3);
    // Down is disabled now: focus goes to a live control, so the next Space doesn't close the viewer.
    expect((doc.activeElement as HTMLElement).dataset.floor).toBe('3');
    space();
    expect(mapOverlay.isOpen).toBe(true);
    expect(mapOverlay.viewedFloor).toBe(3);
  });

  it('gives focus back to the HUD button when the map was opened from the command palette', async () => {
    mapOverlay.close();
    const stack = new ModalStackManager();
    const palette = new CommandPalette();
    palette.setModalStack(stack);
    palette.registerCommands([{ id: 'map', title: 'View Map', category: 'Action', shortcut: 'M', description: '', execute: (eng) => mapOverlay.open(eng) }]);
    hudButton.focus();
    palette.open(engine);
    await new Promise((done) => setTimeout(done, 40));
    expect(doc.activeElement?.id).toBe('cmd-palette-input');

    palette.handleKeyDown(key({ key: 'Enter', code: 'Enter' }));
    expect(mapOverlay.isOpen).toBe(true);
    input.handleKeyDown(key({ key: 'Escape', code: 'Escape' }));
    expect(doc.activeElement).toBe(hudButton);
  });

  // Paging by key, with no Tab, leaves focus on the viewer itself, so Space still closes it.
  it.each([
    ['ArrowDown', { key: 'ArrowDown', code: 'ArrowDown' }, 2],
    ['PageDown', { key: 'PageDown', code: 'PageDown' }, 2],
    ['>', { key: '>', code: 'Period' }, 2],
    ['.', { key: '.', code: 'Period' }, 2],
    ['ArrowUp', { key: 'ArrowUp', code: 'ArrowUp' }, 0],
    ['PageUp', { key: 'PageUp', code: 'PageUp' }, 0],
    ['<', { key: '<', code: 'Comma' }, 0],
    [',', { key: ',', code: 'Comma' }, 0],
  ])('%s changes the floor, focus stays on the viewer, and Space closes it', (_name, init, floor) => {
    vi.spyOn(engine, 'getVisitedFloors').mockReturnValue([0, 1, 2]);
    mapOverlay.close();
    mapOverlay.open(engine);
    input.handleKeyDown(key(init));
    expect(mapOverlay.viewedFloor).toBe(floor);
    expect(doc.activeElement).toBe(scrim());
    input.handleKeyDown(key({ key: ' ', code: 'Space' }));
    expect(mapOverlay.isOpen).toBe(false);
  });

  // The owner kept these as built ("R and Enter under the map: keep as built", 12 Dec).
  it('with no viewer button focused, R and Enter do nothing and Space closes', () => {
    const turn = engine.turnCount;
    for (const init of [{ key: 'r', code: 'KeyR' }, { key: 'Enter', code: 'Enter' }]) {
      expect(input.handleKeyDown(key(init))).toBe(true);
      expect(mapOverlay.isOpen).toBe(true);
    }
    expect(engine.turnCount).toBe(turn);
    input.handleKeyDown(key({ key: ' ', code: 'Space' }));
    expect(mapOverlay.isOpen).toBe(false);
  });

  // A held key that pressed Close, or closed the viewer with Space, must not repeat into play.
  it.each([
    ['Enter', { key: 'Enter', code: 'Enter' }, true],
    ['NumpadEnter', { key: 'Enter', code: 'NumpadEnter' }, true],
    ['Space on Close', { key: ' ', code: 'Space' }, true],
    ['Space with no button focused', { key: ' ', code: 'Space' }, false],
  ])('%s held: the repeats do nothing, and a fresh press after the key is let go works', (_name, init, onClose) => {
    if (onClose) (doc.getElementById('btn-map-close') as HTMLElement).focus();
    const turn = engine.turnCount;
    input.handleKeyDown(key(init));
    expect(mapOverlay.isOpen).toBe(false);
    for (let i = 0; i < 4; i += 1) input.handleKeyDown(key({ ...init, repeat: true }));
    expect(engine.turnCount).toBe(turn);
    expect(mapOverlay.isOpen).toBe(false);
    // Let go, open again: the same key closes it once more.
    input.handleKeyDown(key({ key: 'm', code: 'KeyM' }));
    expect(mapOverlay.isOpen).toBe(true);
    if (onClose) (doc.getElementById('btn-map-close') as HTMLElement).focus();
    input.handleKeyDown(key(init));
    expect(mapOverlay.isOpen).toBe(false);
  });
});
