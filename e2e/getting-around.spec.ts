import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createAndEmbark, pastTheOpening } from './newHero';

// Walking by mouse on the shipped bundle (owner, 21 Dec 2026): one click is one step with an awake
// foe in sight, dragging the hero is one step a space, and the map and Shift+F walk to a place.
const BUNDLE = resolve(process.cwd(), 'dist', 'index.html');

type Tile = [number, number];
type Foe = { at: Tile; aiState: 'sleeping' | 'hunting' };

/** Floor 2 as one lit, empty hall with the hero at `hero`, and the foes given. A foe never acts. */
async function hall(page: Page, { hero = [20, 15] as Tile, foes = [] as Foe[], size = { width: 1280, height: 720 } } = {}): Promise<Tile> {
  expect(existsSync(BUNDLE), `${BUNDLE} is missing; run \`npm run build\` first`).toBe(true);
  await page.setViewportSize(size);
  await page.goto(pathToFileURL(BUNDLE).href);
  await page.locator('#btn-menu-new-game').click();
  await createAndEmbark(page);
  await pastTheOpening(page);
  const mapSize = await page.evaluate(
    async ({ hero, foes }) => {
      const e = window.__cotwEngine!;
      e.diagnostics.toggleGodMode();
      e.diagnostics.jumpToFloor(2);
      await new Promise((r) => setTimeout(r, 300));
      const floor = { ...e.map.getTile(e.player.x, e.player.y)!, type: 'floor', isStairsUp: false, isStairsDown: false };
      for (const m of e.map.getAllEntities()) if (m !== e.player) e.removeEntity(m);
      for (const { x, y, items } of e.map.getAllGroundItems()) for (const item of [...items]) e.map.removeItemAt(x, y, item.id);
      for (const trap of e.map.getAllTraps()) e.map.removeTrapAt(trap.x, trap.y);
      for (let y = 1; y < e.map.height - 1; y++) for (let x = 1; x < e.map.width - 1; x++) e.map.setTile(x, y, floor);
      e.map.lit = true;
      e.map.moveEntity(e.player, hero[0], hero[1]);
      for (const foe of foes) {
        const m = e.diagnostics.spawnMonster('kobold', { position: { x: foe.at[0], y: foe.at[1] }, aiState: foe.aiState })!;
        // It stays as it is, wherever the hero goes: these tests are about the hero's steps.
        Object.defineProperty(m, 'aiState', { get: () => foe.aiState, set: () => {} });
        (m as any).takeTurn = () => null;
        m.speed = 0;
      }
      e.updateFov();
      window.__cotwRenderer!.render();
      return [e.map.width, e.map.height] as [number, number];
    },
    { hero, foes }
  );
  await expect.poll(() => page.evaluate(() => window.__cotwInputHandler!.isInputLocked)).toBe(false);
  return mapSize;
}

const state = (page: Page) =>
  page.evaluate(() => {
    const e = window.__cotwEngine!;
    const r = window.__cotwRenderer! as any;
    return {
      at: [e.player.x, e.player.y],
      turn: e.turnCount,
      camera: [r.camera.startX, r.camera.startY],
      walking: r.navigationController!.isNavigating,
      exploring: window.__cotwInputHandler!.autoExplorer!.active,
      log: e.messages.slice(-3).join('\n'),
    };
  });

/** Waits until the hero has stood still, no walk under way, for twenty frames together. */
const atRest = (page: Page) =>
  page.evaluate(async () => {
    const e = window.__cotwEngine!;
    const nav = window.__cotwRenderer!.navigationController!;
    let [still, was] = [0, ''];
    while (still < 20) {
      await new Promise((r) => requestAnimationFrame(r));
      const now = `${e.player.x},${e.player.y},${e.turnCount}`;
      still = now === was && !nav.isNavigating ? still + 1 : 0;
      was = now;
    }
  });

/** The page point at the middle of a map tile, and one tile's width on the page. */
const pointOf = (page: Page, [x, y]: Tile) =>
  page.evaluate(
    ({ x, y }) => {
      const r = window.__cotwRenderer! as any;
      const s = r.camera.worldToScreen(x, y, r.cellSize, r.offsetX, r.offsetY);
      const a = r.viewport.virtualToClient(s.x + r.cellSize / 2, s.y + r.cellSize / 2);
      const b = r.viewport.virtualToClient(s.x + r.cellSize * 1.5, s.y + r.cellSize / 2);
      return { x: a.x, y: a.y, tile: b.x - a.x };
    },
    { x, y }
  );

const clickTile = async (page: Page, tile: Tile) => {
  const p = await pointOf(page, tile);
  await page.mouse.click(p.x, p.y);
};

test('one click is one step while an awake foe is in sight', async ({ page }) => {
  await hall(page, { foes: [{ at: [20, 10], aiState: 'hunting' }] });
  const before = await state(page);
  await clickTile(page, [25, 15]);
  await atRest(page);
  expect(await state(page)).toMatchObject({ at: [21, 15], turn: before.turn + 1, walking: false });
  await clickTile(page, [25, 15]);
  await atRest(page);
  expect(await state(page)).toMatchObject({ at: [22, 15], turn: before.turn + 2 });
});

test('a sleeping foe leaves a click the whole walk', async ({ page }) => {
  await hall(page, { foes: [{ at: [20, 10], aiState: 'sleeping' }] });
  await clickTile(page, [25, 15]);
  await expect.poll(async () => (await state(page)).at).toEqual([25, 15]);
});

for (const size of [
  { width: 1280, height: 720 },
  { width: 1920, height: 1080 },
  { width: 900, height: 600 },
]) {
  test(`dragging the hero is one step a space, and held still none (${size.width}x${size.height})`, async ({ page }) => {
    await hall(page, { size, foes: [{ at: [20, 9], aiState: 'hunting' }] });
    const before = await state(page);
    const from = await pointOf(page, [20, 15]);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    for (let i = 1; i <= 3; i++) {
      await page.mouse.move(from.x + from.tile * i, from.y, { steps: 4 });
      await expect.poll(async () => (await state(page)).at).toEqual([20 + i, 15]);
    }
    const held = await state(page);
    expect(held.turn).toBe(before.turn + 3);
    expect(held.camera[0], 'the camera has followed at least twice').toBeGreaterThanOrEqual(before.camera[0] + 2);
    // Held where it is, trembling a little, through redraws.
    for (let i = 0; i < 6; i++) {
      await page.mouse.move(from.x + from.tile * 3 + (i % 2) * 3, from.y);
      await page.evaluate(() => window.__cotwRenderer!.render());
      await atRest(page);
    }
    expect(await state(page)).toMatchObject({ at: [23, 15], turn: before.turn + 3 });
    // Back a space, still in the one drag; the release walks nowhere.
    await page.mouse.move(from.x + from.tile * 2, from.y, { steps: 4 });
    await expect.poll(async () => (await state(page)).at).toEqual([22, 15]);
    await page.mouse.up();
    await atRest(page);
    expect(await state(page)).toMatchObject({ at: [22, 15], turn: before.turn + 4, walking: false });
  });
}

test("a drag at the map's edge, where the camera stands still, and into its wall", async ({ page }) => {
  await hall(page, { hero: [3, 3] });
  const before = await state(page);
  const from = await pointOf(page, [3, 3]);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x - from.tile * 2, from.y, { steps: 8 });
  await expect.poll(async () => (await state(page)).at).toEqual([1, 3]);
  expect((await state(page)).camera).toEqual(before.camera);
  await page.mouse.move(from.x - from.tile * 3, from.y, { steps: 4 });
  await page.mouse.up();
  await atRest(page);
  expect(await state(page)).toMatchObject({ at: [1, 3], walking: false });
});

test('a drag into a foe strikes once for the space crossed, and the click after it is dropped', async ({ page }) => {
  await hall(page, { foes: [{ at: [21, 15], aiState: 'hunting' }] });
  const before = await state(page);
  const from = await pointOf(page, [20, 15]);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + from.tile, from.y, { steps: 4 });
  await page.mouse.up();
  await atRest(page);
  expect(await state(page)).toMatchObject({ at: [20, 15], turn: before.turn + 1 });
});

test('a drag while an effect plays keeps the last step alone', async ({ page }) => {
  await hall(page);
  const from = await pointOf(page, [20, 15]);
  await page.evaluate(() => ((window as any).__release = window.__cotwInputHandler!.holdInput()));
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + from.tile * 4, from.y, { steps: 12 });
  await atRest(page);
  expect((await state(page)).at).toEqual([20, 15]);
  await page.evaluate(() => (window as any).__release());
  await atRest(page);
  expect((await state(page)).at).toEqual([21, 15]);
  await page.mouse.up();
});

test('a window opened during a drag ends it', async ({ page }) => {
  await hall(page);
  const from = await pointOf(page, [20, 15]);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + from.tile, from.y, { steps: 4 });
  await expect.poll(async () => (await state(page)).at).toEqual([21, 15]);
  await page.keyboard.press('KeyM');
  await expect(page.locator('#map-viewer')).toBeVisible();
  await page.keyboard.press('KeyM');
  await expect(page.locator('#map-viewer')).toBeHidden();
  await page.mouse.move(from.x + from.tile * 4, from.y, { steps: 8 });
  await page.mouse.up();
  await atRest(page);
  expect(await state(page)).toMatchObject({ at: [21, 15], walking: false });
});

test('a double-click on the hero still picks up', async ({ page }) => {
  await hall(page);
  const left = () =>
    page.evaluate(() => {
      const e = window.__cotwEngine!;
      return e.map.getItemsAt(e.player.x, e.player.y).length;
    });
  await page.evaluate(() => {
    const e = window.__cotwEngine!;
    const item = e.player.inventory.primaryPack.getItems()[0] ?? e.player.inventory.belt!.getItems()[0];
    e.player.inventory.primaryPack.removeItem(item.id);
    e.map.addItemAt(e.player.x, e.player.y, item);
  });
  expect(await left()).toBe(1);
  const p = await pointOf(page, [20, 15]);
  await page.mouse.dblclick(p.x, p.y);
  await expect.poll(left).toBe(0);
});

test.describe('by touch', () => {
  // Playwright alone can only tap; the drag goes through Chromium's own protocol.
  test.skip(({ browserName }) => browserName !== 'chromium', 'real touch drags need the Chromium protocol');

  test('a finger drags the hero too', async ({ browser }) => {
    const context = await browser.newContext({ hasTouch: true });
    const page = await context.newPage();
    await hall(page);
    const from = await pointOf(page, [20, 15]);
    const cdp = await context.newCDPSession(page);
    const touch = (type: 'touchStart' | 'touchMove' | 'touchEnd', dx = 0) =>
      cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: from.x + dx, y: from.y }] });
    await touch('touchStart');
    for (let i = 1; i <= 12; i++) await touch('touchMove', (from.tile * 3 * i) / 12);
    await touch('touchEnd');
    await atRest(page);
    expect(await state(page)).toMatchObject({ at: [23, 15], walking: false });
    await context.close();
  });
});

test('the Stairs button walks to the stairs down, and takes them from there', async ({ page }) => {
  await hall(page);
  await page.evaluate(() => {
    const e = window.__cotwEngine!;
    e.map.setTile(24, 15, { ...e.map.getTile(1, 1)!, type: 'stairs_down', name: 'Stairs Down', isStairsDown: true });
  });
  await page.locator('#btn-hud-stairs').click();
  await expect.poll(async () => (await state(page)).at).toEqual([24, 15]);
  await atRest(page);
  expect(await page.evaluate(() => window.__cotwEngine!.currentFloor)).toBe(2);
  await page.locator('#btn-hud-stairs').click();
  await expect.poll(() => page.evaluate(() => window.__cotwEngine!.currentFloor)).toBe(3);
});

test('a click while effects play is kept, and walks when they end', async ({ page }) => {
  await hall(page);
  await page.evaluate(() => ((window as any).__release = window.__cotwInputHandler!.holdInput()));
  await clickTile(page, [23, 15]);
  await atRest(page);
  expect((await state(page)).at).toEqual([20, 15]);
  await page.evaluate(() => (window as any).__release());
  await expect.poll(async () => (await state(page)).at).toEqual([23, 15]);
});

test('with a spell aimed and no foe in sight, a click on the floor warns and costs nothing; a second there casts', async ({ page }) => {
  await hall(page);
  const before = await state(page);
  const aiming = () => page.evaluate(() => window.__cotwRenderer!.targetingOverlay.isOpen);
  await page.keyboard.press('Digit1');
  await expect.poll(aiming).toBe(true);
  await clickTile(page, [23, 15]);
  await expect.poll(async () => (await state(page)).log).toContain('Click there again to cast anyway');
  expect(await state(page)).toMatchObject({ at: [20, 15], turn: before.turn });
  expect(await aiming()).toBe(true);
  await clickTile(page, [23, 15]);
  await expect.poll(async () => (await state(page)).turn).toBe(before.turn + 1);
  expect(await aiming()).toBe(false);
});

test('Shift+F and a click on the full map walk there; neither begins with an awake foe in sight', async ({ page }) => {
  await hall(page);
  await page.evaluate(() => {
    const e = window.__cotwEngine!;
    e.map.setTile(26, 17, { ...e.map.getTile(1, 1)!, type: 'stairs_down', name: 'Stairs Down', isStairsDown: true });
  });
  await page.keyboard.press('Shift+KeyF');
  await expect.poll(async () => (await state(page)).at).toEqual([26, 17]);

  const clickMap = async (tile: Tile) => {
    await page.keyboard.press('KeyM');
    await expect(page.locator('#map-viewer')).toBeVisible();
    const p = await page.evaluate(([x, y]) => {
      const c = document.getElementById('map-viewer-canvas') as HTMLCanvasElement;
      const { width: w, height: h } = window.__cotwEngine!.map;
      const cell = Math.max(1, Math.min(Math.round(48 * devicePixelRatio), Math.floor(Math.min(c.width / w, c.height / h))));
      const box = c.getBoundingClientRect();
      const scale = box.width / c.offsetWidth;
      const at = (i: number, size: number, n: number, css: number) => ((Math.floor((size - n * cell) / 2) + (i + 0.5) * cell) * css) / size;
      return { x: box.left + (c.clientLeft + at(x, c.width, w, c.clientWidth)) * scale, y: box.top + (c.clientTop + at(y, c.height, h, c.clientHeight)) * scale };
    }, tile);
    await page.mouse.click(p.x, p.y);
    await expect(page.locator('#map-viewer')).toBeHidden();
  };
  await clickMap([18, 12]);
  await expect.poll(async () => (await state(page)).at).toEqual([18, 12]);

  await page.evaluate(() => {
    const m = window.__cotwEngine!.diagnostics.spawnMonster('kobold', { position: { x: 18, y: 6 }, aiState: 'hunting' })!;
    m.speed = 0;
    window.__cotwEngine!.updateFov();
  });
  for (const go of [() => clickMap([24, 12]), () => page.keyboard.press('Shift+KeyF')]) {
    await go();
    await atRest(page);
    const now = await state(page);
    expect(now.at).toEqual([18, 12]);
    expect(now.log).toMatch(/Not while an? .* is in sight\./);
  }
});

test('a HUD button stops auto-explore under way', async ({ page }) => {
  await hall(page, { hero: [2, 2] });
  await page.evaluate(() => {
    const e = window.__cotwEngine!;
    e.map.lit = false;
    // Forget the floor, so there is ground to explore.
    (e.fov as any).visibility.forEach((row: unknown[]) => row.fill(0));
    e.updateFov();
  });
  for (const button of ['#btn-hud-wait', '#btn-hud-search', '#btn-hud-rest']) {
    await page.keyboard.press('Shift+KeyO');
    expect((await state(page)).exploring).toBe(true);
    await page.locator(button).click();
    const after = await state(page);
    expect(after).toMatchObject({ exploring: false, walking: false });
    await atRest(page);
    expect((await state(page)).at, 'it walks no further').toEqual(after.at);
  }
});
