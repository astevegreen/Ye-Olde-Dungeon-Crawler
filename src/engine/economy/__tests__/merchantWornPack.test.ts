import { describe, it, expect } from 'vitest';
import { Player } from '../../entities/player';
import { ItemFactory } from '../../items/factory';
import { Merchant } from '../merchant';
import { Container } from '../../items/container';
import { CoinItem } from '../currency';

const hero = () =>
  new Player({
    id: 'seller',
    name: 'Seller',
    position: { x: 1, y: 1 },
    stats: { hp: 30, maxHp: 30, attack: 5, defense: 2 },
    strength: 15,
  });

const shop = () => new Merchant('m1', 'Olaf', 'General Store', 'general', 'Welcome.', []);

describe('Merchant.sellItem and what the hero wears', () => {
  it('refuses the worn pack, which holds everything else carried', () => {
    const player = hero();
    const pack = player.inventory.primaryPack;
    const merchant = shop();

    const res = merchant.sellItem(player, pack.id);

    expect(res.success).toBe(false);
    expect(player.inventory.paperdoll.getItem('pack')).toBe(pack);
    expect(merchant.stock).not.toContain(pack);
  });

  it('still buys a worn item the hero could take off', () => {
    const player = hero();
    const helm = ItemFactory.createIronHelmet('helm-x');
    player.inventory.paperdoll.equip(helm, 'head');
    const merchant = shop();

    const res = merchant.sellItem(player, helm.id);

    expect(res.success).toBe(true);
    expect(player.inventory.paperdoll.getItem('head')).toBeNull();
    expect(merchant.stock).toContain(helm);
  });

  it('refuses a worn purse that still holds coins, whoever asks', () => {
    const player = hero();
    const purse = new Container({ id: 'purse-x', name: 'Purse', category: 'container', slot: 'purse', containerType: 'purse', weight: 50, bulk: 50, maxWeightCapacity: 100000, maxBulkCapacity: 100000, identified: true, value: 20 });
    player.inventory.paperdoll.equip(purse, 'purse');
    purse.addItem(new CoinItem({ id: 'g', denomination: 'gold', count: 5 }));
    const merchant = shop();

    const res = merchant.sellItem(player, purse.id);

    expect(res).toMatchObject({ success: false, message: 'Empty the Purse before selling it.' });
    expect(player.inventory.paperdoll.getItem('purse')).toBe(purse);
    expect(merchant.stock).not.toContain(purse);
  });
});
