import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createAndEmbark, pastTheOpening } from './newHero';

/**
 * W13: the command palette (Ctrl+K) over the open map viewer. The palette is drawn above it
 * and takes the keys; Inspect Surroundings closes the map and opens Look; Save and Return to
 * Title leaves no viewer over the title. These states exist only in a browser, where the
 * scrims stack by z-index.
 */
const BUNDLE = resolve(process.cwd(), 'dist', 'index.html');

async function embark(page: Page): Promise<void> {
  expect(existsSync(BUNDLE), `${BUNDLE} is missing; run \`npm run build\` first`).toBe(true);
  await page.goto(pathToFileURL(BUNDLE).href);
  await page.locator('#btn-menu-new-game').click();
  await createAndEmbark(page);
  await pastTheOpening(page);
}

const mapOpen = (page: Page) => page.evaluate(() => window.__cotwRenderer!.mapOverlay.isOpen);

/** Opens the map from the keyboard, then the palette over it, and filters it to `query`. */
async function paletteOverMap(page: Page, query: string): Promise<void> {
  await page.locator('#btn-save-title').focus();
  await page.keyboard.press('m');
  await expect(page.locator('#map-viewer')).toBeVisible();
  await page.keyboard.press('Control+k');
  await expect(page.locator('#cmd-palette-input')).toBeFocused();
  await page.keyboard.type(query);
}

test('the palette opened over the map is on top, and Inspect Surroundings swaps the map for Look', async ({ page }) => {
  await embark(page);
  await paletteOverMap(page, 'Inspect Surroundings');

  const palette = await page.evaluate(() => {
    const box = document.querySelector('#command-palette-modal .ui-dialog')!.getBoundingClientRect();
    const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return Boolean(top?.closest('#command-palette-modal'));
  });
  expect.soft(palette, 'the palette is the topmost element at its own centre').toBe(true);

  await page.keyboard.press('Enter');
  await expect(page.locator('#command-palette-modal')).toBeHidden();
  expect(await mapOpen(page), 'the map is closed').toBe(false);
  await expect(page.locator('#map-viewer')).toBeHidden();
  expect(await page.evaluate(() => window.__cotwRenderer!.inspectOverlay.isOpen), 'Look is open').toBe(true);
});

test('Save and Return to Title from the palette over the map leaves no viewer over the title', async ({ page }) => {
  await embark(page);
  await paletteOverMap(page, 'Save and Return');
  await page.keyboard.press('Enter');
  await page.locator('#btn-savequit-save-exit').click();

  await expect(page.locator('#btn-menu-new-game')).toBeVisible();
  await expect(page.locator('#map-viewer')).toBeHidden();
  expect(await mapOpen(page), 'the map is closed').toBe(false);
});

test('F2 and F3 pressed over the palette open their dialogs above it', async ({ page }) => {
  await embark(page);
  await paletteOverMap(page, '');
  // Off the text box, so the keys are the game's, as when focus has gone to the page.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

  for (const [key, dialog] of [['F2', '#diagnostic-modal'], ['F3', '#feedback-modal']] as const) {
    await page.keyboard.press(key);
    await expect(page.locator(dialog)).toBeVisible();
    const onTop = await page.evaluate((sel) => {
      const box = document.querySelector(`${sel} .ui-dialog`)!.getBoundingClientRect();
      return Boolean(document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)?.closest(sel));
    }, dialog);
    expect.soft(onTop, `${key}: ${dialog} is the topmost element at its own centre`).toBe(true);
    await page.keyboard.press('Escape');
    await expect(page.locator(dialog)).toBeHidden();
  }
});

for (const [command, id] of [['Open Inventory', 'character-menu'], ['Message Log History', 'message-log']] as const) {
  test(`${command} chosen from the palette over the map replaces the viewer`, async ({ page }) => {
    await embark(page);
    await paletteOverMap(page, command);
    await page.keyboard.press('Enter');
    expect(await mapOpen(page), 'the map is closed').toBe(false);
    await expect(page.locator('#map-viewer')).toBeHidden();
    expect(await page.evaluate(() => window.__cotwInputHandler!.modalStack.getStackIds())).toContain(id);
  });
}
