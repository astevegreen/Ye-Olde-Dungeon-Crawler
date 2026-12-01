import { describe, it, expect } from 'vitest';
import { Player } from '../../entities/player';
import { ItemFactory } from '../../items/factory';
import { Merchant } from '../merchant';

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
});
