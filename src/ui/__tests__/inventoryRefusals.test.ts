import { beforeEach, describe, expect, it } from 'vitest';
import { Companion, Container, GameEngine, GameMap, Item, Player, PotionItem, ScrollItem, WandItem } from '../../engine';
import { InventoryController } from '../inventory/inventoryController';

/** Inventory keys that did nothing and said nothing: each refusal now gives its reason in the log, once. */
let engine: GameEngine;
let player: Player;
let c: InventoryController;
let chest: Container;

const key = (code: string) => ({ code, key: code, shiftKey: false, preventDefault: () => {} }) as unknown as KeyboardEvent;
const size = { weight: 5, bulk: 5 };
const ware = (quantity = 1) => new Item({ id: 'ware', name: 'Bone', category: 'misc', quantity, ...size });
const ring = () => new Item({ id: 'ring', name: 'Gold Band', category: 'ring', slot: 'fingerLeft', identified: true, ...size });
const potion = (effects: ConstructorParameters<typeof PotionItem>[0]['effects'] = []) => new PotionItem({ id: 'potion', name: 'Red Draught', identified: true, effects, ...size });

type Place = 'ground' | 'chest' | 'companion';

/** Puts an item in a place the third column shows, shows it, and selects it. */
function show(item: Item, place: Place): void {
  if (place === 'ground') engine.map.addItemAt(5, 5, item);
  else if (place === 'chest') {
    chest.addItem(item);
    c.pushContainer(chest, 'ground');
  } else {
    engine.companion!.inventory.primaryPack.addItem(item);
    c.setColumn3View('companion');
  }
  const index = c.column3Items().indexOf(item);
  c.selectCell('ground', index);
  expect(c.inspector.selectedItem).toBe(item);
}

/** The lines a step adds to the log. */
function logged(step: () => void): string[] {
  const before = engine.messages.length;
  step();
  return engine.messages.slice(before);
}
const press = (code: string) => logged(() => c.handleKeyDown(key(code)));

beforeEach(() => {
  player = new Player({ id: 'hero', name: 'Hero', position: { x: 5, y: 5 } });
  engine = new GameEngine({ map: GameMap.createBoxRoom(10, 10), player });
  engine.companion = new Companion({
    id: 'hound', name: 'Garm', position: { x: 5, y: 6 },
    stats: { hp: 30, maxHp: 30, attack: 6, defense: 2 }, speed: 100,
    companionDefinitionId: 'hound', packWeightCapacity: 10000, packBulkCapacity: 8000,
  });
  chest = new Container({ id: 'chest', name: 'Chest', category: 'container', containerType: 'chest', weight: 1000, bulk: 500, maxWeightCapacity: 9000, maxBulkCapacity: 9000 });
  engine.map.addItemAt(6, 5, chest);
  c = new InventoryController();
  c.open(engine);
});

describe('D on something outside the pack', () => {
  it.each([
    { place: 'ground', quantity: 1, says: 'The Bone is already on the ground.' },
    { place: 'ground', quantity: 5, says: 'The Bone is already on the ground.' },
    { place: 'chest', quantity: 1, says: 'Take the Bone out first.' },
    { place: 'companion', quantity: 1, says: 'Take the Bone back from Garm first.' },
  ] as const)('says what to do first: $quantity on the $place', ({ place, quantity, says }) => {
    show(ware(quantity), place);
    expect(press('KeyD')).toEqual([says]);
    expect(c.splitDialog).toBeNull();
  });

  it.each(['chest', 'companion'] as const)('offers part of a stack in the %s, never the whole, and drops it', (place) => {
    const bones = ware(5);
    show(bones, place);
    c.handleKeyDown(key('KeyD'));
    c.handleKeyDown(key('ArrowRight'));
    expect(c.splitDialog?.amount).toBe(4);
    c.handleKeyDown(key('Enter'));
    expect(engine.map.getItemsAt(5, 5).map((i) => i.quantity)).toEqual([4]);
    expect(bones.quantity).toBe(1);
  });

  it('says so when the pack has no room for the part', () => {
    show(ware(5), 'chest');
    c.handleKeyDown(key('KeyD'));
    const pack = player.inventory.primaryPack;
    pack.addItem(new Item({ id: 'filler', name: 'Filler', category: 'misc', weight: 1, bulk: pack.maxBulkCapacity - pack.containedBulk() }));
    expect(press('Enter')).toEqual([expect.stringMatching(/\w/)]);
    expect(engine.map.getItemsAt(5, 5)).toEqual([]);
  });
});

describe('U on something in a chest', () => {
  it.each([
    { what: 'potion', item: () => potion() },
    { what: 'scroll', item: () => new ScrollItem({ id: 'scroll', name: 'Scroll', spellId: 'identify', identified: true, ...size }) },
    { what: 'wand', item: () => new WandItem({ id: 'wand', name: 'Wand', spellId: 'identify', charges: 3, maxCharges: 3, identified: true, ...size }) },
  ])('says to take the $what out first', ({ item }) => {
    const it = item();
    show(it, 'chest');
    expect(press('KeyU')).toEqual([`Take the ${it.unitDisplayName} out first.`]);
    expect(chest.getItems()).toEqual([it]);
  });
});

it.each([
  { place: 'ground', says: 'Pick up the Gold Band first.' },
  { place: 'chest', says: 'Take the Gold Band out first.' },
  { place: 'companion', says: 'Take the Gold Band back from Garm first.' },
] as const)('a ring dragged from the $place onto the figure says what to do first', ({ place, says }) => {
  show(ring(), place);
  c.startDrag({ panel: 'ground', index: c.column3Items().findIndex((i) => i.id === 'ring') });
  expect(logged(() => c.dropOn('paperdoll', 'fingerLeft'))).toEqual([says]);
  expect(player.inventory.paperdoll.getItem('fingerLeft')).toBeFalsy();
});

it('a draught of levels at the level cap says why it is kept', () => {
  Object.defineProperty(player, 'isAtLevelCap', { get: () => true });
  const mead = potion([{ type: 'gain_level' }]);
  player.inventory.primaryPack.addItem(mead);
  c.selectCell('backpack', 0);
  expect(press('KeyU')).toEqual([expect.stringContaining('the draught would be wasted')]);
  expect(player.inventory.primaryPack.getItem('potion')).toBe(mead);
});
