import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest';
import { encodeSaveCode, type CharacterProfile, type ProfileManager } from '../../engine';
import { SaveCodeModal } from '../saveCodeModal';
import { ModalStackManager } from '../modalStack';
import { saveEnvelope } from './saveEnvelope';
import { installDom, removeDom } from '../../../tests/setup/happyDom';

/**
 * The save-code window is a modal on the stack in play (ARCHITECTURE.md §6) and keeps its own
 * keys on the title screen, where there is no stack.
 */

const hero = { id: 'h1', name: 'Sven' } as CharacterProfile;

describe('SaveCodeModal', () => {
  let doc: Document;
  let stack: ModalStackManager;
  let onStack: boolean;
  let modal: SaveCodeModal;
  let importHero: Mock<(...a: any[]) => any>;
  let onRestored: Mock<(...a: any[]) => any>;
  let onClose: Mock<(...a: any[]) => any>;
  let outside: HTMLButtonElement;

  /** Opens the window as main.ts does in play: open, then one stack entry that closes it. */
  const openOnStack = (mode: 'copy' | 'paste' = 'copy') => {
    onStack = true;
    stack.push({ id: 'save-code', get isOpen() { return modal.isOpen(); }, set isOpen(v: boolean) { if (!v) modal.close(); }, handleKeyDown: () => false, close: () => modal.close(), focusRoot: () => modal.focusRoot() });
    modal.open(mode, saveEnvelope('cotw', 2));
  };
  /** A key as a player sends it: to whatever has focus, bubbling to the window and the stack's listener. */
  const send = (key: string, shiftKey = false) => {
    const e = new KeyboardEvent('keydown', { key, code: key, shiftKey, bubbles: true, cancelable: true });
    (doc.activeElement ?? doc.body).dispatchEvent(e);
    return e;
  };
  const paste = (text: string) => {
    (doc.getElementById('savecode-paste-text') as HTMLTextAreaElement).value = text;
    (doc.getElementById('btn-savecode-restore-action') as HTMLElement).click();
  };
  const status = () => doc.getElementById('savecode-status')?.textContent ?? '';

  beforeEach(() => {
    vi.useFakeTimers();
    doc = installDom();
    doc.body.innerHTML = '<div id="app"></div>';
    stack = new ModalStackManager();
    // The game's key handler: every key that reaches the document goes to the stack.
    doc.addEventListener('keydown', (e) => {
      stack.handleKeyDown(e);
    });
    onStack = false;
    importHero = vi.fn(() => hero);
    onRestored = vi.fn();
    onClose = vi.fn();
    modal = new SaveCodeModal({
      profileManager: { importHero, manifest: { name: 'Castle' } } as unknown as ProfileManager,
      activeManifestId: 'cotw',
      onRestored,
      onClose,
      getModalStack: () => (onStack && stack.has('save-code') ? stack : undefined),
    });
    outside = doc.createElement('button');
    doc.body.appendChild(outside);
    outside.focus();
  });
  afterEach(() => {
    vi.useRealTimers();
    removeDom();
  });

  it('shows the code for the active hero', () => {
    modal.open('copy', saveEnvelope('cotw', 2));
    expect(modal.isOpen()).toBe(true);
    expect((doc.getElementById('savecode-copy-text') as HTMLTextAreaElement).value).toBe(encodeSaveCode(saveEnvelope('cotw', 2)));
    expect(status()).toContain('Sven');
  });

  it('Escape on the stack closes it and returns focus', () => {
    openOnStack();
    expect(modal.focusRoot()?.contains(doc.activeElement)).toBe(true);
    send('Escape');
    expect(modal.isOpen()).toBe(false);
    expect(stack.isEmpty()).toBe(true);
    expect(doc.activeElement).toBe(outside);
    expect(onClose).toHaveBeenCalled();
  });

  it('Tab on the stack stays in the window, both ways', () => {
    openOnStack();
    for (const back of [false, false, false, true, true, true, true]) {
      const e = send('Tab', back);
      expect(e.defaultPrevented).toBe(true);
      expect(modal.focusRoot()?.contains(doc.activeElement)).toBe(true);
    }
  });

  it('Enter on the focused Close button closes it', () => {
    openOnStack();
    (doc.getElementById('btn-savecode-close') as HTMLElement).focus();
    send('Enter');
    expect(modal.isOpen()).toBe(false);
  });

  it('off the stack (title screen), Escape closes it and Tab stays inside', () => {
    modal.open('copy', saveEnvelope('cotw', 2));
    // Nothing is focused by hand: the window took focus itself.
    expect(modal.focusRoot()?.contains(doc.activeElement)).toBe(true);
    for (let i = 0; i < 6; i++) {
      expect(send('Tab', i > 3).defaultPrevented).toBe(true);
      expect(modal.focusRoot()?.contains(doc.activeElement)).toBe(true);
    }
    send('Escape');
    expect(modal.isOpen()).toBe(false);
    expect(doc.activeElement).toBe(outside);
  });

  it('opened to paste off the stack, the paste box has focus', () => {
    modal.open('paste');
    expect(doc.activeElement).toBe(doc.getElementById('savecode-paste-text'));
    send('Escape');
    expect(modal.isOpen()).toBe(false);
  });

  it('a second restore within 750 ms keeps one timer: it closes 750 ms after the later one', () => {
    modal.open('paste');
    paste(encodeSaveCode(saveEnvelope('cotw', 2)));
    vi.advanceTimersByTime(500);
    paste(encodeSaveCode(saveEnvelope('cotw', 2)));
    vi.advanceTimersByTime(500);
    expect(modal.isOpen()).toBe(true);
    vi.advanceTimersByTime(250);
    expect(modal.isOpen()).toBe(false);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['nothing pasted', '', 'paste a save code first'],
    ['rubbish', 'zzzz', 'Invalid save code'],
  ])('restoring %s says why and imports nothing', (_name, text, message) => {
    modal.open('paste');
    paste(text);
    expect(status().toLowerCase()).toContain(message.toLowerCase());
    expect(importHero).not.toHaveBeenCalled();
  });

  it('restores a code from this game, then closes after 750 ms', () => {
    modal.open('paste');
    paste(encodeSaveCode(saveEnvelope('cotw', 2)));
    expect(importHero).toHaveBeenCalledTimes(1);
    expect(onRestored).toHaveBeenCalledWith(hero);
    expect(modal.isOpen()).toBe(true);
    vi.advanceTimersByTime(750);
    expect(modal.isOpen()).toBe(false);
  });

  it('the delayed close does not shut a window opened again before it fires', () => {
    modal.open('paste');
    paste(encodeSaveCode(saveEnvelope('cotw', 2)));
    vi.advanceTimersByTime(300);
    modal.open('copy', saveEnvelope('cotw', 2));
    vi.advanceTimersByTime(1000);
    expect(modal.isOpen()).toBe(true);
  });

  it('a code from another game right after a good restore keeps the window open under the warning', () => {
    modal.open('paste');
    paste(encodeSaveCode(saveEnvelope('cotw', 2)));
    vi.advanceTimersByTime(300);
    paste(encodeSaveCode(saveEnvelope('other')));
    expect(doc.getElementById('manifest-mismatch-modal')?.style.display).toBe('flex');
    vi.advanceTimersByTime(750);
    expect(modal.isOpen()).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
  });

  it('closing early cancels the delayed close, so onClose runs once', () => {
    modal.open('paste');
    paste(encodeSaveCode(saveEnvelope('cotw', 2)));
    modal.close();
    vi.advanceTimersByTime(1000);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  describe('a code from another game', () => {
    const otherGame = () => encodeSaveCode(saveEnvelope('other'));

    it('asks first; Escape on the warning cancels it and leaves the window open', () => {
      openOnStack('paste');
      paste(otherGame());
      expect(stack.top()?.id).toBe('manifest-mismatch');
      send('Escape');
      expect(importHero).not.toHaveBeenCalled();
      expect(stack.top()?.id).toBe('save-code');
      expect(modal.isOpen()).toBe(true);
      expect(status()).toContain('another game');
    });

    /** Opens the warning from the window, off the stack, as the title screen does. */
    const warnOffStack = () => {
      modal.open('paste');
      paste(otherGame());
      return doc.getElementById('manifest-mismatch-modal')!;
    };

    it('off the stack, Tab reaches Import anyway even on a second warning, once per press', () => {
      for (let round = 0; round < 2; round++) {
        const warning = warnOffStack();
        expect(warning.contains(doc.activeElement)).toBe(true);
        send('Tab');
        expect(doc.activeElement?.id).toBe('btn-mismatch-import');
        send('Tab');
        expect(doc.activeElement?.id).toBe('btn-mismatch-cancel');
        (doc.getElementById('btn-mismatch-cancel') as HTMLElement).click();
      }
    });

    it('off the stack, Cancel by button gives focus back so Escape then closes the window behind', () => {
      warnOffStack();
      (doc.getElementById('btn-mismatch-cancel') as HTMLElement).click();
      expect(modal.focusRoot()?.contains(doc.activeElement)).toBe(true);
      expect(importHero).not.toHaveBeenCalled();
      send('Escape');
      expect(modal.isOpen()).toBe(false);
    });

    it('off the stack, Escape on the warning cancels it and leaves the window open', () => {
      warnOffStack();
      send('Escape');
      expect(modal.isOpen()).toBe(true);
      expect(modal.focusRoot()?.contains(doc.activeElement)).toBe(true);
      send('Escape');
      expect(modal.isOpen()).toBe(false);
    });

    it('a warning shown off the stack leaves nothing behind to swallow Escape in play', () => {
      warnOffStack();
      (doc.getElementById('btn-mismatch-cancel') as HTMLElement).click();
      modal.close();
      openOnStack('paste');
      paste(otherGame());
      send('Escape');
      expect(stack.top()?.id).toBe('save-code');
      send('Escape');
      expect(stack.isEmpty()).toBe(true);
    });

    it('imports on Import anyway', () => {
      openOnStack('paste');
      paste(otherGame());
      (doc.getElementById('btn-mismatch-import') as HTMLElement).click();
      expect(importHero).toHaveBeenCalledTimes(1);
      expect(onRestored).toHaveBeenCalledWith(hero);
    });
  });
});
