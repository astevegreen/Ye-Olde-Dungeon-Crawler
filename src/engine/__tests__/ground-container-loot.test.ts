import { describe, it, expect } from 'vitest';
import { GameEngine } from '../engine';
import { GameMap } from '../grid/map';
import { TILES } from '../grid/tile';
import { Player } from '../entities/player';
import { Item } from '../items/item';
import { Container } from '../items/container';
import { PickUpAction, QuickLootAction } from '../actions/inventory-actions';

describe('Ground Container Nested Looting & Modal Pause', () => {
  function setup() {
    const map = new GameMap(10, 10, TILES.FLOOR);
    const player = new Player({
      id: 'p1',
      name: 'Freya',
      position: { x: 3, y: 3 },
      stats: { hp: 50, maxHp: 50, attack: 10, defense: 5 },
    });
    player.energy = 100;
    const engine = new GameEngine({ map, player });
    return { engine, map, player };
  }

  it('PickUpAction loots the top item from a heavy ground container that exceeds pack bulk', () => {
    const { engine, map, player } = setup();

    // Create a heavy chest (bulk 35000) which cannot fit into the 25000 backpack
    const chest = new Container({
      id: 'heavy-chest-1',
      name: 'Ironbound Wooden Chest',
      category: 'container',
      weight: 12000,
      bulk: 35000,
      maxBulkCapacity: 35000,
      maxWeightCapacity: 50000,
      containerType: 'chest',
    });

    const ruby = new Item({
      id: 'ruby-1',
      name: 'Glowing Ruby',
      category: 'gem',
      weight: 50,
      bulk: 100,
    });

    const dagger = new Item({
      id: 'dagger-1',
      name: 'Iron Dagger',
      category: 'weapon',
      weight: 400,
      bulk: 500,
    });

    chest.addItem(ruby);
    chest.addItem(dagger);
    map.addItemAt(player.x, player.y, chest);

    // Player attempts to pick up the item on the tile (the chest)
    const action = new PickUpAction(player);
    const result = action.perform(engine);

    expect(result.success).toBe(true);
    expect(result.message).toContain('Took Glowing Ruby from Ironbound Wooden Chest');
    // Glowing Ruby is now in player's backpack
    expect(player.inventory.primaryPack.hasItem('ruby-1')).toBe(true);
    // Chest is still on the ground
    expect(map.getItemsAt(player.x, player.y)).toContain(chest);
    // Chest still contains the remaining dagger
    expect(chest.hasItem('dagger-1')).toBe(true);
    expect(chest.hasItem('ruby-1')).toBe(false);
  });

  it('QuickLootAction extracts all items from a ground container leaving the heavy chest behind', () => {
    const { engine, map, player } = setup();

    const chest = new Container({
      id: 'heavy-chest-2',
      name: 'Ironbound Wooden Chest',
      category: 'container',
      weight: 12000,
      bulk: 35000,
      maxBulkCapacity: 35000,
      maxWeightCapacity: 50000,
      containerType: 'chest',
    });

    const gem = new Item({
      id: 'sapphire-1',
      name: 'Blue Sapphire',
      category: 'gem',
      weight: 50,
      bulk: 100,
    });

    const scroll = new Item({
      id: 'scroll-1',
      name: 'Scroll of Identify',
      category: 'scroll',
      weight: 50,
      bulk: 100,
    });

    chest.addItem(gem);
    chest.addItem(scroll);
    map.addItemAt(player.x, player.y, chest);

    const quickLoot = new QuickLootAction(player);
    const result = quickLoot.perform(engine);

    expect(result.success).toBe(true);
    expect(result.message).toContain('Blue Sapphire');
    expect(result.message).toContain('Scroll of Identify');

    // Both items are in player inventory
    expect(player.inventory.primaryPack.hasItem('sapphire-1')).toBe(true);
    expect(player.inventory.primaryPack.hasItem('scroll-1')).toBe(true);

    // Chest is empty and still on the ground
    expect(chest.getItems().length).toBe(0);
    expect(map.getItemsAt(player.x, player.y)).toContain(chest);
  });

  it('QuickLootAction safely restores contained item if backpack bulk is exceeded', () => {
    const { engine, map, player } = setup();

    // Fill player backpack to near capacity (capacity is 25000)
    const filler = new Item({
      id: 'filler-rock',
      name: 'Enormous Boulder',
      category: 'misc',
      weight: 1000,
      bulk: 24900,
    });
    player.inventory.primaryPack.addItem(filler);

    const chest = new Container({
      id: 'chest-small',
      name: 'Chest',
      category: 'container',
      weight: 5000,
      bulk: 30000,
      maxBulkCapacity: 20000,
      maxWeightCapacity: 50000,
      containerType: 'chest',
    });

    // Sub item that fits remaining 100 bulk
    const tinyRing = new Item({
      id: 'ring-1',
      name: 'Gold Ring',
      category: 'ring',
      weight: 10,
      bulk: 50,
    });

    // Sub item that does NOT fit (requires 5000 bulk, but only 100 remaining)
    const heavyPlate = new Item({
      id: 'plate-1',
      name: 'Iron Breastplate',
      category: 'armor',
      weight: 5000,
      bulk: 5000,
    });

    chest.addItem(tinyRing);
    chest.addItem(heavyPlate);
    map.addItemAt(player.x, player.y, chest);

    const quickLoot = new QuickLootAction(player);
    const result = quickLoot.perform(engine);

    expect(result.success).toBe(true);
    // tinyRing was successfully looted
    expect(player.inventory.primaryPack.hasItem('ring-1')).toBe(true);
    // heavyPlate could not fit, so it was safely placed back into chest
    expect(chest.hasItem('plate-1')).toBe(true);
  });

  describe('a chest too heavy to lift', () => {
    const thing = (id: string) => new Item({ id, name: id, category: 'misc', weight: 10, bulk: 10 });
    const heavy = (...holds: string[]) => {
      const chest = new Container({ id: 'chest', name: 'Chest', category: 'container', containerType: 'chest', weight: 8000, bulk: 12000, maxWeightCapacity: 50000, maxBulkCapacity: 35000 });
      for (const id of holds) chest.addItem(thing(id));
      return chest;
    };

    it('gives up one item a pickup, saying how many are left inside', () => {
      const { engine, map, player } = setup();
      const chest = heavy('gem', 'rope', 'bone');
      map.addItemAt(3, 3, chest);
      expect(new PickUpAction(player).perform(engine).message).toMatch(/Took gem .* 2 more items inside\.$/);
      expect(new PickUpAction(player).perform(engine).message).toMatch(/Took rope .* 1 more item inside\.$/);
      expect(new PickUpAction(player).perform(engine).message).toMatch(/Took bone .*\(stored in pack\)\.$/);
      expect(chest.itemCount).toBe(0);
    });

    it('once emptied, is passed over for what lies under it', () => {
      const { engine, map, player } = setup();
      const chest = heavy();
      chest.markOpened();
      for (const lying of [thing('gem'), chest]) map.addItemAt(3, 3, lying);
      expect(new PickUpAction(player).perform(engine).success).toBe(true);
      expect(player.inventory.primaryPack.hasItem('gem')).toBe(true);
    });

    it('empty, does not stop a quick-loot from taking what lies beside it', () => {
      const { engine, map, player } = setup();
      const chest = heavy();
      for (const lying of [chest, thing('gem'), thing('rope')]) map.addItemAt(3, 3, lying);
      const result = new QuickLootAction(player).perform(engine);
      expect(result.message).toBe('Quick-looted 2 items: gem, rope.');
      expect(map.getItemsAt(3, 3)).toEqual([chest]);
      expect(chest.wasOpened).toBe(true);
      expect(new QuickLootAction(player).perform(engine)).toMatchObject({ success: false, cost: 0 });
    });

    it('once emptied, is left by a quick-loot even when it would fit the pack', () => {
      const { engine, map, player } = setup();
      const box = new Container({ id: 'box', name: 'Box', category: 'container', containerType: 'chest', weight: 10, bulk: 10, maxWeightCapacity: 50, maxBulkCapacity: 50 });
      box.markOpened();
      for (const lying of [box, thing('gem')]) map.addItemAt(3, 3, lying);
      expect(new QuickLootAction(player).perform(engine).message).toBe('Quick-looted 1 item: gem.');
      expect(map.getItemsAt(3, 3)).toEqual([box]);
    });
  });
});
