import { describe, it, expect } from 'vitest';
import { keyLabel, keyName, codesLabel } from '../keyLabel';
import { keyChip } from '../html';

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

  // The hint chips write the thin arrows by hand; keyChip draws them as the same triangles.
  it.each([
    ['↑', '▲'],
    ['↓', '▼'],
    ['←', '◀'],
    ['→', '▶'],
    ['PgDn', 'PgDn'],
  ])('keyChip(%s) draws %s', (key, drawn) => {
    expect(keyChip(key)).toBe(`<span class="ui-key">${drawn}</span>`);
  });

  it('joins several keys', () => {
    expect(codesLabel(['ArrowLeft', 'KeyA'])).toBe('◀ / A');
  });

  it('spells Shift out where there is room: a tester read the chip as a plain O (AI playtest round 12)', () => {
    expect(keyName('Shift+KeyO')).toBe('Shift+O');
    expect(keyName('KeyO')).toBe('O');
    expect(codesLabel(['Shift+KeyO', 'F1'])).toBe('Shift+O / F1');
  });
});
