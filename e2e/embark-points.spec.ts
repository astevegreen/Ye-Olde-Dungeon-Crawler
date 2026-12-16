import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { pastTheOpening } from './newHero';

const BUNDLE = resolve(process.cwd(), 'dist', 'index.html');

/**
 * D1-11: a fresh roll has points to place, and embarking with them asks first. This spec clicks
 * the raw button, never `createAndEmbark` (which answers the question for the other specs), and
 * presses real keys: the browser's own click on a press is what a unit test cannot see.
 */
async function openCreation(page: Page): Promise<void> {
  expect(existsSync(BUNDLE), `${BUNDLE} is missing; run \`npm run build\` first`).toBe(true);
  await page.goto(pathToFileURL(BUNDLE).href);
  await page.locator('#btn-menu-new-game').click();
  await expect(page.locator('#roller-pool-points')).not.toHaveText('0');
}

const runStarted = (page: Page) => page.evaluate(() => Boolean(window.__cotwEngine?.player));

test('points still to place: asked first, Enter held does not answer, Escape goes back, embarking without them starts the run', async ({ page }) => {
  await openCreation(page);
  const pool = await page.locator('#roller-pool-points').textContent();
  const question = page.locator('#confirm-dialog');

  // (a) Enter in the name box opens the question and does not answer it with the same press.
  await page.locator('#new-hero-name').focus();
  await page.keyboard.press('Enter');
  await expect(question).toBeVisible();
  await expect(question).toContainText('still to place');
  await expect(page.locator('#btn-confirm-cancel')).toBeFocused();
  expect(await runStarted(page)).toBe(false);
  await expect(page.locator('#roller-pool-points')).toHaveText(pool ?? '');

  // (b) Escape goes back with the pool as it was.
  await page.keyboard.press('Escape');
  await expect(question).toBeHidden();
  await expect(page.locator('#roller-pool-points')).toHaveText(pool ?? '');

  // (c) Create & Embark with Enter held: the question stays open and no point is spent.
  await page.locator('#btn-create-embark').focus();
  for (let i = 0; i < 6; i++) await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(question).toBeVisible();
  await expect(page.locator('#roller-pool-points')).toHaveText(pool ?? '');
  expect(await runStarted(page)).toBe(false);

  // (d) "Embark without them" starts the run.
  await page.locator('#btn-confirm-ok').click();
  await pastTheOpening(page);
  expect(await runStarted(page)).toBe(true);
});

test('Place them returns to the creation screen with focus on a Raise button, and a held Enter spends nothing', async ({ page }) => {
  await openCreation(page);
  const pool = await page.locator('#roller-pool-points').textContent();
  await page.locator('#btn-create-embark').click();
  await page.locator('#btn-confirm-cancel').focus();
  for (let i = 0; i < 6; i++) await page.keyboard.down('Enter');
  await page.keyboard.up('Enter');
  await expect(page.locator('#confirm-dialog')).toBeHidden();
  await expect(page.locator('#roller-pool-points')).toHaveText(pool ?? '');
  await expect(page.locator('#title-screen')).toBeVisible();
  await expect(page.locator('#btn-inc-str, #btn-inc-int, #btn-inc-con, #btn-inc-dex').and(page.locator(':focus'))).toHaveCount(1);
});

test('Space answers "Place them" too: the dialog closes and the pool is unchanged', async ({ page }) => {
  await openCreation(page);
  const pool = await page.locator('#roller-pool-points').textContent();
  await page.locator('#btn-create-embark').click();
  await expect(page.locator('#btn-confirm-cancel')).toBeFocused();
  await page.keyboard.press('Space');
  await expect(page.locator('#confirm-dialog')).toBeHidden();
  await expect(page.locator('#roller-pool-points')).toHaveText(pool ?? '');
  expect(await page.evaluate(() => Boolean(window.__cotwEngine?.player))).toBe(false);
});
