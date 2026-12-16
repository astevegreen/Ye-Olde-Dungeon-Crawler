import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { showToast } from '../toast';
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

  /** An element standing in for a part of the page, with the bottom edge it would be laid out at. */
  const part = (selector: string, bottom: number): HTMLElement => {
    const el = document.createElement('div');
    if (selector.startsWith('#')) el.id = selector.slice(1);
    else el.className = selector.slice(1);
    el.getBoundingClientRect = () => ({ bottom }) as DOMRect;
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

  it('keeps to the HUD header when a window\'s title row is higher, or hidden', () => {
    part('#game-header-bar', 96);
    part('.cm-tabs', 40);
    part('.ui-dialog-head', 0); // a closed dialog lays out to nothing

    showToast('Level 3!');

    expect(top()).toBe('104px');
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
