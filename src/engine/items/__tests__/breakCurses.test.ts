import { describe, it, expect, beforeEach } from 'vitest';
import { GameEngine } from '../../engine';
import { GameMap } from '../../grid/map';
import { Player } from '../../entities/player';
import { Container } from '../container';
import { ItemFactory } from '../factory';
import { breakCurses } from '../breakCurses';

describe('breakCurses with no target', () => {
  let engine: GameEngine;
  let player: Player;

  beforeEach(() => {
    player = new Player({
      id: 'hero',
      name: 'Hero',
      position: { x: 5, y: 5 },
      stats: { hp: 30, maxHp: 30, attack: 5, defense: 2 },
      strength: 15,
    });
    engine = new GameEngine({ map: GameMap.createBoxRoom(20, 20), player });
  });

  it('frees what is worn and what is carried at any depth, as the spell promises', () => {
    const wornRing = ItemFactory.createCursedRing('worn-ring');
    player.inventory.paperdoll.equip(wornRing, 'fingerLeft');
    const looseMace = ItemFactory.createCursedMace('loose-mace');
    player.inventory.primaryPack.addItem(looseMace);
    // A spare pack carried in the pack, with a cursed mace inside it.
    const satchel = new Container({
      id: 'spare-satchel',
      name: 'Spare Satchel',
      category: 'container',
      containerType: 'pack',
      weight: 500,
      bulk: 1000,
      maxWeightCapacity: 10000,
      maxBulkCapacity: 8000,
      identified: true,
    });
    const nestedMace = ItemFactory.createCursedMace('nested-mace');
    satchel.addItem(nestedMace);
    player.inventory.primaryPack.addItem(satchel);

    const freed = breakCurses(engine, player);

    expect(freed).toHaveLength(3);
    expect(freed).toEqual(expect.arrayContaining([wornRing, looseMace, nestedMace]));
    expect(nestedMace.isCursed()).toBe(false);
    expect(nestedMace.isBound()).toBe(false);
  });
});
