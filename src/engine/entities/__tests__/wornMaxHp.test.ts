import { beforeEach, describe, expect, it } from 'vitest';
import { cotwManifest } from '../../../content/cotw';
import { DropAction, EquipAction, UnequipAction } from '../../actions/inventory-actions';
import { createScaledItem } from '../../dungeon/lootSpawner';
import type { GameEngine } from '../../engine';
import type { Item } from '../../items/item';
import { MemoryStorage, ProfileManager } from '../../storage/profile-manager';

/**
 * The Amber Heart-Drop raises max HP by a tenth. Taken off, it left the HP it had added (114 of
 * 104), and the next draught "recovered -10 HP".
 */
let engine: GameEngine;
let amulet: Item;
const make = (id: string) => createScaledItem(cotwManifest.items.find((d) => d.id === id)!, `${id}-d44`, 1, () => 0.5);

beforeEach(() => {
  engine = new ProfileManager(new MemoryStorage(), cotwManifest).createCharacter('Hearty', { seed: 44 }).engine;
  amulet = make('amber_heart_drop');
  engine.player.inventory.primaryPack.placeItem(amulet);
  const bare = engine.player.maxHp;
  new EquipAction(engine.player, amulet.id).perform(engine);
  engine.player.hp = engine.player.maxHp;
  expect(engine.player.hp).toBeGreaterThan(bare);
});

const ways: Record<string, () => unknown> = {
  'taken off': () => new UnequipAction(engine.player, 'neck').perform(engine),
  dropped: () => new DropAction(engine.player, amulet, 'paperdoll', 'neck').perform(engine),
  'swapped for another': () => {
    const other = cotwManifest.items.find((d) => d.slot === 'neck' && !d.wornEffects?.maxHpPercent)!;
    engine.player.inventory.primaryPack.placeItem(make(other.id));
    return new EquipAction(engine.player, `${other.id}-d44`).perform(engine);
  },
  'removed from the inventory': () => engine.player.inventory.removeItem(amulet.id),
};

describe('HP stays within the maximum when gear that raised it', () => {
  it.each(Object.keys(ways))('is %s', (way) => {
    ways[way]();

    expect(engine.player.getEquippedItem('neck')).not.toBe(amulet);
    expect(engine.player.hp).toBe(engine.player.maxHp);
  });
});

it('keeps the HP of a hurt hero, and of one who puts the same gear back on', () => {
  engine.player.hp = 5;
  new UnequipAction(engine.player, 'neck').perform(engine);
  new EquipAction(engine.player, amulet.id).perform(engine);
  expect(engine.player.hp).toBe(5);
});

it('healing never lowers HP', () => {
  const { player } = engine;
  player.hp = player.maxHp + 10;
  expect(player.heal(1)).toBe(0);
  expect(player.hp).toBe(player.maxHp + 10);
});
