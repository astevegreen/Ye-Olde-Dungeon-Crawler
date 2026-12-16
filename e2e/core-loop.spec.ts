import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { existsSync } from 'node:fs';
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

test('a healing potion on its key raises HP, spends one bottle and one turn', async ({ page }) => {
  // The potion row pins the kit's potions in order (the poultice first, which cures poison and
  // does not heal), so the slot is read off the row as drawn, as a player would read it.
  const slotLabels = () => page.locator('#potion-row .potion-slot').evaluateAll((els) => els.map((el) => el.getAttribute('aria-label') ?? ''));
  const healer = await page.evaluate(() => {
    const potion = window.__cotwEngine!.player.inventory
      .getAllCarriedItems()
      .find((it: any) => it.effects?.some((f: any) => f.type === 'restore_hp')) as any;
    return potion ? (potion.unitDisplayName as string) : null;
  });
  const labels = await slotLabels();
  const index = healer ? labels.findIndex((label) => label.startsWith(healer)) : -1;
  expect(index, `a potion slot holding the healing potion ${healer}; the row reads ${JSON.stringify(labels)}`).toBeGreaterThanOrEqual(0);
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
      `Shift+Digit${index + 1} did not heal. Slots: ${JSON.stringify(await slotLabels())}; open windows: ${JSON.stringify(state.modals)}; ` +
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
