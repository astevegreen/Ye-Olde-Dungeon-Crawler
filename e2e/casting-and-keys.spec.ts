import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createAndEmbark, pastTheOpening } from './newHero';

// Aiming, the key kept while effects play, and Enter on the first-time hint, on the shipped
// bundle with real key presses (AI playtest rounds 1-8).
const BUNDLE = resolve(process.cwd(), 'dist', 'index.html');

const NO_LINE = 'something solid is in the way';

/** A lit clearing around the hero: one kobold behind a fountain two steps east, one four steps south in the open. */
async function clearing(page: Page): Promise<{ behind: number[]; open: number[]; hero: number[] }> {
  expect(existsSync(BUNDLE), `${BUNDLE} is missing; run \`npm run build\` first`).toBe(true);
  await page.goto(pathToFileURL(BUNDLE).href);
  await page.locator('#btn-menu-new-game').click();
  await createAndEmbark(page);
  await pastTheOpening(page);
  const at = await page.evaluate(async () => {
    const e = window.__cotwEngine!;
    e.diagnostics.toggleGodMode();
    e.diagnostics.jumpToFloor(2);
    await new Promise((r) => setTimeout(r, 300));
    const [x, y] = [20, 15];
    const floor = { ...e.map.getTile(e.player.x, e.player.y)!, type: 'floor', isStairsUp: false, isStairsDown: false };
    for (const m of e.map.getAllEntities()) if (m !== e.player) e.removeEntity(m);
    for (let dy = -6; dy <= 6; dy++) for (let dx = -6; dx <= 6; dx++) e.map.setTile(x + dx, y + dy, floor);
    e.map.setTile(x + 2, y, { ...floor, type: 'fountain', name: 'Fountain', passable: false, walkable: false, transparent: true, blocksProjectiles: true });
    e.map.moveEntity(e.player, x, y);
    for (const [dx, dy] of [[3, 0], [0, 4]]) e.diagnostics.spawnMonster('kobold', { position: { x: x + dx, y: y + dy }, aiState: 'sleeping' });
    e.player.restoreMana(e.player.maxMana);
    e.updateFov();
    window.__cotwRenderer!.render();
    return { behind: [x + 3, y], open: [x, y + 4], hero: [x, y], seen: [e.fov.isVisible(x + 3, y), e.fov.isVisible(x, y + 4)] };
  });
  expect(at.seen, 'both kobolds are in sight').toEqual([true, true]);
  await expect.poll(() => page.evaluate(() => window.__cotwInputHandler!.isInputLocked)).toBe(false);
  return at;
}

const look = (page: Page) =>
  page.evaluate(() => {
    const e = window.__cotwEngine!;
    const t = window.__cotwRenderer!.targetingOverlay;
    return { turn: e.turnCount, mana: e.player.mana, at: [e.player.x, e.player.y], aiming: t.isOpen, reticle: [t.reticleX, t.reticleY], log: e.messages.slice(-4).join('\n') };
  });

test('the aim opens on the foe the bolt reaches; one behind a fountain is refused free, with the aim kept', async ({ page }) => {
  const { behind, open } = await clearing(page);
  const before = await look(page);

  await page.keyboard.press('Digit1');
  await expect.poll(async () => (await look(page)).aiming).toBe(true);
  expect((await look(page)).reticle, 'past the nearer kobold, on the one in the open').toEqual(open);

  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowUp');
  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowRight');
  expect((await look(page)).reticle).toEqual(behind);
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await look(page)).log).toContain(NO_LINE);
  expect(await look(page)).toMatchObject({ turn: before.turn, mana: before.mana, aiming: true, reticle: behind });

  for (let i = 0; i < 3; i++) await page.keyboard.press('ArrowLeft');
  for (let i = 0; i < 4; i++) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await look(page)).turn).toBe(before.turn + 1);
  const after = await look(page);
  expect(after.aiming).toBe(false);
  expect(after.mana).toBeLessThan(before.mana);
});

test('a key pressed while a bolt flies acts once when it lands', async ({ page }) => {
  const { hero } = await clearing(page);
  const before = await look(page);
  await page.keyboard.press('Digit1');
  await expect.poll(async () => (await look(page)).aiming).toBe(true);
  // A second hold beside the bolt's own, so the presses land inside it on any machine.
  await page.evaluate(() => ((window as any).__release = window.__cotwInputHandler!.holdInput()));
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await look(page)).turn).toBe(before.turn + 1);
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowLeft');
  await expect.poll(() => page.evaluate(() => window.__cotwRenderer!.fxRunner.isPlaying), 'the bolt has landed').toBe(false);
  expect(await look(page), 'nothing acts while input is held').toMatchObject({ turn: before.turn + 1, at: hero });

  await page.evaluate(() => (window as any).__release());
  await expect.poll(async () => (await look(page)).turn).toBeGreaterThan(before.turn + 1);
  expect(await look(page), 'the last key alone, once').toMatchObject({ turn: before.turn + 2, at: [hero[0] - 1, hero[1]] });
});

test('a second spell and its Enter, pressed while the first bolt flies, fire when it lands', async ({ page }) => {
  await clearing(page);
  const before = await look(page);
  await page.keyboard.press('Digit1');
  await expect.poll(async () => (await look(page)).aiming).toBe(true);
  // A second hold beside the bolt's own, so the presses land inside it on any machine.
  await page.evaluate(() => ((window as any).__release = window.__cotwInputHandler!.holdInput()));
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await look(page)).turn).toBe(before.turn + 1);
  const mana = (await look(page)).mana;
  await page.keyboard.press('Digit1');
  await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(() => window.__cotwRenderer!.fxRunner.isPlaying), 'the bolt has landed').toBe(false);
  expect(await look(page), 'nothing acts while input is held').toMatchObject({ turn: before.turn + 1, aiming: false });

  await page.evaluate(() => (window as any).__release());
  await expect.poll(async () => (await look(page)).turn).toBe(before.turn + 2);
  const after = await look(page);
  expect(after.aiming).toBe(false);
  expect(after.mana).toBeLessThan(mana);
});

test('Enter closes the first-time hint without reaching the game, and stays the aim’s while aiming', async ({ page }) => {
  await clearing(page);
  const offer = () =>
    page.evaluate(() => {
      const hints = window.__cotwInputHandler!.firstTimeHints as any;
      const e = window.__cotwEngine!;
      hints.clear();
      e.player.tutorialFlags = {};
      hints.offer(e, ['altar']);
    });
  const card = page.locator('.sb-hint');
  await offer();
  await expect(card).toBeVisible();
  const before = await look(page);
  await page.keyboard.press('Enter');
  await expect(card).toBeHidden();
  expect(await look(page)).toMatchObject({ turn: before.turn, log: before.log });

  await offer();
  const title = await card.locator('.sb-title').textContent();
  await page.keyboard.press('Digit1');
  await expect.poll(async () => (await look(page)).aiming).toBe(true);
  await page.keyboard.press('Enter');
  await expect.poll(async () => (await look(page)).turn, 'Enter fired the aim').toBe(before.turn + 1);
  expect(await card.locator('.sb-title').textContent(), 'the hint stays').toBe(title);
});
