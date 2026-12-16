import { beforeEach, describe, expect, it } from 'vitest';
import { cotwManifest } from '../../../content/cotw';
import { DropAction, EquipAction, LootAllFromContainerAction, PickUpAction, UnequipAction } from '../../actions/inventory-actions';
import { createScaledItem } from '../../dungeon/lootSpawner';
import type { GameEngine } from '../../engine';
import type { Container } from '../../items/container';
import { Item } from '../../items/item';
import { MemoryStorage, ProfileManager } from '../../storage/profile-manager';
import { addCurrencyToPlayer, CoinItem, coinRoom, deductCurrencyFromPlayer, getPlayerCurrencyBreakdown, getPlayerTotalCp } from '../currency';
import { COIN_BULK_CM3, type CoinDenomination } from '../types';
import { Merchant } from '../merchant';
import { BankService, SageService, TempleService } from '../services';

/**
 * The Silverlode Money-Belt takes coins, but what it held was not money: no total counted it and
 * no price could be paid from it, pickups never tried it, and the inventory emptied it.
 */
let engine: GameEngine;
let belt: Container;
let purse: Container;
let pack: Container;

const make = (id: string, tag = 'd43') => createScaledItem(cotwManifest.items.find((d) => d.id === id)!, `${id}-${tag}`, 1, () => 0.5);
const coins = (count: number, denomination: CoinDenomination = 'gold', id = `${denomination}-pile`) => new CoinItem({ id, denomination, count });
const held = (c: Container) => c.getItems().reduce((n, i) => n + (i instanceof CoinItem ? i.count : 0), 0);
const money = () => getPlayerTotalCp(engine.player);
/** Fills the purse with copper, and the pack to its limit when `packToo`. */
function fill(packToo = false): void {
  purse.placeItem(coins(coinRoom(purse, 'copper'), 'copper', 'filler'));
  if (packToo) pack.placeItem(new Item({ id: 'wool', name: 'Wool', category: 'misc', weight: 0, bulk: pack.maxBulkCapacity - pack.containedBulk() }));
}

beforeEach(() => {
  engine = new ProfileManager(new MemoryStorage(), cotwManifest).createCharacter('Rich', { seed: 43 }).engine;
  const { player } = engine;
  for (const { container, item } of [player.inventory.purse!, player.inventory.primaryPack].flatMap((container) => container.getItems().map((item) => ({ container, item })))) {
    if (item instanceof CoinItem) container.removeItem(item.id);
  }
  belt = make('silverlode_money_belt') as Container;
  player.inventory.paperdoll.equip(belt, 'waist');
  purse = player.inventory.purse!;
  pack = player.inventory.primaryPack;
});

describe('coins in a worn money-belt are money', () => {
  it('count toward the total, and pay a price with the change given back', () => {
    belt.addItem(coins(5));
    expect(money()).toBe(500);
    expect(getPlayerCurrencyBreakdown(engine.player).gold).toBe(5);

    expect(deductCurrencyFromPlayer(engine.player, 120).success).toBe(true);

    expect(money()).toBe(380);
  });

  const paid: Record<string, () => { success: boolean }> = {
    'a shop': () => new Merchant('m', 'Olaf', 'Shop', 'alchemist', 'Hail', [make('hearth_broth_flask')]).buyItem(engine.player, 'hearth_broth_flask-d43'),
    'the sage': () => {
      pack.placeItem(new Item({ id: 'odd', name: 'Ring', category: 'ring', weight: 1, bulk: 1, identified: false, unidentifiedName: 'Odd Ring' }));
      return SageService.identifyItem(engine.player, 'odd');
    },
    'the temple': () => {
      engine.player.hp = 1;
      return TempleService.healAndRestore(engine.player);
    },
  };
  it.each(Object.keys(paid))('pay %s', (who) => {
    belt.addItem(coins(50));

    expect(paid[who]().success).toBe(true);

    expect(money()).toBeLessThan(5000);
    expect(money()).toBeGreaterThan(0);
  });

  it('are still money once the temple has lifted the belt\u2019s curse', () => {
    belt.modifiers = [{ id: 'c', name: 'Cursed', alignment: 'negative', category: 'cursed', prefix: 'Cursed', binds: true }];
    fill();
    belt.addItem(coins(50));
    const before = money();

    expect(TempleService.cleanseCurses(engine.player, 300).success).toBe(true);

    expect(money()).toBe(before - 300);
    expect(pack.getItems()).toContain(belt);
  });

  it('are exchanged by the bank', () => {
    belt.addItem(coins(200, 'copper'));
    expect(BankService.compactCurrency(engine.player).success).toBe(true);
    expect(getPlayerCurrencyBreakdown(engine.player)).toEqual({ copper: 0, silver: 0, gold: 2 });
  });
});

describe('coins fill the purse, then the belt, then the pack', () => {
  it('a pile picked up is split between them', () => {
    const [inPurse, inBelt] = [coinRoom(purse, 'copper'), coinRoom(belt, 'copper')];
    const pile = coins(inPurse + inBelt + 7, 'copper');
    engine.map.addItemAt(engine.player.x, engine.player.y, pile);

    const result = new PickUpAction(engine.player, pile.id).perform(engine);

    expect(result).toMatchObject({ success: true });
    expect(result.message).toContain('purse, belt and pack');
    expect([purse, belt, pack].map(held)).toEqual([inPurse, inBelt, 7]);
    expect(money()).toBe(inPurse + inBelt + 7);
  });

  it('a full purse and pack still leave the belt to pick coins up into', () => {
    fill(true);
    const pile = coins(10);
    engine.map.addItemAt(engine.player.x, engine.player.y, pile);

    expect(new PickUpAction(engine.player, pile.id).perform(engine).success).toBe(true);

    expect(held(belt)).toBe(10);
  });

  it('a reward goes there too, and a belt with no slot free sends it to the pack', () => {
    fill();
    addCurrencyToPlayer(engine.player, 300);
    expect(held(belt)).toBe(3);
    for (const n of [1, 2, 3]) belt.placeItem(make('hearth_broth_flask', `s${n}`));

    addCurrencyToPlayer(engine.player, 20);

    expect(held(pack)).toBe(2);
    expect(money()).toBe(held(purse) + 320);
  });
});

describe('opening the inventory', () => {
  const sweep = () => engine.commandBus.dispatch({ type: 'consolidate_coins' });

  it('leaves the coins in the belt where they are', () => {
    belt.addItem(coins(5));
    expect(sweep().success).toBe(false);
    expect([purse, belt].map(held)).toEqual([0, 5]);
  });

  it('sweeps the pack into the purse, then the belt, and says so', () => {
    purse.placeItem(coins(coinRoom(purse, 'copper') - 4, 'copper', 'filler'));
    pack.addItem(coins(10));
    const before = money();

    expect(sweep().data).toEqual({ count: 1, value: 1000, into: 'purse and belt' });

    expect([belt, pack].map(held)).toEqual([6, 0]);
    expect(money()).toBe(before);
  });
});

describe('a money-belt no longer worn hands its coins back', () => {
  const takeOff: Record<string, () => unknown> = {
    'taken off': () => new UnequipAction(engine.player, 'waist').perform(engine),
    dropped: () => new DropAction(engine.player, belt, 'paperdoll', 'waist').perform(engine),
    'swapped for a flask belt': () => {
      const other = make('ember_pouch_sash');
      pack.placeItem(other);
      return new EquipAction(engine.player, other.id).perform(engine);
    },
    emptied: () => new LootAllFromContainerAction(engine.player, belt).perform(engine),
  };

  it.each(Object.keys(takeOff))('when %s', (way) => {
    belt.addItem(coins(5));

    takeOff[way]();

    expect(held(belt)).toBe(0);
    expect(held(purse)).toBe(5);
    expect(money()).toBe(500);
  });
});

it('a coin takes the same space in the belt as in the purse', () => {
  expect(coinRoom(belt, 'gold')).toBe(Math.floor(belt.maxBulkCapacity / COIN_BULK_CM3));
});
