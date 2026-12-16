import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { GameEngine, GameMap, Player, TILES, type CharacterProfile, type ProfileManager } from '../../engine';
import { InputHandler } from '../../rendering/input-handler';
import { SaveQuitModal } from '../saveQuitModal';
import { installDom, removeDom } from '../../../tests/setup/happyDom';

const keydown = (code: string, key = code) => new KeyboardEvent('keydown', { code, key, bubbles: true, cancelable: true });

/**
 * Save & Quit opens only in game, so it takes keys only through the modal stack, which
 * InputHandler's window listener routes to (ARCHITECTURE.md §6). Its own window listener
 * was a second path that delivered every key to handleKeyDown twice.
 */
describe('SaveQuitModal input', () => {
  let win: Window;
  let doc: Document;
  let keydownListeners: Set<unknown>;
  let input: InputHandler;
  let engine: GameEngine;
  let modal: SaveQuitModal;
  let onResume: ReturnType<typeof vi.fn<() => void>>;
  const profile = { id: 'hero', name: 'Hero' } as CharacterProfile;

  beforeEach(() => {
    doc = installDom();
    win = window;
    // Counts the keydown listeners on the window, through its own add and remove.
    keydownListeners = new Set();
    const add = win.addEventListener.bind(win);
    const remove = win.removeEventListener.bind(win);
    win.addEventListener = ((type: string, fn: never, opts?: never) => {
      if (type === 'keydown') keydownListeners.add(fn);
      add(type, fn, opts);
    }) as typeof win.addEventListener;
    win.removeEventListener = ((type: string, fn: never, opts?: never) => {
      if (type === 'keydown') keydownListeners.delete(fn);
      remove(type, fn, opts);
    }) as typeof win.removeEventListener;

    engine = new GameEngine({
      map: new GameMap(10, 10, TILES.FLOOR),
      player: new Player({ position: { x: 5, y: 5 }, stats: { hp: 20, maxHp: 20, attack: 3, defense: 1 } }),
    });
    input = new InputHandler(engine, vi.fn());

    // Wired as main.ts wires it: onResume removes the stack entry.
    onResume = vi.fn(() => {
      input.modalStack.remove('save-quit');
    });
    modal = new SaveQuitModal({
      profileManager: {} as ProfileManager,
      onSaveAndExit: vi.fn(),
      onResume,
    });
  });

  afterEach(() => {
    input.destroy();
    removeDom();
  });

  const openAsMainDoes = () => {
    modal.open(engine, profile);
    input.modalStack.push(modal);
  };
  const overlay = () => doc.getElementById('save-quit-modal') as HTMLElement;

  it('holds one stack entry and adds no window keydown listener of its own', () => {
    openAsMainDoes();

    expect(input.modalStack.getStackIds()).toEqual(['save-quit']);
    expect(keydownListeners.size).toBe(1); // InputHandler's
  });

  it('delivers each key to handleKeyDown once and keeps it from the simulation', () => {
    openAsMainDoes();
    const handle = vi.spyOn(modal, 'handleKeyDown');
    const turn = engine.turnCount;

    win.dispatchEvent(keydown('KeyW', 'w'));

    expect(handle).toHaveBeenCalledTimes(1);
    expect(engine.turnCount).toBe(turn);
    expect(modal.isOpen).toBe(true);
  });

  it('closes on one Escape, resumes once, and leaves the stack empty', () => {
    openAsMainDoes();
    const handle = vi.spyOn(modal, 'handleKeyDown');

    win.dispatchEvent(keydown('Escape'));

    expect(handle).toHaveBeenCalledTimes(1);
    expect(onResume).toHaveBeenCalledTimes(1);
    expect(overlay().style.display).toBe('none');
    expect(input.modalStack.isEmpty()).toBe(true);
  });

  // A held Escape closes Settings, Help or the save code, and the pause menu returns: the
  // key's auto-repeat must not close it again at once.
  it('ignores the auto-repeat of an Escape, and closes on a fresh press', () => {
    openAsMainDoes();

    win.dispatchEvent(new KeyboardEvent('keydown', { code: 'Escape', key: 'Escape', repeat: true, bubbles: true, cancelable: true }));
    expect(modal.isOpen).toBe(true);
    expect(onResume).not.toHaveBeenCalled();

    win.dispatchEvent(keydown('Escape'));
    expect(modal.isOpen).toBe(false);
    expect(onResume).toHaveBeenCalledTimes(1);
  });

  it('resumes once when the Resume button closes it', () => {
    openAsMainDoes();

    overlay().querySelector<HTMLElement>('#btn-savequit-resume')!.click();

    expect(onResume).toHaveBeenCalledTimes(1);
    expect(input.modalStack.isEmpty()).toBe(true);
  });

  // The window each button opens registers on the stack itself (main.ts wires the openers);
  // save & quit must be off the stack by then, so the new window's entry is the only one.
  it.each(['#btn-savequit-settings', '#btn-savequit-help', '#btn-savequit-copy-code'])(
    '%s closes it and leaves the stack before its opener runs',
    (button) => {
      const seen: Array<{ stack: string[]; open: boolean; envelope?: unknown }> = [];
      const record = (envelope?: unknown) =>
        seen.push({ stack: input.modalStack.getStackIds(), open: modal.isOpen, envelope });
      modal = new SaveQuitModal({
        profileManager: {} as ProfileManager,
        onSaveAndExit: vi.fn(),
        onResume,
        onOpenSettings: () => record(),
        onOpenHelp: () => record(),
        onOpenSaveCode: (envelope) => record(envelope),
      });
      openAsMainDoes();

      overlay().querySelector<HTMLElement>(button)!.click();

      expect(seen).toHaveLength(1);
      expect(seen[0]).toMatchObject({ stack: [], open: false });
      if (button === '#btn-savequit-copy-code') {
        expect(seen[0].envelope).toMatchObject({ data: expect.anything() });
      }
      expect(onResume).toHaveBeenCalledTimes(1);
    }
  );

  // The stack clears isOpen before it calls close(); the window must still hide.
  it('hides its window when the modal stack closes it', () => {
    openAsMainDoes();

    input.modalStack.closeAll();

    expect(overlay().style.display).toBe('none');
    expect(modal.isOpen).toBe(false);
    expect(onResume).toHaveBeenCalledTimes(1);

    openAsMainDoes();
    expect(overlay().style.display).toBe('flex');
    expect(input.modalStack.getStackIds()).toEqual(['save-quit']);
  });
});
