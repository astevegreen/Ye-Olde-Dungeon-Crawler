import { describe, it, expect, vi } from 'vitest';
import { Container, Item } from '../../../engine';
import { ItemInspector } from '../itemInspector';
import { column3Options, packOptions, slotOptions, type MenuHost } from '../inventoryMenus';

function thing(id: string, extra: Partial<ConstructorParameters<typeof Item>[0]> = {}): Item {
  return new Item({ id, name: 'Trinket', category: 'misc', weight: 100, bulk: 50, ...extra });
}

function fakeHost(over: Partial<MenuHost> = {}): MenuHost & { dispatch: ReturnType<typeof vi.fn> } {
  return {
    engine: () => undefined,
    inspector: new ItemInspector(),
    activeContainer: () => null,
    column3Source: () => 'ground',
    slotsFor: () => [],
    dispatch: vi.fn(),
    zapWand: vi.fn(),
    takeFromColumn3: vi.fn(),
    pushContainer: vi.fn(),
    openSplitDialog: vi.fn(),
    openDropDialog: vi.fn(),
    ...over,
  } as MenuHost & { dispatch: ReturnType<typeof vi.fn> };
}

const labels = (options: { label: string }[]) => options.map((o) => o.label);

describe('packOptions', () => {
  it('offers junk, drop and inspect for a plain item', () => {
    expect(labels(packOptions(fakeHost(), thing('a')))).toEqual(['Mark as junk', 'Drop', 'Inspect']);
  });

  it('offers Equip when the item fits a slot, and Split and Drop dialogs for a stack', () => {
    const host = fakeHost({ slotsFor: () => ['weapon'] });
    const stack = thing('s', { quantity: 5 });
    const options = packOptions(host, stack);
    expect(labels(options)).toEqual(['Equip', 'Split stack…', 'Mark as junk', 'Drop', 'Inspect']);
    options[0].run();
    expect(host.dispatch).toHaveBeenCalledWith({ type: 'equip_item', payload: { itemId: 's' } });
    options[3].run();
    expect(host.openDropDialog).toHaveBeenCalledWith(stack);
  });

  it('adds Put in container only while a container is open', () => {
    const chest = new Container({ id: 'chest', name: 'Chest', category: 'container', containerType: 'chest', weight: 1, bulk: 1, maxWeightCapacity: 100, maxBulkCapacity: 100 });
    const host = fakeHost({ activeContainer: () => chest });
    expect(labels(packOptions(host, thing('a')))).toContain('Put in container');
  });

  it('opens a carried container instead of equipping it', () => {
    const chest = new Container({ id: 'chest', name: 'Chest', category: 'container', containerType: 'chest', weight: 1, bulk: 1, maxWeightCapacity: 100, maxBulkCapacity: 100 });
    const host = fakeHost({ slotsFor: () => ['back'] });
    const options = packOptions(host, chest);
    expect(options[0].label).toBe('Open');
    options[0].run();
    expect(host.pushContainer).toHaveBeenCalledWith(chest, 'backpack');
  });
});

describe('column3Options', () => {
  it('picks up from the ground and takes from an open container', () => {
    expect(labels(column3Options(fakeHost(), thing('a')))).toEqual(['Pick up', 'Inspect']);
    expect(labels(column3Options(fakeHost({ column3Source: () => 'container' }), thing('a')))).toEqual(['Take', 'Inspect']);
  });

  it('takes back from the companion', () => {
    const host = fakeHost({ column3Source: () => 'companion' });
    const item = thing('a');
    const options = column3Options(host, item);
    expect(labels(options)).toEqual(['Take back', 'Inspect']);
    options[0].run();
    expect(host.takeFromColumn3).toHaveBeenCalledWith(item);
  });
});

describe('slotOptions', () => {
  it('offers Unequip, Inspect and Drop for worn gear', () => {
    const host = fakeHost();
    const options = slotOptions(host, thing('a'), 'head');
    expect(labels(options)).toEqual(['Unequip', 'Inspect', 'Drop']);
    options[0].run();
    expect(host.dispatch).toHaveBeenCalledWith({ type: 'unequip_item', payload: { slot: 'head' } });
  });
});
