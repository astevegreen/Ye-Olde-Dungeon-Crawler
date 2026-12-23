import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { replaceToasts, showToast } from '../toast';
import { ModalStackManager } from '../modalStack';
import { installDom, removeDom } from '../../../tests/setup/happyDom';

describe('toast placement', () => {
  beforeEach(() => {
    installDom();
  });
  afterEach(() => {
    document.getElementById('retro-toast-container')?.remove();
    removeDom();
  });

  const top = () => document.getElementById('retro-toast-container')!.style.top;

  it('keeps the corner when no HUD header is showing', () => {
    showToast('Hello');
    expect(top()).toBe('20px');
  });

  it('sits below the HUD header, clear of the Stairs button and the minimap header', () => {
    const header = document.createElement('div');
    header.id = 'game-header-bar';
    header.getBoundingClientRect = () => ({ bottom: 96 }) as DOMRect;
    document.body.appendChild(header);

    showToast('Level 3! 2 points to spend');

    expect(top()).toBe('104px');
  });

  /** An element standing in for a part of the page, with the box it would be laid out at: by
   *  default a row 40px tall spanning most of the width, so it reaches the toast's place. */
  const part = (selector: string, bottom: number, box: { top?: number; left?: number; right?: number } = {}): HTMLElement => {
    const el = document.createElement('div');
    if (selector.startsWith('#')) el.id = selector.slice(1);
    else el.className = selector.slice(1);
    const rect = { top: bottom - 40, left: 10, right: window.innerWidth - 10, ...box, bottom };
    el.getBoundingClientRect = () => rect as DOMRect;
    document.body.appendChild(el);
    return el;
  };

  // An open window's title row (tabs and the X) must stay clear, as the HUD header does.
  it.each([
    ['the character menu\'s tab row', '.cm-tabs'],
    ['a dialog\'s title row (shop, pause menu)', '.ui-dialog-head'],
  ])('sits below %s when that is lower than the HUD header', (_name, selector) => {
    part('#game-header-bar', 96);
    part(selector, 140);

    showToast('Level 3!');

    expect(top()).toBe('148px');
  });

  // AI playtest round 11: the level-up toast covered the minimap at the sidebar's top.
  describe('beside the sidebar', () => {
    const right = () => document.getElementById('retro-toast-container')!.style.right;
    const sidebar = (left: number, width: number) => {
      const el = part('#combat-sidebar', 700, { top: 90, left, right: left + width });
      const rect = el.getBoundingClientRect();
      el.getBoundingClientRect = () => ({ ...rect, width }) as DOMRect;
    };

    it('stands to its left, off the minimap', () => {
      part('#game-header-bar', 96);
      sidebar(window.innerWidth - 300, 300);
      showToast('Level 3!');
      expect(right()).toBe('308px');
    });

    it('keeps the right edge while a window is open: the minimap is behind it, and the window\'s text is not', async () => {
      part('#game-header-bar', 96);
      sidebar(window.innerWidth - 300, 300);
      showToast('Level 3!');
      const stack = new ModalStackManager();
      const head = part('.ui-dialog-head', 120, { left: 300, right: window.innerWidth - 300 });
      stack.push({ id: 'shop', isOpen: false, handleKeyDown: () => true, close: () => head.remove() });
      await Promise.resolve();
      expect(right()).toBe('20px');
      stack.remove('shop');
      await Promise.resolve();
      expect(right()).toBe('308px');
    });

    it('keeps the right edge when it is hidden, or takes the whole width', () => {
      part('#game-header-bar', 96);
      sidebar(0, 0);
      showToast('Level 3!');
      expect(right()).toBe('20px');
      document.getElementById('combat-sidebar')!.remove();
      sidebar(0, window.innerWidth);
      showToast('Level 4!');
      expect(right()).toBe('20px');
    });
  });

  it('keeps to the HUD header when a window\'s title row is higher, or hidden', () => {
    part('#game-header-bar', 96);
    part('.cm-tabs', 40);
    part('.ui-dialog-head', 0); // a closed dialog lays out to nothing

    showToast('Level 3!');

    expect(top()).toBe('104px');
  });

  // A dialog centred lower down (Load a saved game) has nothing to do with the toast's place:
  // pulling the toast down to it would cover the first save's Delete button.
  it.each([
    ['lower down the screen', { top: 300 }],
    ['over on the left', { left: 0, right: 100 }],
  ])('ignores a window\'s title row %s', (_name, box) => {
    part('#game-header-bar', 96);
    part('.ui-dialog-head', 340, box);

    showToast('Level 3!');

    expect(top()).toBe('104px');
  });

  // The usual route: a toast shows on the map, then E opens the Character tab over its place.
  it('places a showing toast again when a window opens, and when it closes', async () => {
    part('#game-header-bar', 96);
    showToast('Level 3! E opens the Character tab');
    expect(top()).toBe('104px');

    const stack = new ModalStackManager();
    const tabs = part('.cm-tabs', 150);
    const menu = { id: 'character-menu', isOpen: false, handleKeyDown: () => true, close: () => tabs.remove() };
    stack.push(menu);
    await Promise.resolve();
    expect(top()).toBe('158px');

    stack.remove('character-menu');
    await Promise.resolve();
    expect(top()).toBe('104px');
  });

  it('does nothing about toasts when none is showing', async () => {
    part('#game-header-bar', 96);
    showToast('gone');
    document.getElementById('retro-toast-container')!.replaceChildren();
    document.getElementById('retro-toast-container')!.style.top = '5px';

    new ModalStackManager().push({ id: 'x', isOpen: false, handleKeyDown: () => true, close: () => undefined });
    await Promise.resolve();

    expect(top()).toBe('5px');
  });

  it('leaves a container from another page alone', async () => {
    showToast('old page');
    const old = document.getElementById('retro-toast-container')!;
    old.style.top = '5px';

    // The container now belongs to another document, as one left by an earlier page does.
    Object.defineProperty(old, 'ownerDocument', { value: {} });
    replaceToasts();
    await Promise.resolve();

    expect(old.style.top).toBe('5px');
  });

  it('uses the lowest of several open title rows, with the zoom correction', () => {
    part('#game-header-bar', 96);
    part('.cm-tabs', 120);
    part('.ui-dialog-head', 200);
    const zoomed = vi.spyOn(globalThis, 'getComputedStyle').mockReturnValue({ zoom: '2' } as unknown as CSSStyleDeclaration);

    showToast('Level 3!');
    zoomed.mockRestore();

    expect(top()).toBe('108px');
  });

  it('divides the header edge by the UI zoom, which scales the container\'s own pixels', () => {
    const header = document.createElement('div');
    header.id = 'game-header-bar';
    header.getBoundingClientRect = () => ({ bottom: 96 }) as DOMRect;
    document.body.appendChild(header);
    showToast('first'); // creates the container
    const container = document.getElementById('retro-toast-container')!;
    const zoomed = vi.spyOn(globalThis, 'getComputedStyle').mockReturnValue({ zoom: '2' } as unknown as CSSStyleDeclaration);

    showToast('second');
    zoomed.mockRestore();

    expect(container.style.top).toBe('56px');
  });

  it('places it again when the window is resized', () => {
    const header = document.createElement('div');
    header.id = 'game-header-bar';
    let bottom = 96;
    header.getBoundingClientRect = () => ({ bottom }) as DOMRect;
    document.body.appendChild(header);
    showToast('hello');

    bottom = 140;
    window.dispatchEvent(new Event('resize'));

    expect(top()).toBe('148px');
  });
});
