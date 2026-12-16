import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { installDom, removeDom } from '../../../tests/setup/happyDom';
import { CommandPalette } from '../help/commandPalette';

/** W13: the palette (Ctrl+K) opens over the map viewer, so it sits on the system layer, above the dialog layer. */
describe('the command palette layer', () => {
  beforeEach(() => {
    installDom();
  });
  afterEach(() => {
    removeDom();
  });

  it('is drawn on the system layer, above dialogs such as the map viewer', () => {
    const palette = new CommandPalette();
    const scrim = document.getElementById('command-palette-modal');
    expect(palette.isOpen).toBe(false);
    expect(scrim?.classList.contains('is-system')).toBe(true);
    expect(scrim?.classList.contains('cp-scrim')).toBe(true);
  });
});
