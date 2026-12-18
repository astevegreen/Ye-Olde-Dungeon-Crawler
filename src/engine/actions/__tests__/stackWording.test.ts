import { describe, it, expect } from 'vitest';
import { GameEngine } from '../../engine';
import { GameMap } from '../../grid/map';
import { TILES } from '../../grid/tile';
import { Player } from '../../entities/player';
import { Item } from '../../items/item';
import { Container } from '../../items/container';
import { Merchant } from '../../economy/merchant';
import { BankService } from '../../economy/services';
import { Monster } from '../../entities/monster';
import { DeathResolver } from '../../combat/deathResolver';
import { DropAction, LootAllFromContainerAction, LootFromContainerAction, PickUpAction, StoreInContainerAction } from '../inventory-actions';

/**
 * The log names a stack as the interface does, "Torch ×5", never the engine's "Torch (5x)"
 * (chunk G gave the sale sentence that; these are the rest).
 */

const torches = () => new Item({ id: 't', name: 'Torch', category: 'misc', weight: 100, bulk: 50, quantity: 5, identified: true, value: 5 });
const chest = () =>
  new Container({ id: 'chest', name: 'Chest', category: 'container', containerType: 'chest', weight: 8_000, bulk: 12_000, maxWeightCapacity: 50_000, maxBulkCapacity: 35_000 });

function build(floor = 1) {
  const player = new Player({ id: 'hero', name: 'Hero', position: { x: 5, y: 5 } });
  const map = new GameMap(10, 10, TILES.FLOOR);
  map.addEntity(player);
  const engine = new GameEngine({ map, player, floor });
  return { engine, player, map };
}

describe('a stack in the log reads "Name ×N"', () => {
  it('dropped', () => {
    const { engine, player } = build();
    const t = torches();
    player.inventory.primaryPack.addItem(t);
    expect(new DropAction(player, t).perform(engine).message).toBe('Dropped Torch ×5 onto the floor.');
  });

  it('picked up', () => {
    const { engine, player, map } = build();
    map.addItemAt(5, 5, torches());
    const msg = new PickUpAction(player, 't').perform(engine).message ?? '';
    expect(msg).toContain('Torch ×5');
    expect(msg).not.toContain('(5x)');
  });

  it('put into a container, and taken out of one', () => {
    const { engine, player } = build();
    const box = chest();
    const t = torches();
    player.inventory.primaryPack.addItem(t);
    expect(new StoreInContainerAction(player, box, t).perform(engine).message).toBe('Placed Torch ×5 into Chest.');
    expect(new LootFromContainerAction(player, box, t).perform(engine).message).toMatch(/^Took Torch ×5 from Chest/);
    box.insertItem(player.inventory.primaryPack.removeItem('t')!);
    expect(new LootAllFromContainerAction(player, box).perform(engine).message).toMatch(/^Looted 1 item from Chest: Torch ×5 /);
  });

  it("left with the bank and taken back", () => {
    const { engine, player } = build(0);
    player.inventory.primaryPack.addItem(torches());
    expect(BankService.stashItem(engine, 't').message).toBe('You leave Torch ×5 with the bank.');
    expect(BankService.withdrawItem(engine, 't').message).toBe('You take Torch ×5 back from the bank.');
  });

  it("refused by a merchant who doesn't deal in it", () => {
    const smith = new Merchant('smith', 'Smith', 'Smithy', 'armory', 'Welcome!', [], { buys: ['weapon'] });
    const hero = new Player({ position: { x: 1, y: 1 } });
    hero.inventory.primaryPack.addItem(torches());
    expect(smith.sellItem(hero, 't').message).toBe('Smith does not deal in Torch ×5.');
  });

  it('dropped by a monster that dies carrying it', () => {
    const { engine, map } = build();
    const thief = new Monster({ id: 'thief', name: 'Thief', position: { x: 3, y: 3 }, stats: { hp: 5, maxHp: 5, attack: 1, defense: 0 }, speed: 100 });
    map.addEntity(thief);
    thief.carry(torches());
    thief.hp = 0;
    DeathResolver.resolveDeath(engine, undefined, thief);
    expect(engine.messages).toContain('Thief dropped Torch ×5!');
  });

  it('a single item keeps its plain name', () => {
    const { engine, player } = build();
    const t = new Item({ id: 'one', name: 'Torch', category: 'misc', weight: 100, bulk: 50, identified: true });
    player.inventory.primaryPack.addItem(t);
    expect(new DropAction(player, t).perform(engine).message).toBe('Dropped Torch onto the floor.');
  });
});
