import { describe, it, expect, vi, beforeEach, afterEach, type Mock } from 'vitest';
import { createSavePackage, type CharacterProfile, type ProfileManager } from '../../engine';
import { importSaveWithValidation, showManifestMismatchDialog } from '../saveImporter';
import { ModalStackManager } from '../modalStack';
import { KEYS, dialogKeyTools } from './dialogKeys';
import { saveEnvelope } from './saveEnvelope';
import { installDom, removeDom } from '../../../tests/setup/happyDom';

/**
 * `importSaveWithValidation` routes each outcome of a save file (invalid, same game, another
 * game) and the other-game warning is a real modal (ARCHITECTURE.md §6): keys go to it, Escape
 * cancels, Tab stays inside, and focus goes back.
 */

const hero = { id: 'h1', name: 'Sven' } as CharacterProfile;

describe('importSaveWithValidation routing', () => {
  let importHero: Mock<(...a: any[]) => any>;
  let profileManager: ProfileManager;
  let onSuccess: Mock<(...a: any[]) => any>;
  let onError: Mock<(...a: any[]) => any>;
  let onCancel: Mock<(...a: any[]) => any>;
  let doc: Document;
  let stack: ModalStackManager;

  const run = (content: string, extra: { onCancel?: () => void } = {}) =>
    importSaveWithValidation({ content, profileManager, activeManifestId: 'cotw', onSuccess, onError, modalStack: stack, ...extra });

  beforeEach(() => {
    doc = installDom();
    stack = new ModalStackManager();
    importHero = vi.fn(() => hero);
    profileManager = { importHero, manifest: { name: 'Castle' } } as unknown as ProfileManager;
    onSuccess = vi.fn();
    onError = vi.fn();
    onCancel = vi.fn();
  });
  afterEach(removeDom);

  it('reports an unreadable file and imports nothing', () => {
    run('not a save');
    expect(onError).toHaveBeenCalledTimes(1);
    expect(importHero).not.toHaveBeenCalled();
    expect(doc.getElementById('manifest-mismatch-modal')?.style.display ?? 'none').toBe('none');
  });

  it('imports a save from this game at once', () => {
    run(createSavePackage(saveEnvelope('cotw')));
    expect(importHero).toHaveBeenCalledTimes(1);
    expect(onSuccess).toHaveBeenCalledWith(hero);
    expect(stack.isEmpty()).toBe(true);
  });

  it('reports a failing import through onError', () => {
    importHero.mockImplementation(() => {
      throw new Error('storage full');
    });
    run(createSavePackage(saveEnvelope('cotw')));
    expect(onError).toHaveBeenCalledWith('storage full');
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it('asks before importing a save from another game, and imports only on "Import anyway"', () => {
    run(createSavePackage(saveEnvelope('other')));
    expect(importHero).not.toHaveBeenCalled();
    expect(stack.has('manifest-mismatch')).toBe(true);
    (doc.querySelector('#btn-mismatch-import') as HTMLElement).click();
    expect(importHero).toHaveBeenCalledTimes(1);
    expect(onSuccess).toHaveBeenCalledWith(hero);
    expect(stack.isEmpty()).toBe(true);
  });

  it('tells onCancel, when given one, that the player turned the save down', () => {
    run(createSavePackage(saveEnvelope('other')), { onCancel });
    (doc.querySelector('#btn-mismatch-cancel') as HTMLElement).click();
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onError).not.toHaveBeenCalled();
    expect(importHero).not.toHaveBeenCalled();
  });

  it('without onCancel, a refusal is an error', () => {
    run(createSavePackage(saveEnvelope('other')));
    (doc.querySelector('#btn-mismatch-cancel') as HTMLElement).click();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(importHero).not.toHaveBeenCalled();
  });
});

describe('the other-game warning as a modal', () => {
  let doc: Document;
  let stack: ModalStackManager;
  let onConfirm: Mock<(...a: any[]) => any>;
  let onCancel: Mock<(...a: any[]) => any>;
  let outside: HTMLButtonElement;
  const tools = dialogKeyTools(() => doc);

  const open = (withStack: boolean) =>
    showManifestMismatchDialog({ detectedManifestId: 'other', activeGameName: 'Castle', heroName: 'Sven', onConfirm, onCancel, modalStack: withStack ? stack : undefined });
  const send = (key: string, code = key, shiftKey = false) => {
    const e = new KeyboardEvent('keydown', { key, code, shiftKey, bubbles: true, cancelable: true });
    // As a player's key goes: to what has focus, then up to the game's handler.
    (doc.activeElement ?? doc.body).dispatchEvent(e);
    return e;
  };

  beforeEach(() => {
    doc = installDom();
    stack = new ModalStackManager();
    doc.addEventListener('keydown', (e) => {
      stack.handleKeyDown(e);
    });
    onConfirm = vi.fn();
    onCancel = vi.fn();
    outside = doc.createElement('button');
    doc.body.appendChild(outside);
    outside.focus();
  });
  afterEach(removeDom);

  it('takes focus on opening and gives it back when it closes', () => {
    open(true);
    expect(doc.getElementById('manifest-mismatch-modal')?.contains(doc.activeElement)).toBe(true);
    send('Escape');
    expect(doc.activeElement).toBe(outside);
  });

  it('Escape cancels once and takes the key from the game', () => {
    open(true);
    send('Escape');
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
    expect(stack.isEmpty()).toBe(true);
  });

  it('Tab and Shift+Tab stay between its two buttons', () => {
    open(true);
    const root = doc.getElementById('manifest-mismatch-modal')!;
    const seen = new Set<Element | null>();
    for (let i = 0; i < 4; i++) {
      send('Tab');
      expect(root.contains(doc.activeElement)).toBe(true);
      seen.add(doc.activeElement);
    }
    send('Tab', 'Tab', true);
    expect(root.contains(doc.activeElement)).toBe(true);
    expect(seen.size).toBe(2);
  });

  it.each(KEYS)('%s presses the focused button: Import anyway confirms', (code, key) => {
    open(true);
    (doc.querySelector('#btn-mismatch-import') as HTMLElement).focus();
    send(key, code);
    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(onCancel).not.toHaveBeenCalled();
  });

  it.each([
    ['Cancel', '#btn-mismatch-cancel'],
    ['Import anyway', '#btn-mismatch-import'],
  ])('off the stack, %s by button gives focus back before its callback runs', (_name, selector) => {
    let focusInCallback: Element | null = null;
    onConfirm.mockImplementation(() => (focusInCallback = doc.activeElement));
    onCancel.mockImplementation(() => (focusInCallback = doc.activeElement));
    open(false);
    (doc.querySelector(selector) as HTMLElement).click();
    expect(focusInCallback).toBe(outside);
    expect(doc.activeElement).toBe(outside);
  });

  it.each(['Enter', ' '])('off the stack, a held %j on Cancel does not press what takes focus next', (key) => {
    const code = key === ' ' ? 'Space' : 'Enter';
    open(false);
    const keydown = (repeat: boolean) => {
      const e = new KeyboardEvent('keydown', { key, code, repeat, bubbles: true, cancelable: true });
      (doc.activeElement ?? doc.body).dispatchEvent(e);
      return e;
    };
    keydown(false);
    (doc.querySelector('#btn-mismatch-cancel') as HTMLElement).click();
    expect(doc.activeElement).toBe(outside);
    // The auto-repeat lands on the button focus went back to: it is cancelled before it can press it.
    expect(keydown(true).defaultPrevented).toBe(true);
    window.dispatchEvent(new KeyboardEvent('keyup', { key, code, bubbles: true }));
    expect(keydown(false).defaultPrevented).toBe(false);
  });

  it('off the stack, a second warning still takes one Tab per press', () => {
    for (let i = 0; i < 2; i++) {
      open(false);
      expect(doc.activeElement?.id).toBe('btn-mismatch-cancel');
      tools.keydown(['Tab', 'Tab']);
      expect(doc.activeElement?.id).toBe('btn-mismatch-import');
      (doc.querySelector('#btn-mismatch-cancel') as HTMLElement).click();
    }
  });

  it('after an off-stack warning, one on the stack still gets Escape from the stack', () => {
    open(false);
    (doc.querySelector('#btn-mismatch-cancel') as HTMLElement).click();
    onCancel.mockClear();
    open(true);
    send('Escape');
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(stack.isEmpty()).toBe(true);
  });

  it('off the stack, Tab stays inside and Escape cancels and returns focus', () => {
    open(false);
    const root = doc.getElementById('manifest-mismatch-modal')!;
    expect(root.contains(doc.activeElement)).toBe(true);
    for (let i = 0; i < 3; i++) {
      (doc.activeElement as HTMLElement).dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', bubbles: true, cancelable: true }));
      expect(root.contains(doc.activeElement)).toBe(true);
    }
    tools.keydown(['Escape', 'Escape']);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(doc.activeElement).toBe(outside);
  });
});
