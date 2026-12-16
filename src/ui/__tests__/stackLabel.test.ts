import { describe, it, expect } from 'vitest';
import { Item } from '../../engine';
import { rowLabel, stackLabel } from '../stackLabel';
import { cellLabel, groupItemsForDisplay } from '../inventory/itemGroups';

const stack = (name: string, quantity: number) => new Item({ id: name, name, category: 'potion', weight: 5, bulk: 2, quantity });

describe('stackLabel', () => {
  it.each([
    ['Torch', 5, 'Torch ×5'],
    ['Potion of Healing', 12, 'Potion of Healing ×12'],
    ['Iron Sword', 1, 'Iron Sword'],
  ])('%s x%i reads %s and never shows the engine tag', (name, quantity, expected) => {
    const label = stackLabel(stack(name, quantity));
    expect(label).toBe(expected);
    expect(label).not.toContain('(');
  });

  it('a grouped stack reads the same in the cell label', () => {
    const [group] = groupItemsForDisplay([stack('Potion of Healing', 3)]);
    expect(group.displayName).toBe('Potion of Healing ×3');
    expect(cellLabel(group.displayName)).toEqual({ name: 'Healing', quantity: 3 });
  });
});

describe('rowLabel (a shop row of identical stacks)', () => {
  // [item, stack sizes in the row, name, what one press moves]
  it.each([
    ['Iron Sword', [1], 'Iron Sword', undefined],
    ['Iron Sword', [1, 1, 1], 'Iron Sword ×3', undefined],
    ['Torch', [5], 'Torch ×5', undefined],
    ['Torch', [5, 5], 'Torch ×10', 'stacks of 5'],
    ['Torch', [12, 12, 12], 'Torch ×36', 'stacks of 12'],
  ])('%s stacks %j read %s, once, with %s', (name, sizes, expected, perPress) => {
    const label = rowLabel(sizes.map((n) => stack(name, n)));
    expect(label.name).toBe(expected);
    expect(label.perPress).toBe(perPress);
    expect(label.name).not.toContain('(');
    expect(label.name.match(/×/g)?.length ?? 0).toBeLessThanOrEqual(1);
  });
});
