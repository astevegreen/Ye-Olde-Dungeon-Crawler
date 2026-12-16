import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { installDom, removeDom } from '../../../tests/setup/happyDom';
import { CommandPalette } from '../help/commandPalette';

/**
 * W13: the palette (Ctrl+K) opens over the map viewer and the dialogs, so it sits above the
 * dialog layer; F2 and F3 open the diagnostics and feedback dialogs on the system layer, which
 * must stay above it, with no tie. Stacking itself shows only in a browser (e2e/map-viewer.spec.ts).
 */
const css = (name: string): string => readFileSync(`src/ui/styles/${name}`, 'utf8');
const token = (name: string): number => Number(new RegExp(`--ui-z-${name}:\\s*(\\d+)`).exec(css('tokens.css'))?.[1]);

describe('the command palette layer', () => {
  beforeEach(() => {
    installDom();
  });
  afterEach(() => {
    removeDom();
  });

  it('is a scrim of its own on the dialog layer, not a system dialog', () => {
    const palette = new CommandPalette();
    const scrim = document.getElementById('command-palette-modal');
    expect(palette.isOpen).toBe(false);
    expect(scrim?.classList.contains('cp-scrim')).toBe(true);
    expect(scrim?.classList.contains('is-system')).toBe(false);
  });

  it('has a z-index strictly between the dialog and system layers', () => {
    expect(css('dialog.css')).toMatch(/\.ui-scrim\.cp-scrim\s*\{[^}]*z-index:\s*var\(--ui-z-palette\)/);
    expect(token('palette')).toBeGreaterThan(token('dialog'));
    expect(token('palette')).toBeLessThan(token('system'));
  });
});
