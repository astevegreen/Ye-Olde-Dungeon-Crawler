import { describe, it, expect } from 'vitest';
import { stackLabel } from '../stackLabel';
import { cellLabel } from '../inventory/itemGroups';

describe('stackLabel', () => {
  it.each([
    ['Torch (5x)', 'Torch ×5'],
    ['Potion of Healing (12x)', 'Potion of Healing ×12'],
    ['Iron Sword', 'Iron Sword'],
    ['Torch ×5', 'Torch ×5'],
  ])('%s -> %s', (name, expected) => {
    expect(stackLabel(name)).toBe(expected);
  });

  it('cellLabel reads both the engine tag and the UI form', () => {
    expect(cellLabel('Potion of Healing (3x)')).toEqual({ name: 'Healing', quantity: 3 });
    expect(cellLabel('Potion of Healing ×3')).toEqual({ name: 'Healing', quantity: 3 });
  });
});
