import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { existsSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createAndEmbark, pastTheOpening } from './newHero';

/**
 * The core loop played with real input: walk into a monster until it dies, pick up what it
 * drops, drink a potion, rest. The other specs kill through the F2 triage menu; here the
 * action under test is always a key press, and the checks read the HUD and log beside the
 * engine. Staging (the monster, its drop, the wound) goes through the engine, as in the other
 * specs. Plays the shipped bundle, like gameplay.spec.ts.
 */
const BUNDLE = resolve(process.cwd(), 'dist', 'index.html');
/** The run's seed: the clock reads it until the hero exists, which fixes the roll and the dungeon. */
const SEED = 20261216;
/** The most key presses a fight may take: a miss is a turn, never a failure. */
const MAX_BLOWS = 40;

const turnOf = (page: Page) => page.evaluate(() => window.__cotwEngine!.turnCount);
/** Where the middle of a map tile is on the page, for the mouse. */
const clientPointOf = (page: Page, tile: { x: number; y: number }) =>
  page.evaluate(({ x, y }) => {
    const r = window.__cotwRenderer as any;
    const s = r.camera.worldToScreen(x, y, r.cellSize, r.offsetX, r.offsetY);
    return r.viewport.virtualToClient(s.x + r.cellSize / 2, s.y + r.cellSize / 2) as { x: number; y: number };
  }, tile);

/** Waits one turn with the period key and checks that it spent one. */
async function passATurn(page: Page): Promise<void> {
  const before = await turnOf(page);
  await page.keyboard.press('Period');
  await expect.poll(() => turnOf(page)).toBeGreaterThan(before);
}
const logText = (page: Page) => page.locator('#log-messages-stream').innerText();

/** A seeded new hero, past the opening, in town with no countdown running (it refuses a rest). */
async function startRun(page: Page): Promise<void> {
  expect(existsSync(BUNDLE), `${BUNDLE} is missing; run \`npm run build\` first`).toBe(true);
  await page.addInitScript((seed: number) => {
    const realNow = Date.now.bind(Date);
    let releasedAt: number | null = null;
    Date.now = () => (releasedAt === null ? seed : seed + (realNow() - releasedAt));
    (window as any).__releaseClock = () => (releasedAt ??= realNow());
  }, SEED);
  await page.goto(pathToFileURL(BUNDLE).href);
  await page.locator('#btn-menu-new-game').click();
  await createAndEmbark(page);
  await expect.poll(() => page.evaluate(() => Boolean(window.__cotwEngine?.player))).toBe(true);
  await page.evaluate(() => (window as any).__releaseClock());
  await pastTheOpening(page);
  await page.evaluate(() => {
    const e = window.__cotwEngine!;
    for (const def of e.manifest?.timedEvents ?? []) {
      if (def.resolvedFlag) e.setWorldFlag(def.resolvedFlag, true);
      else e.setWorldFlag(def.startFlag, false);
    }
    e.player.hp = e.player.maxHp;
    e.player.mana = e.player.maxMana;
  });
}

const ARROWS = { '1,0': 'ArrowRight', '-1,0': 'ArrowLeft', '0,1': 'ArrowDown', '0,-1': 'ArrowUp' } as const;

/**
 * Stands a skeleton (melee, never flees) on an open tile `distance` steps from the hero in a
 * straight line, and says where. `xpValue` 0 keeps a level-up dialog off the keyboard.
 */
async function spawnSkeleton(page: Page, distance: number, aiState: 'hunting' | 'sleeping') {
  const placed = await page.evaluate(
    ({ distance, aiState }) => {
      const e = window.__cotwEngine!;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const x = e.player.x + dx * distance;
        const y = e.player.y + dy * distance;
        if (!e.map.isPassable(x, y) || e.map.getEntityAt(x, y)) continue;
        const m = e.diagnostics.spawnMonster('skeleton', { position: { x, y }, aiState });
        if (!m) continue;
        m.xpValue = 0;
        e.updateFov();
        window.__cotwRenderer?.render();
        if (distance > 1 && !e.fov.isVisible(x, y)) {
          e.removeEntity(m);
          continue;
        }
        return { id: m.id, x, y, dir: `${dx},${dy}` };
      }
      return null;
    },
    { distance, aiState }
  );
  expect(placed, `an open straight line of ${distance} tiles from the hero for a skeleton`).not.toBeNull();
  return placed!;
}

test.beforeEach(async ({ page }) => {
  await startRun(page);
});

test('walking into a monster kills it, and G picks up what it dropped', async ({ page }) => {
  const foe = await spawnSkeleton(page, 1, 'hunting');
  // One hit kills; the drop is a weapon, which stepping onto does not take (the default
  // auto-pickup is consumables only), so a key press has to.
  // The skeleton's table holds a broadsword, which only drops from floor 10; the hero is in town.
  const dropped = await page.evaluate(({ id, DEEP }) => {
    const m = window.__cotwEngine!.map.getEntityById(id) as import('../src/engine').Monster;
    m.hp = 1;
    const weapon = m.lootTable.find((rule) => rule.generate('probe', () => 0.5, DEEP)?.category === 'weapon');
    if (!weapon) return false;
    const make = weapon.generate;
    m.lootTable = [{ chance: 1, generate: (itemId, rng) => make(itemId, rng, DEEP) }];
    return true;
  }, { id: foe.id, DEEP: 10 });
  expect(dropped, 'the skeleton has a weapon in its loot table').toBe(true);

  const key = ARROWS[foe.dir as keyof typeof ARROWS];
  const alive = () => page.evaluate((id) => Boolean(window.__cotwEngine!.map.getEntityById(id)?.isAlive()), foe.id);
  let blows = 0;
  while ((await alive()) && blows < MAX_BLOWS) {
    const before = await turnOf(page);
    await page.keyboard.press(key);
    await expect.poll(() => turnOf(page), `blow ${blows + 1}: the key press spent no turn`).toBeGreaterThan(before);
    blows += 1;
  }
  expect(await alive(), `the skeleton still lived after ${blows} blows; log:\n${await logText(page)}`).toBe(false);
  await expect(page.locator('#log-messages-stream')).toContainText('Skeleton dropped');

  // The drop lies where it died. Walk onto it: the weapon stays on the ground.
  const drop = await page.evaluate(({ x, y }) => {
    const e = window.__cotwEngine!;
    const items = e.map.getItemsAt(x, y);
    return items.length === 1 ? { id: items[0].id, name: items[0].displayName } : null;
  }, foe);
  expect(drop, 'exactly the weapon on the skeleton\'s tile').not.toBeNull();
  await page.keyboard.press(key);
  await expect.poll(() => page.evaluate(() => [window.__cotwEngine!.player.x, window.__cotwEngine!.player.y])).toEqual([foe.x, foe.y]);
  const carried = (id: string) => page.evaluate((i) => Boolean(window.__cotwEngine!.player.inventory.findItemById(i)), id);
  expect(await carried(drop!.id), 'stepping onto a weapon leaves it on the ground').toBe(false);

  const before = await turnOf(page);
  await page.keyboard.press('KeyG');
  await expect.poll(() => carried(drop!.id), 'G put the weapon in the pack').toBe(true);
  expect(await page.evaluate(({ x, y }) => window.__cotwEngine!.map.getItemsAt(x, y).length, foe)).toBe(0);
  expect(await turnOf(page)).toBe(before + 1);
  await expect(page.locator('#log-messages-stream')).toContainText(`${drop!.name}`);
  expect(await logText(page)).toMatch(/pick|take|store|pack/i);
});

const slotLabels = (page: Page) => page.locator('#potion-row .potion-slot').evaluateAll((els) => els.map((el) => el.getAttribute('aria-label') ?? ''));

/**
 * The potion-row slot (0-based) holding a healing potion. The row pins the kit's potions in order
 * (the poultice first, which cures poison and does not heal), so the slot is read off the row as
 * drawn, as a player would read it.
 */
async function healingSlot(page: Page): Promise<number> {
  const healer = await page.evaluate(() => {
    const potion = window.__cotwEngine!.player.inventory
      .getAllCarriedItems()
      .find((it: any) => it.effects?.some((f: any) => f.type === 'restore_hp')) as any;
    return potion ? (potion.unitDisplayName as string) : null;
  });
  const labels = await slotLabels(page);
  const index = healer ? labels.findIndex((label) => label.startsWith(healer)) : -1;
  expect(index, `a potion slot holding the healing potion ${healer}; the row reads ${JSON.stringify(labels)}`).toBeGreaterThanOrEqual(0);
  return index;
}

test('a healing potion on its key raises HP, spends one bottle and one turn', async ({ page }) => {
  const index = await healingSlot(page);
  await page.evaluate(() => (window.__cotwEngine!.player.hp = 3));
  const slot = page.locator('#potion-row .potion-slot').nth(index);
  const count = Number(await slot.locator('.potion-slot-count').innerText());
  const turn = await turnOf(page);

  await page.keyboard.press(`Shift+Digit${index + 1}`);

  try {
    await expect.poll(() => page.evaluate(() => window.__cotwEngine!.player.hp), { message: 'HP after the draught' }).toBeGreaterThan(3);
  } catch (error) {
    const state = await page.evaluate(() => ({ modals: window.__cotwInputHandler!.modalStack.getStackIds(), hp: window.__cotwEngine!.player.hp }));
    const picker = await page.locator('.potion-picker').count();
    throw new Error(
      `Shift+Digit${index + 1} did not heal. Slots: ${JSON.stringify(await slotLabels(page))}; open windows: ${JSON.stringify(state.modals)}; ` +
        `picker elements: ${picker}; HP ${state.hp}; log:\n${await logText(page)}\n${error}`
    );
  }
  const after = await page.evaluate(() => {
    const p = window.__cotwEngine!.player;
    return { hp: p.hp, max: p.maxHp };
  });
  await expect(page.locator('#health-orb-text')).toHaveText(`${after.hp}/${after.max}`);
  if (count > 1) await expect(slot.locator('.potion-slot-count')).toHaveText(String(count - 1));
  else await expect(slot).toHaveClass(/potion-slot-out/);
  expect(await turnOf(page)).toBe(turn + 1);
  await expect(page.locator('#log-messages-stream')).toContainText('HP');
});

test('F opens a chest underfoot, and once it is emptied leaves it alone', async ({ page }) => {
  const context = page.locator('#context-action');
  await page.evaluate(() => {
    const e = window.__cotwEngine!;
    const Bag = (e.player.inventory.primaryPack as any).constructor;
    const Thing = Object.getPrototypeOf(Bag);
    const chest = new Bag({
      id: 'e2e-chest', name: 'Old Chest', category: 'container', weight: 8000, bulk: 12000, identified: true,
      containerType: 'chest', maxWeightCapacity: 50000, maxBulkCapacity: 35000,
    });
    chest.addItem(new Thing({ id: 'e2e-gem', name: 'Ruby', category: 'misc', weight: 1, bulk: 1 }));
    e.map.addItemAt(e.player.x, e.player.y, chest);
  });
  await passATurn(page); // the HUD redraws
  await expect(context).toContainText('Open');
  await expect(context).toContainText('Old Chest');

  // Opening it spends no turn and shows what it holds.
  const before = await turnOf(page);
  await page.keyboard.press('KeyF');
  await expect.poll(() => stackIds(page)).toEqual(['character-menu']);
  await expect(page.locator('.inv-crumbs, [data-crumb]').first(), "the chest's own view is open").toBeVisible();
  expect(await turnOf(page)).toBe(before);

  // T takes the gem, and the menu closes back to the map.
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('KeyT');
  await expect.poll(() => page.evaluate(() => window.__cotwEngine!.player.inventory.primaryPack.hasItem('e2e-gem'))).toBe(true);
  await expect(async () => {
    await page.keyboard.press('Escape');
    expect(await stackIds(page)).toEqual([]);
  }).toPass({ timeout: 10_000 });

  // The empty chest is no longer what F is about: it neither opens nor tries to lift it.
  await passATurn(page);
  await expect(context).not.toContainText('Old Chest');
});

test('R rests a wounded hero to full HP and stops there', async ({ page }) => {
  const missing = 12;
  const before = await page.evaluate((missing) => {
    const e = window.__cotwEngine!;
    e.player.hp = e.player.maxHp - missing;
    return { turn: e.turnCount, max: e.player.maxHp };
  }, missing);

  await page.keyboard.press('KeyR');

  await expect.poll(() => page.evaluate(() => window.__cotwEngine!.player.hp), 'HP while resting').toBe(before.max);
  await expect(page.locator('#log-messages-stream .log-line-newest')).toContainText('Fully rested');
  await expect(page.locator('#health-orb-text')).toHaveText(`${before.max}/${before.max}`);
  // A point a turn, and the rest ends on the turn it is full rather than running its 100.
  expect(await turnOf(page)).toBe(before.turn + missing);
});

test('a hostile coming into view breaks a rest off', async ({ page }) => {
  const start = await page.evaluate(() => {
    const e = window.__cotwEngine!;
    e.player.hp = 1;
    return { turn: e.turnCount, max: e.player.maxHp };
  });
  await page.keyboard.press('KeyR');
  // Let a few turns of rest pass, then a skeleton (asleep, so it hurts nobody) appears in view.
  // The whole rest takes about a second, so this looks often: the default intervals could come back too late.
  await expect.poll(() => turnOf(page), { message: 'the rest began', intervals: [25] }).toBeGreaterThanOrEqual(start.turn + 3);
  await spawnSkeleton(page, 3, 'sleeping');

  await expect(page.locator('#log-messages-stream')).toContainText('Rest interrupted');
  const stopped = await page.evaluate(() => ({ turn: window.__cotwEngine!.turnCount, hp: window.__cotwEngine!.player.hp }));
  expect(stopped.hp, 'the rest stopped well short of full').toBeLessThan(start.max - 10);
  // It stays stopped: a further press only refuses, with the skeleton in sight.
  await page.keyboard.press('KeyR');
  await expect(page.locator('#log-messages-stream .log-line-newest')).toContainText('in sight');
  expect(await turnOf(page)).toBe(stopped.turn);
});

// ---- Selling, wearing, dropping and loading ----------------------------------------------------

const stackIds = (page: Page) => page.evaluate(() => window.__cotwInputHandler!.modalStack.getStackIds());

/** Stands the hero on a free tile beside `target` (engine staging) and returns the arrow that steps into it. */
async function standBeside(page: Page, target: { x: number; y: number }): Promise<string> {
  const dir = await page.evaluate(({ x, y }) => {
    const e = window.__cotwEngine!;
    for (const [dx, dy] of [[0, 1], [1, 0], [-1, 0], [0, -1]]) {
      const sx = x + dx;
      const sy = y + dy;
      if (!e.map.isPassable(sx, sy) || e.map.getEntityAt(sx, sy)) continue;
      e.map.moveEntity(e.player, sx, sy);
      e.updateFov();
      window.__cotwRenderer?.render();
      return `${-dx},${-dy}`;
    }
    return null;
  }, target);
  expect(dir, `no free tile beside ${target.x},${target.y}`).not.toBeNull();
  await expect.poll(() => page.evaluate(() => window.__cotwInputHandler!.isInputLocked)).toBe(false);
  return ARROWS[dir as keyof typeof ARROWS];
}

async function openInventory(page: Page): Promise<void> {
  await page.keyboard.press('KeyI');
  await expect(page.locator('[data-panel="backpack"]')).toBeVisible();
}

test('selling an item in a shop pays its price and moves it from the pack to the shelf', async ({ page }) => {
  // Staging: the merchant and the item come from the engine, so the test never depends on who
  // the town puts first or on what the kit holds; the hero carries something this merchant buys.
  const deal = await page.evaluate(() => {
    const e = window.__cotwEngine!;
    for (const npc of e.map.getAllEntities() as any[]) {
      const merchant = npc.shopId ? e.merchants.get(npc.shopId) : null;
      if (!merchant) continue;
      const item = e.player.inventory.primaryPack.getItems().find((i: any) => merchant.buysItem(i) && merchant.sellPrice(i) > 0);
      if (item) return { x: npc.x, y: npc.y, itemId: item.id, name: item.displayName, shopId: npc.shopId as string };
    }
    return null;
  });
  expect(deal, 'a merchant who buys something the hero carries').not.toBeNull();
  await page.keyboard.press(await standBeside(page, deal!));
  await expect.poll(() => stackIds(page)).toContain('shop');

  const shop = page.locator('#shop-dialog');
  await shop.locator('.st-subtab[data-act="tab-sell"]').click();
  const row = shop.locator('.shop-row', { hasText: deal!.name }).first();
  await row.click();
  const price = await shop.locator('.shop-detail .shop-price').innerText();
  const purse = shop.locator('.shop-purse-total');
  const purseBefore = await purse.innerText();
  const sold = () => page.evaluate(({ id, shopId }) => {
    const e = window.__cotwEngine!;
    return { carried: Boolean(e.player.inventory.findItemById(id)), onShelf: e.merchants.get(shopId)!.stock.some((i: any) => i.id === id), turn: e.turnCount };
  }, { id: deal!.itemId, shopId: deal!.shopId });
  const before = await sold();
  expect(before).toMatchObject({ carried: true, onShelf: false });

  await shop.locator('[data-act="trade"]').click();

  await expect(shop.locator('.shop-status')).toContainText(`Sold ${deal!.name} for ${price}`);
  await expect(purse).not.toHaveText(purseBefore);
  expect(await sold()).toEqual({ carried: false, onShelf: true, turn: before.turn });
  await expect(page.locator('#log-messages-stream')).toContainText(`Sold ${deal!.name}`);
  // The shop no longer lists it under Sell.
  await expect(shop.locator('.shop-row', { hasText: deal!.name })).toHaveCount(0);
});

test('E takes the wielded weapon off into the pack, and E on it there wields it again', async ({ page }) => {
  const weapon = await page.evaluate(() => {
    const w = window.__cotwEngine!.player.inventory.paperdoll.getItem('mainHand') as any;
    return w ? { id: w.id as string, name: w.displayName as string } : null;
  });
  expect(weapon, 'the hero starts wielding a weapon').not.toBeNull();
  const where = () =>
    page.evaluate((i) => {
      const inv = window.__cotwEngine!.player.inventory;
      return { wielded: inv.paperdoll.getItem('mainHand')?.id === i, inPack: inv.primaryPack.getItems().some((x: any) => x.id === i) };
    }, weapon!.id);
  expect(await where()).toEqual({ wielded: true, inPack: false });

  await openInventory(page);
  const slot = page.locator('[data-slot-id="mainHand"]');
  await expect(slot).toHaveAttribute('draggable', 'true');
  await slot.click();
  await page.keyboard.press('KeyE');

  await expect.poll(() => where(), 'E took the weapon off').toEqual({ wielded: false, inPack: true });
  await expect(slot).not.toHaveAttribute('draggable', 'true');
  const cell = page.locator('[data-cells="backpack"] .inv-cell', { hasText: weapon!.name }).first();
  await expect(cell).toBeVisible();
  await expect(page.locator('#log-messages-stream')).toContainText(weapon!.name);

  await cell.click();
  await page.keyboard.press('KeyE');

  await expect.poll(() => where(), 'E wielded it again').toEqual({ wielded: true, inPack: false });
  await expect(slot).toHaveAttribute('draggable', 'true');
});

test('D drops a carried item onto the ground and lists it in the ground panel', async ({ page }) => {
  // A single item that is not a container or coins, so no stack question and no purse is touched.
  const thing = await page.evaluate(() => {
    const i = window.__cotwEngine!.player.inventory.primaryPack.getItems().find((x: any) => x.quantity === 1 && x.category !== 'currency' && !x.getItems);
    return i ? { id: i.id as string, name: i.displayName as string } : null;
  });
  expect(thing, 'a single carried item').not.toBeNull();
  const state = () =>
    page.evaluate((i) => {
      const e = window.__cotwEngine!;
      return { carried: Boolean(e.player.inventory.findItemById(i)), underfoot: e.map.getItemsAt(e.player.x, e.player.y).some((x: any) => x.id === i) };
    }, thing!.id);
  expect(await state()).toEqual({ carried: true, underfoot: false });

  await openInventory(page);
  await page.locator('[data-cells="backpack"] .inv-cell', { hasText: thing!.name }).first().click();
  await page.keyboard.press('KeyD');

  await expect.poll(state, 'D dropped it').toEqual({ carried: false, underfoot: true });
  await expect(page.locator('[data-cells="ground"] .inv-cell', { hasText: thing!.name })).toHaveCount(1);
  await expect(page.locator('[data-cells="backpack"] .inv-cell', { hasText: thing!.name })).toHaveCount(0);
  await expect(page.locator('#log-messages-stream')).toContainText(thing!.name);
});

/** Save & exit from the pause menu, then Load that hero's slot: a second run in the same page, on a fresh engine. */
async function saveExitAndLoad(page: Page, saved: { name: string; floor: number }): Promise<void> {
  await page.evaluate(() => ((window as any).__endedRun = window.__cotwEngine));
  await page.keyboard.press('Escape');
  await page.locator('#btn-savequit-save-exit').click();
  await page.locator('#btn-menu-load').click();
  const card = page.locator('#save-slot-modal .slot-card[data-profile-id]', { hasText: saved.name });
  await expect(card).toHaveCount(1);
  await expect(card).toContainText(`Floor ${saved.floor}`);
  await card.locator('.btn-load-profile').click();
  await expect.poll(() => page.evaluate(() => window.__cotwEngine !== (window as any).__endedRun), 'a fresh engine took over').toBe(true);
}

test('Load a saved game brings back the hero as saved, on a fresh engine', async ({ page }) => {
  // Two steps and a wound, so the save differs from a new hero's.
  const dir = await page.evaluate(() => {
    const e = window.__cotwEngine!;
    const open = [[1, 0], [-1, 0], [0, 1], [0, -1]].find(([dx, dy]) => e.map.isPassable(e.player.x + dx, e.player.y + dy) && !e.map.getEntityAt(e.player.x + dx, e.player.y + dy));
    return open ? `${open[0]},${open[1]}` : null;
  });
  expect(dir, 'an open tile beside the hero').not.toBeNull();
  const key = ARROWS[dir as keyof typeof ARROWS];
  for (let step = 1; step <= 2; step++) {
    const before = await turnOf(page);
    await page.keyboard.press(key);
    await expect.poll(() => turnOf(page)).toBeGreaterThan(before);
  }
  const saved = await page.evaluate(() => {
    const e = window.__cotwEngine!;
    e.player.hp = e.player.maxHp - 7;
    return { name: e.player.name, hp: e.player.hp, x: e.player.x, y: e.player.y, turn: e.turnCount, floor: e.currentFloor };
  });

  await saveExitAndLoad(page, saved);
  const loaded = await page.evaluate(() => {
    const e = window.__cotwEngine!;
    return { name: e.player.name, hp: e.player.hp, x: e.player.x, y: e.player.y, turn: e.turnCount, floor: e.currentFloor };
  });
  expect(loaded).toEqual(saved);
  await expect(page.locator('#health-orb-text')).toHaveText(`${saved.hp}/${await page.evaluate(() => window.__cotwEngine!.player.maxHp)}`);
  await expect(page.locator('#save-slot-modal')).toBeHidden();
  // Play goes on: a key press spends a turn.
  await page.keyboard.press('Period');
  await expect.poll(() => turnOf(page)).toBeGreaterThan(saved.turn);
});

// ---- A second run in the same page ---------------------------------------------------------------

/**
 * Records, from now on, what the shop does to the modal stack and the pause (each once per opening,
 * however many runs the page has had), and every call the ended run's engine still gets.
 */
async function watchSecondRun(page: Page): Promise<void> {
  await page.evaluate(() => {
    const seen = { shopPushes: 0, shopRemoves: 0, paused: [] as boolean[], endedRunCalls: [] as string[] };
    (window as any).__seen = seen;
    const watch = (target: any, method: string, note: (arg: any) => void) => {
      const original = target[method].bind(target);
      target[method] = (...args: any[]) => {
        note(args[0]);
        return original(...args);
      };
    };
    const stack = window.__cotwInputHandler!.modalStack;
    watch(stack, 'push', (modal) => { if (modal.id === 'shop') seen.shopPushes += 1; });
    watch(stack, 'remove', (id) => { if (id === 'shop') seen.shopRemoves += 1; });
    watch(window.__cotwEngine, 'setPaused', (paused) => seen.paused.push(paused));
    const ended = (window as any).__endedRun;
    for (const method of ['handlePlayerAction', 'log', 'setPaused']) watch(ended, method, () => seen.endedRunCalls.push(method));
    for (const method of ['dispatch', 'performAction']) watch(ended.commandBus, method, () => seen.endedRunCalls.push(method));
  });
}

test('after a relaunch a shop opens and closes once, and the keys and mouse play the new run', async ({ page }) => {
  await saveExitAndLoad(page, await page.evaluate(() => ({ name: window.__cotwEngine!.player.name, floor: window.__cotwEngine!.currentFloor })));
  await watchSecondRun(page);
  const seen = () => page.evaluate(() => (window as any).__seen);
  const unlocked = () => expect.poll(() => page.evaluate(() => window.__cotwInputHandler!.isInputLocked)).toBe(false);

  // Quick spell and aim: 1 opens the reticle, a click on the skeleton fires it.
  const foe = await spawnSkeleton(page, 2, 'sleeping');
  const beforeCast = await turnOf(page);
  await page.keyboard.press('Digit1');
  await expect.poll(() => stackIds(page)).toEqual(['targeting']);
  const at = await clientPointOf(page, foe);
  await page.mouse.move(at.x, at.y);
  await page.mouse.click(at.x, at.y);
  await expect.poll(() => turnOf(page), 'the click fired the spell').toBeGreaterThan(beforeCast);
  expect(await stackIds(page)).toEqual([]);
  await unlocked();

  // Companion key and wheel, on a companion given to the new run alone.
  await page.evaluate((id) => {
    const e = window.__cotwEngine!;
    const skeleton = e.map.getEntityById(id);
    if (skeleton) e.removeEntity(skeleton);
    e.setWorldFlag('companion_bonded', true);
    e.summonCompanion(e.manifest.companions![0].id);
  }, foe.id);
  const companionOut = () => page.evaluate(() => Boolean(window.__cotwEngine!.companion));
  expect(await companionOut()).toBe(true);
  await page.keyboard.press('Shift+KeyC');
  await expect.poll(companionOut, 'Shift+C sent it away').toBe(false);
  await page.keyboard.press('Shift+KeyC');
  await expect.poll(companionOut, 'Shift+C called it back').toBe(true);
  await page.keyboard.down('KeyV');
  await expect.poll(() => stackIds(page)).toEqual(['radial-menu']);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.up('KeyV');
  await expect(page.locator('[data-act="view-companion"]'), "the wheel's south wedge opens its pack").toHaveAttribute('aria-selected', 'true');
  await page.evaluate(() => window.__cotwInputHandler!.modalStack.closeAll());

  // The shop, by walking into a merchant and closing it with its button: one entry, one pause.
  const merchant = await page.evaluate(() => {
    const e = window.__cotwEngine!;
    const npc = (e.map.getAllEntities() as any[]).find((n) => n.shopId && e.merchants.get(n.shopId));
    return npc ? { x: npc.x as number, y: npc.y as number } : null;
  });
  expect(merchant, 'a merchant in town').not.toBeNull();
  const step = await standBeside(page, merchant!);
  await page.evaluate(() => ((window as any).__seen.paused.length = 0));
  await page.keyboard.press(step);
  await expect.poll(() => stackIds(page)).toEqual(['shop']);
  expect(await seen()).toMatchObject({ shopPushes: 1, shopRemoves: 0, paused: [true] });
  await page.locator('#shop-close').click();
  await expect.poll(() => stackIds(page)).toEqual([]);
  expect(await seen()).toMatchObject({ shopPushes: 1, shopRemoves: 1, paused: [true, false] });

  // The context key talks to the merchant beside the hero.
  await page.keyboard.press('KeyF');
  await expect.poll(() => stackIds(page), 'F talks to the merchant').toEqual(['shop']);
  await page.locator('#shop-close').click();

  // The potion row's key heals the new run's hero.
  const slot = await healingSlot(page);
  await page.evaluate(() => (window.__cotwEngine!.player.hp = 3));
  await page.keyboard.press(`Shift+Digit${slot + 1}`);
  await expect.poll(() => page.evaluate(() => window.__cotwEngine!.player.hp), 'HP after the draught').toBeGreaterThan(3);

  expect((await seen()).endedRunCalls, 'nothing acted on the run that ended').toEqual([]);
});

// ---- After a relaunch: windows, shops, containers and the other ways into a run -----------------

/** Save & exit, then load the hero again: the run every test below plays on, on a fresh engine. */
async function relaunch(page: Page): Promise<void> {
  await saveExitAndLoad(page, await page.evaluate(() => ({ name: window.__cotwEngine!.player.name, floor: window.__cotwEngine!.currentFloor })));
  await expect.poll(() => page.evaluate(() => window.__cotwInputHandler!.isInputLocked)).toBe(false);
}

/** The engine on screen now, so a later check can tell that another run took over. */
const markRun = (page: Page) => page.evaluate(() => ((window as any).__markedRun = window.__cotwEngine));
const runChanged = (page: Page) => page.evaluate(() => window.__cotwEngine !== (window as any).__markedRun);

test('after a relaunch F1, F2 and F3 each open their window and close it again', async ({ page }) => {
  await relaunch(page);

  await page.keyboard.press('F1');
  await expect.poll(() => stackIds(page)).toEqual(['context_help']);
  await expect(page.locator('#context-help-overlay')).toBeVisible();
  await page.keyboard.press('F1');
  await expect.poll(() => stackIds(page), 'F1 closed the help card').toEqual([]);

  await page.keyboard.press('F2');
  await expect.poll(() => stackIds(page)).toEqual(['diagnostic-modal']);
  await expect(page.locator('#diagnostic-modal')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect.poll(() => stackIds(page), 'Escape closed the triage menu').toEqual([]);

  await page.keyboard.press('F3');
  await expect(page.locator('#feedback-modal')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#feedback-modal')).toBeHidden();
  expect(await stackIds(page)).toEqual([]);
});

test('after a relaunch the command palette runs a command and Shift+M reads the log', async ({ page }) => {
  await relaunch(page);

  await page.keyboard.press('Control+KeyK');
  await expect.poll(() => stackIds(page)).toEqual(['command-palette']);
  await page.locator('#cmd-palette-input').fill('Open Inventory');
  await expect(page.locator('.cp-item')).toHaveCount(1);
  await page.keyboard.press('Enter');
  await expect(page.locator('[data-panel="backpack"]'), 'the palette opened the inventory').toBeVisible();
  expect(await stackIds(page)).not.toContain('command-palette');
  await page.keyboard.press('Escape');
  await expect.poll(() => stackIds(page)).toEqual([]);

  await page.keyboard.press('Shift+KeyM');
  await expect.poll(() => stackIds(page)).toEqual(['message-log']);
  await expect(page.locator('#message-log-history')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect.poll(() => stackIds(page)).toEqual([]);
});

/** Walks into the townsperson `npcId` and waits for the window that opens. */
async function visitTownsperson(page: Page, npcId: string): Promise<void> {
  const at = await page.evaluate((id) => {
    const npc = window.__cotwEngine!.map.getEntityById(id);
    return npc ? { x: npc.x, y: npc.y } : null;
  }, npcId);
  expect(at, `${npcId} in town`).not.toBeNull();
  await page.keyboard.press(await standBeside(page, at!));
  await expect.poll(() => stackIds(page)).toEqual(['shop']);
}

test("after a relaunch the sage's bestiary link and the rune-smith's rune link open the Character menu", async ({ page }) => {
  await relaunch(page);

  await visitTownsperson(page, 'npc-sage');
  await page.locator('[data-act="bestiary"]').click();
  await expect.poll(() => stackIds(page), "the sage's link left the shop for the menu").toEqual(['character-menu']);
  await expect(page.locator('#character-menu-modal')).toBeVisible();
  await expect(page.locator('#character-menu-modal .character-menu-tab-btn[aria-selected="true"]')).toHaveAttribute('data-tab-id', 'bestiary');
  await page.keyboard.press('Escape');
  await expect.poll(() => stackIds(page)).toEqual([]);

  // The rune-smith's rank link works once the rune is awake.
  await page.evaluate(() => (window.__cotwEngine!.player.hasDiscoveredRune = true));
  await visitTownsperson(page, 'npc-rune-smith');
  await page.locator('[data-act="rune-ranks"]').click();
  await expect.poll(() => stackIds(page), "the rune-smith's link left the shop for the menu").toEqual(['character-menu']);
  await expect(page.locator('#character-menu-modal .character-menu-tab-btn[aria-selected="true"]')).toHaveAttribute('data-tab-id', 'character');
});

test('after a relaunch a double-click on a container at the hero feet opens it in the inventory', async ({ page }) => {
  await relaunch(page);
  // A chest under the hero, built as the pack's own bag is (engine staging). The hero's tile is the
  // one the camera keeps still, so the double-click lands on it in every browser; a chest beside the
  // hero is reached by a click that first walks the hero, and the view moves under the second click.
  const chest = await page.evaluate(() => {
    const e = window.__cotwEngine!;
    const Bag = (e.player.inventory.primaryPack as any).constructor;
    const box = new Bag({
      id: 'e2e-chest', name: 'Old Chest', category: 'container', weight: 1000, bulk: 1000,
      containerType: 'chest', maxWeightCapacity: 50000, maxBulkCapacity: 50000,
    });
    e.map.addItemAt(e.player.x, e.player.y, box);
    window.__cotwRenderer?.render();
    return { x: e.player.x, y: e.player.y, id: box.id as string };
  });
  expect(chest).not.toBeNull();

  const at = await clientPointOf(page, chest!);
  await page.mouse.dblclick(at.x, at.y);
  await expect.poll(() => stackIds(page), 'the double-click opened the inventory').toEqual(['character-menu']);
  await expect(page.locator('[data-panel="backpack"]')).toBeVisible();
  await expect(page.locator('.inv-crumbs, [data-crumb]').first(), "the chest's own view is open").toBeVisible();
});

/** Leaves the hero at 1 HP beside a hunting skeleton, then plays on until the end-of-run screen is up. */
async function dieOnTheSpot(page: Page): Promise<void> {
  await spawnSkeleton(page, 1, 'hunting');
  await page.evaluate(() => (window.__cotwEngine!.player.hp = 1));
  await expect(async () => {
    await page.keyboard.press('Period');
    await expect(page.locator('#btn-game-over-return')).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 15_000 });
}

test('after a relaunch and a death, "Load the autosave" brings the hero back alive', async ({ page }) => {
  await relaunch(page);
  const hero = await page.evaluate(() => ({ name: window.__cotwEngine!.player.name, floor: window.__cotwEngine!.currentFloor }));
  await markRun(page);
  await dieOnTheSpot(page);

  const load = page.locator('#btn-game-over-autosave');
  await expect(load).toContainText('Load the autosave');
  await load.click();
  await expect(page.locator('#btn-game-over-return')).toBeHidden();
  expect(await runChanged(page), 'a fresh engine took over').toBe(true);
  expect(await page.evaluate(() => ({ name: window.__cotwEngine!.player.name, floor: window.__cotwEngine!.currentFloor, alive: window.__cotwEngine!.player.isAlive() })))
    .toEqual({ ...hero, alive: true });
  // Play goes on.
  await passATurn(page);
});

test('after a relaunch and a death, Return to title leads to a new hero who plays', async ({ page }) => {
  await relaunch(page);
  await markRun(page);
  await dieOnTheSpot(page);
  await page.locator('#btn-game-over-return').click();

  await page.locator('#btn-menu-new-game').click();
  await createAndEmbark(page);
  await expect.poll(() => runChanged(page), 'a new engine took over').toBe(true);
  await pastTheOpening(page);
  expect(await page.evaluate(() => window.__cotwEngine!.player.isAlive())).toBe(true);
  await passATurn(page);
});

test('after a relaunch F2 > Load State From Report swaps in the reported run', async ({ page }) => {
  await relaunch(page);
  // A few turns, so the report holds a trail to replay.
  for (let i = 0; i < 3; i++) {
    await passATurn(page);
  }
  const turn = await turnOf(page);
  await markRun(page);

  await page.keyboard.press('F2');
  await expect(page.locator('#diagnostic-modal')).toBeVisible();
  await page.locator('#tab-btn-triage').click();
  // F2 rebuilds the tab every half second, which outlasts locator.click's checks in WebKit.
  const [download] = await Promise.all([
    page.waitForEvent('download'),
    page.locator('#btn-diag-download').dispatchEvent('click'),
  ]);
  const report = await readFile((await download.path())!, 'utf8');
  expect(report).toContain('replay');

  // The paste and the click in one step: the tab's half-second rebuild would empty a pasted box.
  await page.evaluate((text) => {
    (document.getElementById('input-triage-report') as HTMLTextAreaElement).value = text;
    document.getElementById('btn-triage-load-report')!.click();
  }, report);
  await expect.poll(() => runChanged(page), 'the reported run took over').toBe(true);
  await expect(page.locator('#diagnostic-modal')).toBeHidden();
  expect(await turnOf(page)).toBe(turn);
});

test('after a relaunch a dropped save file replaces the run with its hero', async ({ page }) => {
  await relaunch(page);
  await page.evaluate(() => (window.__cotwEngine!.player.hp = window.__cotwEngine!.player.maxHp - 5));
  const saved = await page.evaluate(() => ({ name: window.__cotwEngine!.player.name, hp: window.__cotwEngine!.player.hp }));

  await page.keyboard.press('Escape');
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#btn-savequit-export-cotw').click()]);
  const content = await readFile((await download.path())!, 'utf8');
  await page.keyboard.press('Escape');
  await expect.poll(() => stackIds(page)).toEqual([]);

  await markRun(page);
  await page.evaluate((text) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([text], 'hero.cotw', { type: 'application/json' }));
    document.getElementById('game-container')!.dispatchEvent(new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true }));
  }, content);

  await expect.poll(() => runChanged(page), 'the dropped hero took over').toBe(true);
  expect(await page.evaluate(() => ({ name: window.__cotwEngine!.player.name, hp: window.__cotwEngine!.player.hp }))).toEqual(saved);
  await passATurn(page);
});
