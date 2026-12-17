import { describe, it, expect } from 'vitest';
import { GameEngine } from '../../engine';
import { GameMap } from '../../grid/map';
import { Player } from '../../entities/player';
import { Item } from '../../items/item';
import { ItemFactory } from '../../items/factory';
import { addCurrencyToPlayer, getPlayerTotalCp } from '../../economy/currency';
import { cotwManifest } from '../../../content/cotw';

/** Each town command reaches its own service on the real bus, and says what that service answered. */
function setup(coins = 50_000) {
  const player = new Player({ id: 'hero', name: 'Hero', position: { x: 5, y: 5 }, stats: { hp: 10, maxHp: 50, attack: 5, defense: 2 } });
  const engine = new GameEngine({ map: GameMap.createBoxRoom(12, 12), player, manifest: cotwManifest, floor: 0 });
  player.inventory.paperdoll.equip(ItemFactory.createCoinPurse('purse'), 'purse');
  if (coins) addCurrencyToPlayer(player, coins);
  const item = (id: string, identified: boolean) =>
    new Item({ id, name: `Sword ${id}`, unidentifiedName: 'Odd Sword', category: 'weapon', slot: 'mainHand', weight: 100, bulk: 50, value: 40, identified });
  const send = (type: string, payload?: Record<string, unknown>) => {
    const res = engine.commandBus.dispatch({ type, payload });
    return { ...res, logged: engine.messages.at(-1) === res.message };
  };
  return { engine, player, item, send };
}

describe('town commands on the real bus', () => {
  it('temple_heal restores the hero for a donation', () => {
    const { player, send } = setup();
    const before = getPlayerTotalCp(player);
    expect(send('temple_heal')).toMatchObject({ success: true, logged: true });
    expect(player.hp).toBe(player.maxHp);
    expect(getPlayerTotalCp(player)).toBeLessThan(before);
  });

  it('smith_upgrade raises the item a step; smith_masterwork is refused until it is offered', () => {
    const { player, item, send } = setup();
    const sword = item('s', true);
    player.inventory.primaryPack.addItem(sword);
    expect(send('smith_upgrade', { npcId: 'npc-gunther', itemId: 's' })).toMatchObject({ success: true, logged: true });
    expect(sword.enchantmentLevel).toBe(1);
    expect(send('smith_masterwork', { npcId: 'npc-gunther', itemId: 's' })).toMatchObject({ success: false, message: 'That work is not on offer.', logged: true });
    expect(send('smith_upgrade', { npcId: 'npc-gunther' })).toMatchObject({ success: false, message: 'Nothing chosen for the forge.', logged: false });
  });

  it('sage_identify with no item named takes the first unidentified one, the pack before what is worn', () => {
    const { player, item, send } = setup();
    const worn = item('worn', false);
    const packed = item('packed', false);
    player.inventory.paperdoll.equip(worn, 'mainHand');
    player.inventory.primaryPack.addItem(packed);

    expect(send('sage_identify')).toMatchObject({ success: true, logged: true });
    expect([packed.identified, worn.identified]).toEqual([true, false]);
    expect(send('sage_identify').success).toBe(true);
    expect(worn.identified).toBe(true);
    expect(send('sage_identify').message).toMatch(/senses no unidentified items in your possession\.$/);
  });

  it('sage_rumor reveals an unmet creature; sage_study teaches a met one', () => {
    const { engine, send } = setup();
    const id = cotwManifest.monsters![0].id;
    expect(engine.compendium.getTier(id)).toBe(0);
    expect(send('sage_study', { definitionId: id }).success).toBe(false);
    expect(send('sage_rumor', { definitionId: id })).toMatchObject({ success: true, logged: true });
    expect(engine.compendium.getTier(id)).toBe(1);
    expect(send('sage_study', { definitionId: id })).toMatchObject({ success: true, logged: true });
    expect(engine.compendium.getTier(id)).toBe(2);
  });

  it('bank_compact answers for the bank', () => {
    expect(setup(0).send('bank_compact')).toMatchObject({ success: false, message: 'You have no coins to exchange.', logged: true });
  });
});

describe('commands that find nothing to do', () => {
  it('cancelling a channel that is not running is refused', () => {
    expect(setup().send('cancel_rune_of_return_channel')).toMatchObject({ success: false, message: 'No channel is active.' });
  });

  it.each(['no_such_command', 'constructor'])('%s is an unknown command', (type) => {
    expect(setup().send(type)).toMatchObject({ success: false, message: `Unknown command type: '${type}'` });
  });
});
