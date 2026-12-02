import { describe, it, expect, vi } from 'vitest';
import { Container, type GameEngine, Item, ScrollItem, WandItem } from '../../../engine';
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

const chestOf = (id: string) =>
  new Container({ id, name: 'Chest', category: 'container', containerType: 'chest', weight: 1, bulk: 1, maxWeightCapacity: 100, maxBulkCapacity: 100 });

/** Finds the option with this label and runs it, failing the test when the menu lacks it. */
function runOption(options: { label: string; run(): void }[], label: string): void {
  const option = options.find((o) => o.label === label);
  expect(option, `menu offers ${label}`).toBeDefined();
  option?.run();
}

describe('options run against the state at the time they run', () => {
  it('Take loots the container open when the option runs, not when the menu was built', () => {
    let open: Container | null = chestOf('first');
    const host = fakeHost({ column3Source: () => 'container', activeContainer: () => open });
    const item = thing('gem');
    const options = column3Options(host, item);
    open = chestOf('second');
    runOption(options, 'Take');
    expect(host.dispatch).toHaveBeenCalledWith({ type: 'loot_container', payload: { container: open, item } });
  });

  it('Take falls back to picking up when no container is open any more', () => {
    let open: Container | null = chestOf('first');
    const host = fakeHost({ column3Source: () => 'container', activeContainer: () => open });
    const options = column3Options(host, thing('gem'));
    open = null;
    runOption(options, 'Take');
    expect(host.dispatch).toHaveBeenCalledWith({ type: 'pickup_item', payload: { itemId: 'gem' } });
  });

  it('Pick up dispatches pickup_item from the ground', () => {
    const host = fakeHost();
    runOption(column3Options(host, thing('gem')), 'Pick up');
    expect(host.dispatch).toHaveBeenCalledWith({ type: 'pickup_item', payload: { itemId: 'gem' } });
  });

  it('Open pushes a ground container', () => {
    const host = fakeHost();
    const chest = chestOf('chest');
    const options = column3Options(host, chest);
    expect(labels(options)).toEqual(['Open', 'Pick up', 'Inspect']);
    runOption(options, 'Open');
    expect(host.pushContainer).toHaveBeenCalledWith(chest, 'ground');
  });
});

describe('pack options that act', () => {
  const scroll = new ScrollItem({ id: 'scr', name: 'Scroll of Identify', spellId: 'identify', identified: true });
  const wand = new WandItem({ id: 'wnd', name: 'Wand of Fire', spellId: 'fireball', charges: 5, maxCharges: 10 });

  it.each([
    ['Read', scroll, { type: 'read_scroll', payload: { itemId: 'scr' } }],
    ['Mark as junk', thing('rock'), { type: 'mark_junk', payload: { itemId: 'rock' } }],
    ['Not junk', thing('junk', { junk: true }), { type: 'mark_junk', payload: { itemId: 'junk' } }],
  ])('%s dispatches its command and clears the selection', (label, item, command) => {
    const host = fakeHost();
    const clear = vi.spyOn(host.inspector, 'clearSelection');
    runOption(packOptions(host, item), label);
    expect(host.dispatch).toHaveBeenCalledWith(command);
    expect(clear).toHaveBeenCalled();
  });

  it('Zap hands the wand to the host and clears the selection', () => {
    const host = fakeHost();
    const clear = vi.spyOn(host.inspector, 'clearSelection');
    runOption(packOptions(host, wand), 'Zap');
    expect(host.zapWand).toHaveBeenCalledWith(wand);
    expect(clear).toHaveBeenCalled();
  });

  it('Give to companion shows only with a companion, and transfers the item', () => {
    expect(labels(packOptions(fakeHost(), thing('a')))).not.toContain('Give to companion');
    const engine = { companion: {}, player: { inventory: { primaryPack: chestOf('pack') } } } as unknown as GameEngine;
    const host = fakeHost({ engine: () => engine });
    runOption(packOptions(host, thing('a')), 'Give to companion');
    expect(host.dispatch).toHaveBeenCalledWith({ type: 'transfer_to_companion', payload: { itemId: 'a' } });
  });
});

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

  it('offers only Inspect for the worn pack', () => {
    const pack = chestOf('pack');
    const engine = { player: { inventory: { primaryPack: pack } } } as unknown as GameEngine;
    expect(labels(slotOptions(fakeHost({ engine: () => engine }), pack, 'back'))).toEqual(['Inspect']);
  });
});
