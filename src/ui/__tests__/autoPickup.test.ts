import { describe, it, expect } from 'vitest';
import { CoinItem, GameEngine, GameMap, Item, Player, PotionItem, ScrollItem, WandItem } from '../../engine';
import { AutoPickup, autoPickupGroupOf, autoPickupTakes, DEFAULT_AUTO_PICKUP } from '../autoPickup';
import { SettingsManager } from '../settings/settingsManager';
import { MemoryStorage } from '../../engine';

/** Tracker 2.5 (Q2 "C"): auto-pickup by kind of item, chosen in the settings. */
function hero(): GameEngine {
  return new GameEngine({ map: GameMap.createBoxRoom(10, 10), player: new Player({ id: 'hero', name: 'Hero', position: { x: 5, y: 5 } }) });
}
const potion = (id: string) => new PotionItem({ id, name: 'Healing Draught', potionType: 'health', potency: 10, identified: true });
const sword = (id: string, weight = 1000) => new Item({ id, name: 'Sword', category: 'weapon', slot: 'mainHand', weight, bulk: 500 });
const ring = (id: string) => new Item({ id, name: 'Band', category: 'ring', slot: 'fingerLeft', weight: 20, bulk: 10 });
const targets = (engine: GameEngine, groups = DEFAULT_AUTO_PICKUP) => engine.map.getItemsAt(5, 5).filter((item) => autoPickupTakes(engine, groups, item));

describe('auto-pickup', () => {
  it('sorts items into the groups the settings name', () => {
    expect(autoPickupGroupOf(potion('p'))).toBe('potions');
    expect(autoPickupGroupOf(new ScrollItem({ id: 's', name: 'Scroll', spellId: 'x' }))).toBe('scrolls');
    expect(autoPickupGroupOf(new WandItem({ id: 'w', name: 'Wand', spellId: 'x', charges: 3, maxCharges: 3 }))).toBe('wands');
    expect(autoPickupGroupOf(ring('r'))).toBe('jewelry');
    expect(autoPickupGroupOf(sword('x'))).toBe('weapons');
    expect(autoPickupGroupOf(new Item({ id: 'h', name: 'Helm', category: 'helmet', slot: 'head', weight: 500, bulk: 300 }))).toBe('armor');
    expect(autoPickupGroupOf(new Item({ id: 'q', name: 'Relic', category: 'quest', weight: 1, bulk: 1 }))).toBeNull();
  });

  it('takes coins always, and by default potions, scrolls and wands but not gear', () => {
    expect(DEFAULT_AUTO_PICKUP).toEqual({ potions: true, scrolls: true, wands: true, jewelry: false, weapons: false, armor: false });
    const engine = hero();
    for (const item of [new CoinItem({ id: 'c', denomination: 'copper', count: 5 }), potion('p'), sword('x'), ring('r')]) engine.map.addItemAt(5, 5, item);
    expect(targets(engine).map((i) => i.id).sort()).toEqual(['c', 'p']);
    expect(targets(engine, { ...DEFAULT_AUTO_PICKUP, weapons: true, jewelry: true }).map((i) => i.id).sort()).toEqual(['c', 'p', 'r', 'x']);
  });

  it('leaves junk and anything the pack has no room for', () => {
    const engine = hero();
    const marked = potion('junk');
    marked.junk = true;
    engine.map.addItemAt(5, 5, marked);
    engine.map.addItemAt(5, 5, sword('anvil', 10_000_000));
    expect(targets(engine, { ...DEFAULT_AUTO_PICKUP, weapons: true })).toEqual([]);
  });

  it('keeps the choice in the settings, and an old settings file gets the defaults', () => {
    const storage = new MemoryStorage();
    storage.setItem('yodc_settings', JSON.stringify({ hintsEnabled: false }));
    const settings = new SettingsManager(storage);
    expect(settings.getSettings().autoPickup).toEqual(DEFAULT_AUTO_PICKUP);
    settings.updateSettings({ autoPickup: { ...DEFAULT_AUTO_PICKUP, potions: false, armor: true } });
    expect(new SettingsManager(storage).getSettings().autoPickup).toEqual({ ...DEFAULT_AUTO_PICKUP, potions: false, armor: true });
  });
});

// AI playtest round 12: it loaded heroes until they were Burdened, and took back what they dropped.
describe('AutoPickup, tile by tile', () => {
  const setup = () => {
    const engine = hero();
    const auto = new AutoPickup(
      () => ({ ...DEFAULT_AUTO_PICKUP, weapons: true }),
      (e, item) => e.commandBus.dispatch({ type: 'pickup_item', payload: { itemId: item.id, freeAction: true } })
    );
    auto.reset(engine);
    const goTo = (x: number, y: number) => {
      engine.player.x = x;
      engine.player.y = y;
      auto.look(engine);
    };
    const lying = (x: number, y: number) => engine.map.getItemsAt(x, y).map((i) => i.id);
    return { engine, auto, goTo, lying };
  };

  it('takes what lies on a tile the hero enters', () => {
    const { engine, goTo, lying } = setup();
    engine.map.addItemAt(6, 5, potion('p'));
    goTo(6, 5);
    expect(lying(6, 5)).toEqual([]);
  });

  it.each([true, false])('leaves what the hero dropped, on that tile and on coming back to it (a look between: %s)', (looked) => {
    const { engine, auto, goTo, lying } = setup();
    engine.player.inventory.primaryPack.addItem(potion('dropped'));
    auto.reset(engine);
    engine.commandBus.dispatch({ type: 'drop_item', payload: { itemId: 'dropped' } });
    if (looked) auto.look(engine);
    expect(lying(5, 5)).toEqual(['dropped']);
    goTo(6, 5);
    goTo(5, 5);
    expect(lying(5, 5)).toEqual(['dropped']);
  });

  it('leaves what the hero dropped on the stairs just before taking them, on coming back up', () => {
    const { engine, auto, lying } = setup();
    engine.player.inventory.primaryPack.addItem(potion('dropped'));
    auto.reset(engine);
    engine.commandBus.dispatch({ type: 'drop_item', payload: { itemId: 'dropped' } });
    const [above, floor] = [engine.map, engine.currentFloor];
    const swapTo = (map: GameMap, to: number) => {
      engine.storedFloors.set(engine.currentFloor, engine.map);
      engine.map = map;
      engine.currentFloor = to;
      auto.look(engine);
    };
    swapTo(GameMap.createBoxRoom(10, 10), floor + 1);
    swapTo(above, floor);
    expect(lying(5, 5)).toEqual(['dropped']);
  });

  it('takes on the way back what landed underfoot without being dropped', () => {
    const { engine, auto, goTo, lying } = setup();
    engine.map.addItemAt(5, 5, potion('gift'));
    auto.look(engine);
    expect(lying(5, 5)).toEqual(['gift']);
    goTo(6, 5);
    goTo(5, 5);
    expect(lying(5, 5)).toEqual([]);
  });

  it('leaves what would make the hero Burdened, and says so once; coins still come along', () => {
    const { engine, goTo, lying } = setup();
    // Past half of what the hero can carry.
    engine.map.addItemAt(6, 5, sword('heavy', Math.ceil(engine.player.carryStrength * 2500 * 0.5) + 1));
    engine.map.addItemAt(6, 5, new CoinItem({ id: 'c', denomination: 'copper', count: 5 }));
    const told = () => engine.messages.filter((m) => m.includes('would slow you down')).length;
    goTo(6, 5);
    expect(lying(6, 5)).toEqual(['heavy']);
    goTo(5, 5);
    goTo(6, 5);
    expect(told()).toBe(1);
  });

  it('judges each item by the weight of those just taken', () => {
    const { engine, goTo, lying } = setup();
    const third = Math.ceil((engine.player.carryStrength * 2500) / 3);
    engine.map.addItemAt(6, 5, sword('a', third));
    engine.map.addItemAt(6, 5, sword('b', third));
    goTo(6, 5);
    expect(lying(6, 5)).toHaveLength(1);
    expect(engine.messages.at(-1)).toContain('Sword: its weight would slow you down.');
  });
});
