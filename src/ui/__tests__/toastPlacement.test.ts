import { describe, it, expect, beforeEach, afterEach } from 'vitest';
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
});
