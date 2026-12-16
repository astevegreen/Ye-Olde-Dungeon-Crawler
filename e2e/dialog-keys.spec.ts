import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pastTheOpening } from './newHero';

/**
 * Enter, Space and the number pad's Enter press the dialog button that has focus, once
 * (ARCHITECTURE.md §6). The game clicks it on keydown and cancels the key; whether the
 * browser adds a click of its own is the browser's doing, on keypress for Enter and on keyup
 * for Space, and happy-dom does neither (dialogKeyPress.test.ts). So this runs in all three,
 * and sends each key as a separate down and up.
 */
const BUNDLE = resolve(process.cwd(), 'dist', 'index.html');

/** Each way to press a button; `downs` past the first are the key's auto-repeats. */
const PRESSES = [
  { name: 'Enter', key: 'Enter', downs: 1 },
  { name: 'Space', key: 'Space', downs: 1 },
  { name: 'NumpadEnter', key: 'NumpadEnter', downs: 1 },
  { name: 'Space, held', key: 'Space', downs: 5 },
] as const;
type Press = (typeof PRESSES)[number];

declare global {
  interface Window {
    /** Every click on a button of the page, with the key event it came after. */
    __buttonClicks?: string[];
  }
}

async function embarkAndCountClicks(page: Page): Promise<void> {
  expect(existsSync(BUNDLE), `${BUNDLE} is missing; run \`npm run build\` first`).toBe(true);
  await page.goto(pathToFileURL(BUNDLE).href);
  await page.locator('#btn-menu-new-game').click();
  await page.locator('#btn-create-embark').click();
  await pastTheOpening(page);
  // Captured on the window, so a click counts whatever the button's own listener does to the
  // page. The count is by name, not element: a pick replaces the button it was made on.
  await page.evaluate(() => {
    const clicks: string[] = (window.__buttonClicks = []);
    let after = 'no key';
    for (const type of ['keydown', 'keyup']) window.addEventListener(type, () => (after = type), true);
    window.addEventListener(
      'click',
      (e) => {
        const target = e.target as Element;
        // Export save clicks a download link of its own: no file is wanted here.
        if (target.closest('a[download]')) e.preventDefault();
        const button = target.closest('button');
        if (!button) return;
        const data = button.getAttributeNames().find((name) => name.startsWith('data-')) ?? 'class';
        const name = button.id || `${data}=${button.getAttribute(data)}`;
        clicks.push(`${name} after ${after}`);
      },
      true
    );
  });
}

/** Tabs to a button of the open dialog, as a player without a mouse does. */
async function tabTo(page: Page, selector: string): Promise<void> {
  const focused = () => page.evaluate((sel) => Boolean(document.activeElement?.matches(sel)), selector);
  for (let i = 0; i < 40 && !(await focused()); i++) await page.keyboard.press('Tab');
  expect(await focused(), `Tab reaches ${selector}`).toBe(true);
}

/** Presses and releases the key, and returns the button clicks it caused, the browser's own included. */
async function press(page: Page, { key, downs }: Press): Promise<string[]> {
  await page.evaluate(() => {
    window.__buttonClicks!.length = 0;
  });
  for (let i = 0; i < downs; i++) await page.keyboard.down(key);
  await page.keyboard.up(key);
  // Two frames on, a click the browser made on the release has been delivered.
  return page.evaluate(async () => {
    for (let i = 0; i < 2; i++) await new Promise((done) => requestAnimationFrame(done));
    return [...window.__buttonClicks!];
  });
}

const stackIds = (page: Page) => page.evaluate(() => window.__cotwInputHandler!.modalStack.getStackIds());
const focusedId = (page: Page) => page.evaluate(() => document.activeElement?.id);
const turn = (page: Page) => page.evaluate(() => window.__cotwEngine!.turnCount);

/** Opens the pause menu from the keyboard with focus on the HUD's Menu button, which gets focus back. */
async function openPause(page: Page): Promise<void> {
  await page.locator('#btn-save-title').focus();
  await page.keyboard.press('Escape');
  await expect(page.locator('#save-quit-modal')).toBeVisible();
}

// The checks are soft, so one run says which keys fail, in which dialogs.
test('a press that closes the dialog clicks its button once, and not the HUD button focus goes back to', async ({ page }) => {
  await embarkAndCountClicks(page);
  for (const how of PRESSES) {
    await openPause(page);
    await tabTo(page, '#btn-savequit-resume');
    const before = await turn(page);

    expect.soft(await press(page, how), how.name).toEqual(['btn-savequit-resume after keydown']);
    // A second click, on the Menu button under the returned focus, would open the menu again.
    expect.soft(await stackIds(page), `${how.name}: the menu stays closed`).toEqual([]);
    expect.soft(await focusedId(page), `${how.name}: focus is back on the HUD`).toBe('btn-save-title');
    expect.soft(await turn(page), `${how.name}: no turn passes`).toBe(before);

    if ((await stackIds(page)).length > 0) await page.keyboard.press('Escape');
    await expect(page.locator('#save-quit-modal')).toBeHidden();
  }
});

test('a press that leaves the dialog as it was clicks its button once', async ({ page }) => {
  await embarkAndCountClicks(page);
  await openPause(page);
  await tabTo(page, '#btn-savequit-export-cotw');
  for (const how of PRESSES) {
    expect.soft(await press(page, how), how.name).toEqual(['btn-savequit-export-cotw after keydown']);
    expect.soft(await focusedId(page), `${how.name}: focus stays`).toBe('btn-savequit-export-cotw');
  }
  await expect(page.locator('#savequit-status')).toContainText('Saved ');
  expect(await stackIds(page)).toEqual(['save-quit']);
});

test('a press that redraws the dialog clicks its button once and keeps focus on it', async ({ page }) => {
  await embarkAndCountClicks(page);
  const elements = ['fire', 'cold', 'lightning', 'healing'];
  for (const [i, how] of PRESSES.entries()) {
    // A free forge is offered when the turn it was given on ends. Focus waits on the Menu button.
    await page.evaluate(() => window.__cotwEngine!.player.offerForge({ source: 'A test forge' }));
    await page.locator('#btn-save-title').focus();
    await page.keyboard.press('Period');
    await expect(page.locator('#forge-offer-card')).toBeVisible();

    for (const pick of ['data-forge-spell=magic_arrow', `data-forge-element=${elements[i]}`]) {
      const selector = `[${pick.replace('=', '="')}"]`;
      await tabTo(page, selector);
      expect.soft(await press(page, how), `${how.name} on ${pick}`).toEqual([`${pick} after keydown`]);
      expect
        .soft(await page.evaluate((sel) => Boolean(document.activeElement?.matches(`${sel}.ui-btn--primary`)), selector), `${how.name} on ${pick}: picked, with focus`)
        .toBe(true);
    }

    await tabTo(page, '#forge-offer-forge');
    expect.soft(await press(page, how), `${how.name} on Forge it`).toEqual(['forge-offer-forge after keydown']);
    await expect(page.locator('#forge-offer-card')).toBeHidden();
    expect.soft(await stackIds(page), `${how.name}: nothing opened on the release`).toEqual([]);
    expect(await page.evaluate(() => window.__cotwEngine!.player.pendingForgeOffers.length)).toBe(0);
    if ((await stackIds(page)).length > 0) await page.keyboard.press('Escape');
  }
});

test('Enter on the mastery card\'s Decide later chooses no perk, and the offer stays owed', async ({ page }) => {
  await embarkAndCountClicks(page);
  // The kill that completes a family's mastery emits this; the card opens once nothing is above it.
  await page.evaluate(() =>
    window.__cotwEngine!.emitGameEvent({ type: 'mastery_unlocked', turn: 0, scope: 'category', masteryId: 'cotw_undead', name: 'The Restless Dead', kills: 75 })
  );
  await expect(page.locator('#mastery-choice-modal')).toBeVisible();
  // Keys in the card's first 200 ms are swallowed: press ArrowDown until a perk is highlighted.
  await expect
    .poll(async () => {
      await page.keyboard.press('ArrowDown');
      return page.locator('.mastery-perk-row.is-focused').count();
    })
    .toBe(1);
  await tabTo(page, '#btn-mastery-later');

  await page.keyboard.press('Enter');
  await expect(page.locator('#mastery-choice-modal')).toBeHidden();
  expect(await page.evaluate(() => window.__cotwEngine!.compendium.getCategoryPerk('cotw_undead'))).toBeUndefined();
  expect(await stackIds(page)).toEqual([]);
});
