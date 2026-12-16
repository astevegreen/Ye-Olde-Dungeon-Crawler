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
