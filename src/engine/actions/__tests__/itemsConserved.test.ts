import { beforeEach, describe, expect, it } from 'vitest';
import { cotwManifest } from '../../../content/cotw';
import { createScaledItem } from '../../dungeon/lootSpawner';
import { CoinItem } from '../../economy/currency';
import type { GameEngine } from '../../engine';
import { Container } from '../../items/container';
import { Item } from '../../items/item';
import { MemoryStorage, ProfileManager } from '../../storage/profile-manager';
import {
  DropAction,
  EquipAction,
  LootAllFromContainerAction,
  LootFromContainerAction,
  PickUpAction,
  QuickLootAction,
  StoreInContainerAction,
  UnequipAction,
} from '../inventory-actions';
import type { Action } from '../action';

/**
 * Moving things about never makes or loses one, whatever the pack holds. A pack can hold more
 * than its limit (a dropped purse spills its coins into it), and an item put back into one by
 * `addItem` was refused and gone.
 */
let engine: GameEngine;
beforeEach(() => {
  engine = new ProfileManager(new MemoryStorage(), cotwManifest).createCharacter('Keeper', { seed: 42 }).engine;
});

const make = (id: string, tag = ''): Item => {
  const item = createScaledItem(cotwManifest.items.find((d) => d.id === id)!, `${id}${tag}-d42`, 1, () => 0.5);
  item.identified = true;
  return item;
};

/** Units of each thing on the hero and their tile, at any depth. */
function census(): Record<string, number> {
  const units: Record<string, number> = {};
  const add = (item: Item) => {
    const kind = item instanceof CoinItem ? item.denomination : (item.definitionId ?? item.name);
    units[kind] = (units[kind] ?? 0) + (item instanceof CoinItem ? item.count : item.quantity);
    if (item instanceof Container) item.getItems().forEach(add);
  };
  const { player, map } = engine;
  player.inventory.paperdoll.getEquippedItems().forEach(add);
  map.getItemsAt(player.x, player.y).forEach(add);
  return units;
}

/** Leaves the pack this many grams and cm³ short of its limits; negative is over them. */
const loads = {
  'a roomy pack': [10_000, 10_000],
  'a pack with no room left': [0, 0],
  'a pack over its volume': [1_000, -9_000],
  'a pack over its weight': [-9_000, 1_000],
} as const;

function burden([weight, bulk]: readonly [number, number]): void {
  const pack = engine.player.inventory.primaryPack;
  pack.placeItem(
    new Item({
      id: 'boulder',
      name: 'Boulder',
      category: 'misc',
      weight: Math.max(0, pack.maxWeightCapacity - pack.containedWeight() - weight),
      bulk: Math.max(0, pack.maxBulkCapacity - pack.containedBulk() - bulk),
    })
  );
}

/** A container holding a scroll, a potion and a blade, fuller than it may be. */
function filled(container: Container): Container {
  for (const id of ['scroll_phase_door', 'hearth_broth_flask', 'broadsword']) container.placeItem(make(id, '-in'));
  container.placeItem(new Item({ id: 'anvil', name: 'Anvil', category: 'misc', weight: 60_000, bulk: 40_000 }));
  return container;
}
const bagInPack = () => {
  const bag = filled(make('ember_pouch_sash') as Container);
  engine.player.inventory.primaryPack.placeItem(bag);
  return bag;
};
const onGround = <T extends Item>(item: T): T => {
  engine.map.addItemAt(engine.player.x, engine.player.y, item);
  return item;
};
const chest = () =>
  filled(new Container({ id: 'chest', name: 'Chest', category: 'container', containerType: 'chest', weight: 8_000, bulk: 12_000, maxWeightCapacity: 50_000, maxBulkCapacity: 35_000 }));
const packed = (id: string) => {
  const item = make(id);
  engine.player.inventory.primaryPack.placeItem(item);
  return item;
};
const wearing = (slot: 'purse' | 'waist') => engine.player.inventory.paperdoll.getItem(slot)!;

/** Each action, built before the pack is burdened. */
const moves: Record<string, () => Action> = {
  'loot all from a belt in the pack': () => new LootAllFromContainerAction(engine.player, bagInPack()),
  'loot all from a chest': () => new LootAllFromContainerAction(engine.player, onGround(chest())),
  'loot one from a belt in the pack': () => {
    const bag = bagInPack();
    return new LootFromContainerAction(engine.player, bag, bag.getItems()[0]);
  },
  'quick-loot a chest': () => {
    onGround(chest());
    return new QuickLootAction(engine.player);
  },
  'quick-loot loose things': () => {
    ['broadsword', 'hearth_broth_flask'].forEach((id) => onGround(make(id)));
    return new QuickLootAction(engine.player);
  },
  'pick up a chest too heavy to lift': () => new PickUpAction(engine.player, onGround(chest()).id),
  'store in a belt in the pack': () => {
    const belt = packed('ember_pouch_sash') as Container;
    return new StoreInContainerAction(engine.player, belt, packed('hearth_broth_flask'));
  },
  'store in a chest': () => new StoreInContainerAction(engine.player, onGround(chest()), packed('hearth_broth_flask')),
  'wear a bigger pack': () => new EquipAction(engine.player, packed('dwarven_tool_frame').id),
  'wear a smaller pack': () => {
    const small = new Container({ id: 'small', name: 'Small Pack', category: 'container', slot: 'pack', containerType: 'pack', weight: 100, bulk: 100, maxWeightCapacity: 3_000, maxBulkCapacity: 3_000 });
    engine.player.inventory.primaryPack.placeItem(small);
    return new EquipAction(engine.player, small.id);
  },
  'wear a new purse': () => new EquipAction(engine.player, packed('quicksilver_lined_purse').id),
  'wear a new belt': () => new EquipAction(engine.player, packed('silverlode_money_belt').id),
  'take the purse off': () => new UnequipAction(engine.player, 'purse'),
  'take the belt off': () => new UnequipAction(engine.player, 'waist'),
  'drop the purse': () => new DropAction(engine.player, wearing('purse'), 'paperdoll', 'purse'),
  'drop the belt': () => new DropAction(engine.player, wearing('waist'), 'paperdoll', 'waist'),
};

describe('every item is still there afterwards', () => {
  const cases = Object.keys(loads).flatMap((load) => Object.keys(moves).map((move) => ({ move, load: load as keyof typeof loads })));

  it.each(cases)('$move, with $load', ({ move, load }) => {
    const action = moves[move]();
    burden(loads[load]);
    const before = census();

    action.perform(engine);

    expect(census()).toEqual(before);
  });
});

describe('a pack swap that is refused', () => {
  it('leaves an overfull old pack as it was, in its order', () => {
    packed('dwarven_tool_frame');
    burden([1_000, -12_000]);
    const { primaryPack } = engine.player.inventory;
    const before = primaryPack.getItems().map((i) => i.id);

    const result = new EquipAction(engine.player, 'dwarven_tool_frame-d42').perform(engine);

    expect(result).toMatchObject({ success: false, cost: 0 });
    expect(result.message).toContain('cannot hold');
    expect(primaryPack.getItems().map((i) => i.id)).toEqual(before);
  });
});
