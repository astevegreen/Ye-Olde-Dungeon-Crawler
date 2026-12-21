import { describe, it, expect } from 'vitest';
import { cotwManifest } from '../index';
import { COTW_MERCHANT_PRICING } from '../factions';
import { makeLootItem, makeShopItem } from '../items/makeItem';
import { ProfileManager, MemoryStorage } from '../../../engine/storage/profile-manager';
import { serializeGame, deserializeGame } from '../../../engine/storage/serializer';
import { isStackable } from '../../../engine/items/stacking';
import { addCurrencyToPlayer, getPlayerTotalCp } from '../../../engine/economy/currency';

/** Owner, 21 Dec 2026: "Shop items should be identified when sold." */
const newGame = () => new ProfileManager(new MemoryStorage(), cotwManifest).createCharacter('Trader', { seed: 21 }).engine;

/**
 * A game saved before the shops identified their wares, loaded today by a pack that also stocks one
 * mystery ware on purpose. 'sold-in' stands for anything on the shelf the pack never stocked.
 */
function loadedFromOldSave() {
  const engine = newGame();
  const gunther = engine.merchants.get('merchant-gunther')!;
  gunther.stock.push(makeLootItem('broadsword', 'mystery-blade', () => 0.5), makeLootItem('broadsword', 'sold-in', () => 0.5));
  for (const merchant of engine.merchants.values()) for (const ware of merchant.stock) ware.identified = false;
  const town = cotwManifest.town!;
  const pack = {
    ...cotwManifest,
    town: {
      ...town,
      npcs: town.npcs.map((n) =>
        n.merchantConfig?.id === 'merchant-gunther'
          ? { ...n, merchantConfig: { ...n.merchantConfig, initialInventory: () => [...n.merchantConfig!.initialInventory(), makeLootItem('broadsword', 'mystery-blade', () => 0.5)] } }
          : n
      ),
    },
  };
  const loaded = deserializeGame(JSON.parse(JSON.stringify(serializeGame(engine))), pack).engine;
  return { engine: loaded, shelf: [...loaded.merchants.values()].flatMap((m) => m.stock) };
}

describe('the town’s shop stock', () => {
  it('is all identified on the shelf, the wares still locked behind a predicate included', () => {
    const wares = [...newGame().merchants.values()].flatMap((m) => m.stock);
    expect(wares.length).toBeGreaterThan(40);
    expect(wares.filter((item) => !item.identified).map((item) => item.id)).toEqual([]);
  });

  it('leaves loot found in the dungeon unidentified', () => {
    expect(makeShopItem('broadsword', 'shop').identified).toBe(true);
    expect(makeLootItem('broadsword', 'loot', () => 0.5).identified).toBe(false);
  });

  it('a bought ware teaches nothing about a found one: the two keep separate piles', () => {
    const engine = newGame();
    const pack = engine.player.inventory.primaryPack;
    const found = makeLootItem('bog_myrtle_tonic', 'found-tonic', () => 0.5);
    pack.addItem(found);
    addCurrencyToPlayer(engine.player, { copper: 0, silver: 0, gold: 5 });
    expect(engine.merchants.get('merchant-astrid')!.buyItem(engine.player, 'astrid-tonic-1').success).toBe(true);
    const tonics = pack.getItems().filter((i) => i.definitionId === 'bog_myrtle_tonic');
    expect(tonics.map((i) => [i.id, i.identified, i.quantity])).toEqual([
      ['found-tonic', false, 1],
      ['astrid-tonic-1', true, 1],
    ]);
  });

  it('is identified on a shelf restored from a save that held it unidentified; a mystery ware stays one', () => {
    const { engine: loaded, shelf } = loadedFromOldSave();
    expect(shelf.filter((i) => !i.identified).map((i) => i.id)).toEqual(['mystery-blade', 'sold-in']);
    expect(loaded.merchants.get('merchant-gunther')!.stock.find((i) => i.id === 'gunther-hero-blade')!.predicate).toBeDefined();
  });

  // Bought at the cheapest standing, sold to whoever pays: one at a time, and stackable goods as a pile of five.
  it.each([
    ['a new shelf', 1, newGame],
    ['a new shelf', 5, newGame],
    ['a restored shelf', 1, () => loadedFromOldSave().engine],
    ['a restored shelf', 5, () => loadedFromOldSave().engine],
  ])('never sells back for a profit, at the best standing and to any merchant (%s, piles of %i)', (_shelf, pile, start) => {
    const best = Math.min(...COTW_MERCHANT_PRICING.tiers.map((t) => t.multiplier));
    const engine = start();
    engine.worldState.factions[COTW_MERCHANT_PRICING.faction] = 100;
    const player = engine.player;
    const pack = player.inventory.primaryPack;
    for (const item of [...pack.getItems()]) pack.removeItem(item.id);

    const merchants = [...engine.merchants.values()];
    let trades = 0;
    for (const seller of merchants) {
      for (const ware of [...seller.stock]) {
        if (isStackable(ware)) ware.quantity = pile;
        const asked = Math.max(1, Math.floor(ware.value * seller.markupRatio * best + 1e-9)) * ware.quantity;
        for (const buyer of merchants.filter((m) => m.buysItem(ware))) {
          // Every trade loses money: top the purse up so it can afford the next.
          if (getPlayerTotalCp(player) < asked) addCurrencyToPlayer(player, { copper: 0, silver: 0, gold: 50 });
          const before = getPlayerTotalCp(player);
          expect(seller.buyItem(player, ware.id, engine.worldState, cotwManifest.merchantPricing), ware.id).toMatchObject({ success: true, costInCp: asked });
          expect(buyer.sellItem(player, ware.id).success, ware.id).toBe(true);
          expect(getPlayerTotalCp(player), `${ware.id} to ${buyer.name}`).toBeLessThan(before);
          // Back to its own shelf for the next buyer.
          buyer.stock = buyer.stock.filter((i) => i !== ware);
          seller.stock.push(ware);
          trades += 1;
        }
      }
    }
    expect(trades).toBeGreaterThan(60);
  });
});
