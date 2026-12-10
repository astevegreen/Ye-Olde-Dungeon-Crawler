import { describe, it, expect } from 'vitest';
import { Item } from '../../engine';
import { stackLabel } from '../stackLabel';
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
