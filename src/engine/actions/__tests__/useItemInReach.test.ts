import { describe, expect, it } from 'vitest';
import { cotwManifest } from '../../../content/cotw';
import { createScaledItem } from '../../dungeon/lootSpawner';
import { GameEngine } from '../../engine';
import type { WandItem } from '../../items/consumables';
import type { Item } from '../../items/item';
import { MemoryStorage, ProfileManager } from '../../storage/profile-manager';
import { deserializeGame, serializeGame } from '../../storage/serializer';

/**
 * A command may use an item on the hero's tile or in the companion's pack, but the potion or
 * scroll was taken only out of the hero's own inventory: one flask elsewhere healed for ever.
 */
function newGame() {
  const { engine } = new ProfileManager(new MemoryStorage(), cotwManifest).createCharacter('Thirsty', { seed: 41 });
  engine.setWorldFlag(GameEngine.COMPANION_BONDED_FLAG, true);
  engine.summonCompanion('ember_fang_wolf');
  engine.player.hp = 1;
  return engine;
}

function make(id: string, quantity = 1): Item {
  const item = createScaledItem(cotwManifest.items.find((d) => d.id === id)!, `${id}-d41`, 1, () => 0.5);
  item.quantity = quantity;
  return item;
}

const places = {
  'the pack': (e: GameEngine, item: Item) => e.player.inventory.primaryPack.placeItem(item),
  "the hero's tile": (e: GameEngine, item: Item) => e.map.addItemAt(e.player.x, e.player.y, item),
  "the companion's pack": (e: GameEngine, item: Item) => e.companion!.inventory.primaryPack.placeItem(item),
};
type Place = keyof typeof places;

/** How many of an item the whole game holds, as a save writes it. */
const inSave = (engine: GameEngine, id: string) => (JSON.stringify(serializeGame(engine)).match(new RegExp(`"id":"${id}"`, 'g')) ?? []).length;

const use = (engine: GameEngine, type: string, item: Item, at: object = {}) =>
  engine.commandBus.dispatch({ type, payload: { itemId: item.id, ...at } });

const uses = [
  ['drink_potion', 'hearth_broth_flask'],
  ['read_scroll', 'scroll_phase_door'],
] as const;

const cases = uses.flatMap(([type, id]) => (Object.keys(places) as Place[]).map((place) => ({ type, id, place })));

describe('an item used where it lies', () => {
  it.each(cases)('$type on one in $place uses it up, also in the save', ({ type, id, place }) => {
    const engine = newGame();
    const item = make(id);
    places[place](engine, item);
    const { x, y } = engine.player;

    expect(use(engine, type, item).success).toBe(true);

    expect(engine.map.getItemsAt(x, y)).not.toContain(item);
    expect(engine.companion!.inventory.findItemById(item.id)).toBeUndefined();
    expect(engine.player.inventory.findItemById(item.id)).toBeUndefined();
    expect(inSave(engine, item.id)).toBe(0);
    const hp = engine.player.hp;
    const turn = engine.turnCount;
    expect(use(engine, type, item).success).toBe(false);
    expect(engine.player.hp).toBe(hp);
    expect(engine.turnCount).toBe(turn);
  });

  it.each(cases)('$type on a stack in $place uses one, and the rest stay', ({ type, id, place }) => {
    const engine = newGame();
    const item = make(id, 3);
    places[place](engine, item);

    expect(use(engine, type, item).success).toBe(true);

    expect(item.quantity).toBe(2);
    expect(inSave(engine, item.id)).toBeGreaterThan(0);
  });

  it('stays used up after a reload', () => {
    const engine = newGame();
    const item = make('hearth_broth_flask');
    places["the hero's tile"](engine, item);
    use(engine, 'drink_potion', item);

    const { engine: loaded } = deserializeGame(serializeGame(engine), cotwManifest);

    expect(loaded.map.getItemsAt(loaded.player.x, loaded.player.y).map((i) => i.id)).not.toContain(item.id);
  });

  it.each(Object.keys(places) as Place[])('a scroll in %s whose cast is refused stays, at no cost', (place) => {
    const engine = newGame();
    const scroll = make('scroll_identify');
    places[place](engine, scroll);
    for (const item of engine.player.getItems()) item.identified = true; // nothing left to identify
    const turn = engine.turnCount;

    expect(use(engine, 'read_scroll', scroll).success).toBe(false);

    expect(inSave(engine, scroll.id)).toBeGreaterThan(0);
    expect(engine.turnCount).toBe(turn);
  });

  it.each(Object.keys(places) as Place[])('a wand in %s spends a charge', (place) => {
    const engine = newGame();
    const wand = make('wand_lightning') as WandItem;
    places[place](engine, wand);
    const charges = wand.charges;

    use(engine, 'zap_wand', wand, { targetX: engine.player.x + 1, targetY: engine.player.y });

    expect(wand.charges).toBe(charges - 1);
  });
});
