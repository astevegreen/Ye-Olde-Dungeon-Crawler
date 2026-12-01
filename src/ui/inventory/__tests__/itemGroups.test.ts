import { describe, it, expect } from 'vitest';
import { Container, Item, PotionItem } from '../../../engine';
import { cellLabel, groupItemsForDisplay, matchesFilter } from '../itemGroups';

function thing(id: string, extra: Partial<ConstructorParameters<typeof Item>[0]> = {}): Item {
  return new Item({ id, name: 'Trinket', category: 'misc', weight: 100, bulk: 50, ...extra });
}

describe('cellLabel', () => {
  it('drops a one-word kind and reads the stack count', () => {
    expect(cellLabel('Potion of Healing (3x)')).toEqual({ name: 'Healing', quantity: 3 });
    expect(cellLabel('Scroll of the Dawn')).toEqual({ name: 'Dawn', quantity: 1 });
  });

  it('keeps an equipment name whole', () => {
    expect(cellLabel('Heartwood Longsword +4 of Lightning').name).toBe('Heartwood Longsword +4 of Lightning');
  });
});

describe('groupItemsForDisplay', () => {
  it('stacks identical items into one cell with a count', () => {
    const groups = groupItemsForDisplay([thing('a'), thing('b'), thing('c', { name: 'Pebble' })]);
    expect(groups).toHaveLength(2);
    expect(groups[0].items.map((i) => i.id)).toEqual(['a', 'b']);
    expect(groups[0].totalWeight).toBe(200);
  });

  it('never merges a container with anything', () => {
    const box = () => new Container({ id: 'box', name: 'Box', category: 'container', containerType: 'chest', weight: 10, bulk: 5, maxWeightCapacity: 100, maxBulkCapacity: 100 });
    expect(groupItemsForDisplay([box(), box()])).toHaveLength(2);
  });
});

describe('matchesFilter', () => {
  it('passes everything under "all"', () => {
    expect(matchesFilter(thing('a'), 'all')).toBe(true);
  });

  it('sorts gear from other items by category', () => {
    expect(matchesFilter(thing('a', { category: 'weapon' }), 'gear')).toBe(true);
    expect(matchesFilter(thing('b'), 'gear')).toBe(false);
  });

  it('counts a potion as a consumable', () => {
    const potion = new PotionItem({ id: 'p', name: 'Potion', category: 'potion', weight: 10, bulk: 5 } as ConstructorParameters<typeof PotionItem>[0]);
    expect(matchesFilter(potion, 'consumable')).toBe(true);
    expect(matchesFilter(thing('b'), 'consumable')).toBe(false);
  });

  it('calls an item valuable by id or by known value', () => {
    expect(matchesFilter(thing('gold-pile'), 'valuable')).toBe(true);
    expect(matchesFilter(thing('rock'), 'valuable')).toBe(false);
  });
});
