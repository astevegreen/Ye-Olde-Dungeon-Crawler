import { describe, it, expect } from 'vitest';
import { Item } from '../../items/item';
import { parseCoinItem } from '../currency';

/** A currency item that is not a CoinItem (an older or a pack's own coin), read by its name. */
const looseCoins = (name: string) => new Item({ id: name, name, category: 'currency', weight: 0, bulk: 10 });

describe('parseCoinItem on a currency item that is not a CoinItem', () => {
  it('reads copper as copper: the "pp" in "copper" is not platinum', () => {
    expect(parseCoinItem(looseCoins('12 Copper Coins'))).toEqual({ denomination: 'copper', count: 12 });
    expect(parseCoinItem(looseCoins('1 Copper Coin'))).toEqual({ denomination: 'copper', count: 1 });
  });

  it('still reads each metal and abbreviation, and old platinum as ten gold apiece', () => {
    expect(parseCoinItem(looseCoins('7 Silver Coins'))).toEqual({ denomination: 'silver', count: 7 });
    expect(parseCoinItem(looseCoins('3 Gold Coins'))).toEqual({ denomination: 'gold', count: 3 });
    expect(parseCoinItem(looseCoins('2 Platinum Coins'))).toEqual({ denomination: 'gold', count: 20 });
    expect(parseCoinItem(looseCoins('5 PP'))).toEqual({ denomination: 'gold', count: 50 });
    expect(parseCoinItem(looseCoins('5 SP'))).toEqual({ denomination: 'silver', count: 5 });
    expect(parseCoinItem(looseCoins('5 CP'))).toEqual({ denomination: 'copper', count: 5 });
    expect(parseCoinItem(looseCoins('4 Bronze Bits'))).toEqual({ denomination: 'copper', count: 4 });
  });
});
