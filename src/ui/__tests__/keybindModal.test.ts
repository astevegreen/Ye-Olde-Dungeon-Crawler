import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installDom, removeDom } from '../../../tests/setup/happyDom';
import { KeybindModal } from '../settings/keybindModal';
import { SettingsManager, ACTION_METADATA } from '../settings/settingsManager';
import { InputHandler } from '../../rendering/input-handler';
import { GameEngine, GameMap, MemoryStorage, Player, TILES } from '../../engine';

function makeKey(code: string, repeat = false): KeyboardEvent {
  return {
    code,
    key: code,
    repeat,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
  } as unknown as KeyboardEvent;
}

describe('KeybindModal', () => {
  let doc: Document;
  let storage: MemoryStorage;
  let settingsManager: SettingsManager;
  let modal: KeybindModal;

  beforeEach(() => {
    doc = installDom();

    storage = new MemoryStorage();
    settingsManager = new SettingsManager(storage);
    modal = new KeybindModal({ settingsManager });
  });

  afterEach(() => {
    modal.close();
    removeDom();
  });

  it('implements UIModal interface with id "settings"', () => {
    expect(modal.id).toBe('settings');
    expect(modal.isOpen).toBe(false);
  });

  it('opens and closes DOM element and fires onClose callback', () => {
    const onClose = vi.fn();
    const testModal = new KeybindModal({ settingsManager, onClose });

    testModal.open();
    expect(testModal.isOpen).toBe(true);

    testModal.close();
    expect(testModal.isOpen).toBe(false);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('contains the required movement mode explanations in rendered HTML', () => {
    modal.open();
    const modalEl = doc.getElementById('settings-keybind-modal');
    expect(modalEl).not.toBeNull();

    const html = modalEl!.innerHTML;
    // Exact user requirement text check
    expect(html).toContain('Standard (Arrows, NumPad, WASD, H J K Y N)');
    expect(html).toContain('Micro-Debounce Buffer (Arrow-Key Chording)');
    expect(html).toContain('The \'Hover Ring\' (Mouse Vectoring)');
  });

  it('closes on Escape when not listening for a key', () => {
    modal.open();
    expect(modal.isOpen).toBe(true);

    const escEvent = makeKey('Escape');
    const handled = modal.handleKeyDown(escEvent);
    expect(handled).toBe(true);
    expect(modal.isOpen).toBe(false);
  });

  it('rebinds key and persists in SettingsManager', () => {
    modal.open();

    settingsManager.bindKey('move_n', 'KeyP');
    expect(settingsManager.getCodesForAction('move_n')).toContain('KeyP');
    expect(storage.getItem('yodc_settings')).toContain('KeyP');
  });
});

/** A keydown on `target`, dispatched as the DOM does: `target`'s own listeners first, then it
 *  bubbles to the window (InputHandler's) unless one of them stopped propagation. */
function press(
  target: EventTarget,
  code: string,
  mods: { shiftKey?: boolean; ctrlKey?: boolean; altKey?: boolean; metaKey?: boolean; key?: string } = {}
) {
  const e = new KeyboardEvent('keydown', { code, key: code, repeat: false, bubbles: true, cancelable: true, ...mods });
  const stop = vi.spyOn(e, 'stopPropagation');
  target.dispatchEvent(e);
  return { event: e, stopPropagation: stop };
}

/** Presses the "add key" button of the first action's row, as a click. */
function clickAdd(doc: Document): HTMLElement {
  const list = doc.getElementById('settings-keybind-list')!;
  const addButton = Array.from(list.children[0].children[1].children).at(-1) as HTMLElement;
  addButton.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
  return addButton;
}

/**
 * Settings also opens from the main menu, where InputHandler is disabled, so it takes keys
 * through a listener on its own focus-holding overlay (never a window listener) and stops
 * them there; it pushes and removes its own single stack entry (ARCHITECTURE.md §6). Its old
 * capture-phase window listener plus the stack delivered every key it didn't stop twice.
 */
describe('KeybindModal input', () => {
  let doc: Document;
  let keydownListeners: number; // window keydown listeners added and not yet removed
  let engine: GameEngine;
  let input: InputHandler;
  let settingsManager: SettingsManager;
  let modal: KeybindModal;
  let onClose: ReturnType<typeof vi.fn<() => void>>;
  let onToggleDiagnostics: ReturnType<typeof vi.fn<() => void>>;

  beforeEach(() => {
    doc = installDom();
    keydownListeners = 0;
    const add = window.addEventListener.bind(window);
    const remove = window.removeEventListener.bind(window);
    vi.spyOn(window, 'addEventListener').mockImplementation((type: string, ...rest: unknown[]) => {
      if (type === 'keydown') keydownListeners++;
      (add as (...a: unknown[]) => void)(type, ...rest);
    });
    vi.spyOn(window, 'removeEventListener').mockImplementation((type: string, ...rest: unknown[]) => {
      if (type === 'keydown') keydownListeners--;
      (remove as (...a: unknown[]) => void)(type, ...rest);
    });

    engine = new GameEngine({
      map: new GameMap(10, 10, TILES.FLOOR),
      player: new Player({ position: { x: 5, y: 5 }, stats: { hp: 20, maxHp: 20, attack: 3, defense: 1 } }),
    });
    onToggleDiagnostics = vi.fn<() => void>();
    input = new InputHandler(engine, vi.fn(), undefined, undefined, undefined, onToggleDiagnostics);

    settingsManager = new SettingsManager(new MemoryStorage());
    onClose = vi.fn<() => void>();
    modal = new KeybindModal({ settingsManager, onClose });
    modal.setModalStack(input.modalStack);
  });

  afterEach(() => {
    modal.close();
    input.destroy();
    removeDom();
  });

  const overlay = () => doc.getElementById('settings-keybind-modal')!;

  it('adds no window keydown listener, holds focus, and holds one stack entry', () => {
    modal.open();
    modal.open();

    expect(keydownListeners).toBe(1); // InputHandler's
    expect(doc.activeElement).toBe(overlay());
    expect(input.modalStack.getStackIds()).toEqual(['settings']);
  });

  it('takes a key pressed inside it once, and keeps it from InputHandler', () => {
    modal.open();
    const handle = vi.spyOn(modal, 'handleKeyDown');
    const turn = engine.turnCount;

    const e = press(overlay(), 'ArrowRight');

    expect(handle).toHaveBeenCalledTimes(1);
    expect(e.stopPropagation).toHaveBeenCalled();
    expect(engine.turnCount).toBe(turn);
    expect(modal.isOpen).toBe(true);
  });

  it('takes a key pressed outside it once, through the modal stack', () => {
    modal.open();
    const handle = vi.spyOn(modal, 'handleKeyDown');

    press(doc.body, 'KeyW');

    expect(handle).toHaveBeenCalledTimes(1);
    expect(modal.isOpen).toBe(true);
  });

  it('binds a key InputHandler would claim, pressed right after the list re-renders', () => {
    modal.open();
    const action = ACTION_METADATA.find((m) => m.category === 'Locomotion')!;
    const list = doc.getElementById('settings-keybind-list')!;
    const addButton = Array.from(list.children[0].children[1].children).at(-1) as HTMLElement;

    // The browser focuses the clicked button; the re-render then removes it.
    addButton.focus();
    addButton.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    // Focus is on the redrawn button, inside the overlay, so the next key still reaches it.
    expect(addButton.isConnected).toBe(false);
    const redrawn = doc.activeElement as HTMLElement;
    expect(redrawn.getAttribute('data-add-action')).toBe(action.id);

    // V opens the radial menu in play; here it binds, moving off that action.
    press(redrawn, 'KeyV');

    expect(settingsManager.getCodesForAction(action.id)).toContain('KeyV');
    expect(input.radialMenuOverlay?.isOpen ?? false).toBe(false);
  });

  it('refuses a key the game answers before its bindings, and keeps listening', () => {
    modal.open();
    const action = ACTION_METADATA.find((m) => m.category === 'Locomotion')!;
    clickAdd(doc);

    // F2 opens Diagnostics before anything reads the bindings: movement can't have it.
    press(overlay(), 'F2');
    expect(settingsManager.getCodesForAction(action.id)).not.toContain('F2');
    expect(onToggleDiagnostics).not.toHaveBeenCalled();
    expect(doc.getElementById('settings-status')?.textContent).toContain('F2 opens Diagnostics');

    // Still listening: the next key binds.
    press(overlay(), 'KeyV');
    expect(settingsManager.getCodesForAction(action.id)).toContain('KeyV');
  });

  /** Opens the modal listening for a key for the first movement action. */
  function listenOnFirstMove(): string {
    modal.open();
    const action = ACTION_METADATA.find((m) => m.category === 'Locomotion')!;
    clickAdd(doc);
    return action.id;
  }
  const status = () => doc.getElementById('settings-status')?.textContent ?? '';

  it('binds a Shift chord as the chord, not the Shift key that starts it (R-ui-8)', () => {
    const actionId = listenOnFirstMove();

    press(overlay(), 'ShiftLeft', { shiftKey: true });
    expect(settingsManager.getCodesForAction(actionId)).not.toContain('ShiftLeft');
    press(overlay(), 'KeyV', { shiftKey: true });

    expect(settingsManager.getCodesForAction(actionId)).toContain('Shift+KeyV');
    expect(settingsManager.getActionForCode('KeyV')).toBe('radial_menu');
    expect(status()).toContain('Shift+V');
  });

  it.each([
    ['Period', '>', 'Shift+. climbs stairs, so it can\'t be'],
    ['IntlBackslash', '>', 'climbs stairs, so it can\'t be'], // a German keyboard's >
    ['Quote', '~', 'opens Diagnostics, so it can\'t be'], // a UK keyboard's ~
  ])('refuses %s typed as "%s" in the key screen, and keeps listening', (code, key, words) => {
    const actionId = listenOnFirstMove();

    press(overlay(), code, { shiftKey: true, key });

    expect(settingsManager.getCodesForAction(actionId)).not.toContain(`Shift+${code}`);
    expect(status()).toContain(words);
    expect(status()).not.toContain('Shift or not');
    press(overlay(), 'KeyV');
    expect(settingsManager.getCodesForAction(actionId)).toContain('KeyV');
  });

  it('refuses a Ctrl, Alt or Cmd chord, which the browser keeps, and keeps listening (R-ui-8)', () => {
    const actionId = listenOnFirstMove();

    for (const mod of ['ctrlKey', 'altKey', 'metaKey'] as const) {
      press(overlay(), 'ControlLeft', { [mod]: true });
      press(overlay(), 'KeyV', { [mod]: true });
      expect(settingsManager.getCodesForAction(actionId)).not.toContain('KeyV');
      expect(status()).toMatch(/Ctrl, Alt and Cmd/);
    }

    press(overlay(), 'KeyV');
    expect(settingsManager.getCodesForAction(actionId)).toContain('KeyV');
  });

  it('refuses a Shift chord on a key the game answers first, as it refuses the key (R-ui-8)', () => {
    const actionId = listenOnFirstMove();

    press(overlay(), 'KeyC', { shiftKey: true });
    expect(settingsManager.getCodesForAction(actionId)).not.toContain('Shift+KeyC');
    expect(status()).toContain('C closes a door');
  });

  it('closes on Escape once: hidden, off the stack, onClose once', () => {
    modal.open();

    press(overlay(), 'Escape');

    expect(modal.isOpen).toBe(false);
    expect(overlay().style.display).toBe('none');
    expect(input.modalStack.isEmpty()).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  // The stack clears isOpen before it calls close(); the window must still hide.
  it('hides its window when the modal stack closes it', () => {
    modal.open();

    input.modalStack.closeAll();

    expect(overlay().style.display).toBe('none');
    expect(modal.isOpen).toBe(false);
    expect(onClose).toHaveBeenCalledTimes(1);

    modal.open();
    expect(overlay().style.display).toBe('flex');
    expect(input.modalStack.getStackIds()).toEqual(['settings']);
  });
});
