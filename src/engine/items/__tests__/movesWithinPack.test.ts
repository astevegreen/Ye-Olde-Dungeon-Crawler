import { beforeEach, describe, expect, it } from 'vitest';
import { StoreInContainerAction } from '../../actions/inventory-actions';
import { GameEngine } from '../../engine';
import { Player } from '../../entities/player';
import { GameMap } from '../../grid/map';
import { TILES } from '../../grid/tile';
import { Container, type ContainerType } from '../container';
import { Item } from '../item';

/**
 * A thing moved from the pack into a bag in that pack weighs on the pack no more than before.
 * Counted twice, a pack over half full refused it.
 */
let engine: GameEngine;
let pack: Container;
const bag = (id: string, containerType: ContainerType, max = 20_000) =>
  new Container({ id, name: id, category: 'container', containerType, weight: 0, bulk: 0, maxWeightCapacity: max, maxBulkCapacity: containerType === 'chest' ? 1_000 : max });
const thing = (id: string, weight: number, bulk: number) => new Item({ id, name: id, category: 'misc', weight, bulk, identified: true });

beforeEach(() => {
  engine = new GameEngine({ map: new GameMap(8, 8, TILES.FLOOR), player: new Player({ position: { x: 2, y: 2 } }), seed: 46 });
  pack = engine.player.inventory.primaryPack;
});

const store = (into: Container, item: Item) => new StoreInContainerAction(engine.player, into, item).perform(engine);

describe('storing a pack item in a bag in the same pack', () => {
  it.each([
    { load: 'most of its weight', weight: 0.8, bulk: 0.1 },
    { load: 'most of its volume', weight: 0.1, bulk: 0.8 },
    { load: 'more than its limits', weight: 1.1, bulk: 1.1 },
  ])('goes in when the pack holds $load', ({ weight, bulk }) => {
    const sack = bag('sack', 'pack', 100_000);
    const anvil = thing('anvil', pack.maxWeightCapacity * weight, pack.maxBulkCapacity * bulk);
    for (const item of [sack, anvil]) pack.placeItem(item);

    expect(sack.canContain(anvil)).toEqual({ allowed: true });
    expect(store(sack, anvil).success).toBe(true);

    expect(sack.getItems()).toEqual([anvil]);
    expect(pack.getItems()).toEqual([sack]);
  });

  it('is still refused by a bag too small for it', () => {
    const sack = bag('sack', 'pack', 10);
    const anvil = thing('anvil', 20, 20);
    for (const item of [sack, anvil]) pack.placeItem(item);

    expect(store(sack, anvil)).toMatchObject({ success: false, cost: 0 });
    expect(pack.getItems()).toEqual([sack, anvil]);
  });
});

describe('what a move does add still counts', () => {
  it('counts an item from outside the pack in full', () => {
    const sack = bag('sack', 'pack', 100_000);
    for (const item of [sack, thing('anvil', pack.maxWeightCapacity, 1)]) pack.placeItem(item);

    expect(sack.canContain(thing('feather', 1, 1)).allowed).toBe(false);
  });

  it('counts the bulk a rigid chest hid, when the item leaves it for a bag', () => {
    const [chest, sack] = [bag('chest', 'chest'), bag('sack', 'pack', 100_000)];
    const cloth = thing('cloth', 1, 900);
    chest.placeItem(cloth);
    for (const item of [chest, sack]) pack.placeItem(item);
    const room = pack.maxBulkCapacity - pack.containedBulk();

    pack.placeItem(thing('wool', 1, room - 800));
    expect(sack.canContain(cloth).allowed).toBe(false);

    pack.removeItem('wool');
    pack.placeItem(thing('wool', 1, room - 900));
    expect(sack.canContain(cloth).allowed).toBe(true);
  });
});
