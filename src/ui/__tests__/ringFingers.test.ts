import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installDom, removeDom } from '../../../tests/setup/happyDom';
import { GameEngine, GameMap, Item, Player, type EquipmentSlot } from '../../engine';
import type { GameState } from '../characterMenu/gameState';
import { InventoryTab } from '../inventory/inventoryTab';

/**
 * With a ring on each hand, a new ring always replaced the left one, wherever it was dropped;
 * a cursed left ring refused it though the right hand was free to change.
 */
let engine: GameEngine;
let player: Player;
let tab: InventoryTab;
let el: HTMLElement;

const ring = (id: string) => new Item({ id, name: id, category: 'ring', slot: 'fingerLeft', weight: 5, bulk: 5, identified: true });
const on = (slot: EquipmentSlot) => player.inventory.paperdoll.getItem(slot)?.id ?? null;
const fingers = () => [on('fingerLeft'), on('fingerRight')];
const slotIndex = (id: EquipmentSlot) => player.inventory.paperdoll.getSlotDefinitions().findIndex((d) => d.id === id);
const key = (code: string) => ({ code, key: code, shiftKey: false, preventDefault: () => {} }) as unknown as KeyboardEvent;

function wear(left: string | null, right: string | null): void {
  if (left) player.inventory.paperdoll.equip(ring(left), 'fingerLeft');
  if (right) player.inventory.paperdoll.equip(ring(right), 'fingerRight');
}
const curse = (slot: EquipmentSlot) => {
  player.inventory.paperdoll.getItem(slot)!.modifiers = [{ id: 'c', name: 'Cursed', alignment: 'negative', category: 'cursed', binds: true }];
};

/** Drags the pack's first cell onto an element of the figure, as a mouse does. */
function dragOnto(selector: string): void {
  tab.onActivate({ engine, worldState: engine.worldState, player, map: engine.map } as unknown as GameState);
  el.querySelector('[data-panel="backpack"] [data-cell]')!.dispatchEvent(new Event('dragstart', { bubbles: true, cancelable: true }));
  el.querySelector(selector)!.dispatchEvent(new Event('drop', { bubbles: true, cancelable: true }));
}

beforeEach(() => {
  el = installDom().createElement('div');
  player = new Player({ id: 'hero', name: 'Hero', position: { x: 5, y: 5 } });
  engine = new GameEngine({ map: GameMap.createBoxRoom(10, 10), player });
  player.inventory.primaryPack.addItem(ring('new'));
  tab = new InventoryTab();
  tab.mount(el);
  tab.onActivate({ engine, worldState: engine.worldState, player, map: engine.map } as unknown as GameState);
});
afterEach(() => removeDom());

describe('a ring dropped on the figure', () => {
  it.each([
    { where: 'the left finger', slot: 'fingerLeft', expected: ['new', 'b'] },
    { where: 'the right finger', slot: 'fingerRight', expected: ['a', 'new'] },
  ])('goes on $where when dropped there', ({ slot, expected }) => {
    wear('a', 'b');
    dragOnto(`[data-slot-id="${slot}"]`);
    expect(fingers()).toEqual(expected);
  });

  it('goes on a free finger when dropped anywhere else', () => {
    wear('a', null);
    dragOnto('[data-slot-id="head"]');
    expect(fingers()).toEqual(['a', 'new']);
  });

  it('is refused by a cursed ring it is dropped on', () => {
    wear('a', 'b');
    curse('fingerRight');
    dragOnto('[data-slot-id="fingerRight"]');
    expect(fingers()).toEqual(['a', 'b']);
  });
});

describe('a ring equipped from the pack', () => {
  const c = () => tab.controller;
  /** Selects a finger, then equips the pack's ring by `how`. */
  const ways: Record<string, () => void> = {
    'the E key': () => {
      c().selectCell('backpack', 0);
      c().handleKeyDown(key('KeyE'));
    },
    'the 1 key': () => void c().handleKeyDown(key('Digit1')),
    'a double-click': () => c().activateCell('backpack', 0),
    'the menu': () => {
      c().openContextMenu({ panel: 'backpack', index: 0 }, 0, 0);
      c().runContextOption(c().contextMenu!.options.findIndex((o) => o.label === 'Equip'));
    },
    'the Equip button': () => {
      c().selectCell('backpack', 0);
      c().runInspectorAction(c().inspector.getAvailableActions(engine).findIndex((a) => a.id === 'equip'));
    },
  };

  it.each(Object.keys(ways))('by %s goes on the finger selected before it', (how) => {
    wear('a', 'b');
    c().selectSlot(slotIndex('fingerRight'));
    ways[how]();
    expect(fingers()).toEqual(['a', 'new']);
  });

  it('takes the free finger when the selected one is worn', () => {
    wear('a', null);
    c().selectSlot(slotIndex('fingerLeft'));
    ways['the E key']();
    expect(fingers()).toEqual(['a', 'new']);
  });

  it('with no finger chosen, replaces the ring that can come off', () => {
    wear('a', 'b');
    curse('fingerLeft');
    ways['the Equip button']();
    expect(fingers()).toEqual(['a', 'new']);
  });

  it('with no finger chosen and neither cursed, still replaces the left', () => {
    wear('a', 'b');
    ways['the E key']();
    expect(fingers()).toEqual(['new', 'b']);
  });

  it('is refused when both are cursed', () => {
    wear('a', 'b');
    curse('fingerLeft');
    curse('fingerRight');
    ways['the E key']();
    expect(fingers()).toEqual(['a', 'b']);
  });
});

describe('the comparison shown before equipping', () => {
  const against = () => {
    const item = player.inventory.primaryPack.getItem('new')!;
    return tab.controller.inspector.getEquipmentComparison(item, player)?.equippedItem.id ?? null;
  };

  it.each([
    { when: 'the right finger is selected', worn: ['a', 'b'], aim: 'fingerRight', cursed: [], expected: 'b' },
    { when: 'the right finger is selected and the left cursed', worn: ['a', 'b'], aim: 'fingerRight', cursed: ['fingerLeft'], expected: 'b' },
    { when: 'the left ring is cursed', worn: ['a', 'b'], aim: null, cursed: ['fingerLeft'], expected: 'b' },
    { when: 'no finger is chosen', worn: ['a', 'b'], aim: null, cursed: [], expected: 'a' },
    { when: 'a finger is free', worn: ['a', null], aim: null, cursed: [], expected: null },
    { when: 'both are cursed', worn: ['a', 'b'], aim: null, cursed: ['fingerLeft', 'fingerRight'], expected: 'a' },
  ] as const)('is with the ring that would come off when $when', ({ worn, aim, cursed, expected }) => {
    wear(worn[0], worn[1]);
    cursed.forEach(curse);
    if (aim) tab.controller.selectSlot(slotIndex(aim));
    expect(against()).toBe(expected);
  });
});

it('only a ring has a choice of slot: a blade dropped on the off hand goes in the main hand', () => {
  player.inventory.primaryPack.removeItem('new');
  player.inventory.primaryPack.addItem(new Item({ id: 'blade', name: 'Blade', category: 'weapon', slot: 'mainHand', weight: 5, bulk: 5 }));
  dragOnto('[data-slot-id="offHand"]');
  expect([on('mainHand'), on('offHand')]).toEqual(['blade', null]);
});
