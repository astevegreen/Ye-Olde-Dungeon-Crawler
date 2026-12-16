import { describe, it, expect } from 'vitest';
import { keyLabel, codesLabel } from '../keyLabel';

describe('keyLabel', () => {
  // Courier New draws the arrow glyphs as dashes, so the arrows are triangles (D1-4).
  it.each([
    ['ArrowLeft', '◀'],
    ['ArrowRight', '▶'],
    ['ArrowUp', '▲'],
    ['ArrowDown', '▼'],
    ['Shift+ArrowLeft', '⇧◀'],
  ])('%s reads as %s', (code, label) => {
    expect(keyLabel(code)).toBe(label);
  });

  it('keeps every arrow label one character wide, so a keycap does not grow', () => {
    for (const code of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown']) expect([...keyLabel(code)]).toHaveLength(1);
  });

  it('joins several keys', () => {
    expect(codesLabel(['ArrowLeft', 'KeyA'])).toBe('◀ / A');
  });
});
