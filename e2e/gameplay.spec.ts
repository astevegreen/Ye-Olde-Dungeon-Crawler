import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createAndEmbark, pastTheOpening } from './newHero';

// Plays the shipped bundle, not the source: minification and bundling have broken
// behavior that every unit test passed (class names hooks match on, input routing).
const BUNDLE = resolve(process.cwd(), 'dist', 'index.html');

const state = (page: Page) =>
  page.evaluate(() => {
    const e = window.__cotwEngine!;
    return { turn: e.turnCount, x: e.player.x, y: e.player.y, lastAction: e.lastActionName };
  });

const stackIds = (page: Page) => page.evaluate(() => window.__cotwInputHandler!.modalStack.getStackIds());

/** Names of the CSS animations running on `selector` or inside it. */
const runningAnimations = (page: Page, selector: string) =>
  page.evaluate((sel) => {
    const root = document.querySelector(sel);
    return document
      .getAnimations()
      .filter((a) => a.playState === 'running')
      .filter((a) => {
        const target = (a.effect as KeyframeEffect | null)?.target;
        return !!root && !!target && root.contains(target);
      })
      .map((a) => (a as CSSAnimation).animationName ?? 'animation');
  }, selector);

async function embarkNewHero(page: Page): Promise<void> {
  expect(existsSync(BUNDLE), `${BUNDLE} is missing; run \`npm run build\` first`).toBe(true);
  await page.goto(pathToFileURL(BUNDLE).href);
  await page.locator('#btn-menu-new-game').click();
  // No roll reaches an attribute milestone (the cap is 16, the first tier 20), so the
  // first step never opens a choice modal over the keyboard.
  await createAndEmbark(page);
  await pastTheOpening(page);
}

test('a new hero moves, the map owns the keyboard, and save & continue restores the run', async ({ page }) => {
  await embarkNewHero(page);

  // Moving spends a turn, and the pipeline sees the real class name (build keepNames, vite.config.ts).
  const start = await state(page);
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await state(page)).turn).toBeGreaterThan(start.turn);
  const moved = await state(page);
  expect(moved.x).toBe(start.x + 1);
  expect(moved.lastAction).toBe('MovementAction');

  // With the map open, movement keys don't reach the simulation, and Escape closes the map.
  await page.keyboard.press('KeyM');
  await expect.poll(() => page.evaluate(() => window.__cotwRenderer?.mapOverlay.isOpen)).toBe(true);
  await page.keyboard.press('ArrowRight');
  expect(await state(page)).toMatchObject({ turn: moved.turn, x: moved.x });
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => window.__cotwRenderer?.mapOverlay.isOpen)).toBe(false);
  await expect(page.locator('#save-quit-modal')).toBeHidden();

  // Save & exit, then Continue resumes exactly where the hero stood.
  await page.keyboard.press('Escape');
  await page.locator('#btn-savequit-save-exit').click();
  await expect(page.locator('#btn-menu-continue')).toBeEnabled();
  await page.locator('#btn-menu-continue').click();
  await expect.poll(async () => (await state(page)).turn).toBe(moved.turn);
  expect(await state(page)).toMatchObject({ x: moved.x, y: moved.y });
});

// A full spell belt stays inside its column: at 1366x768 seven spells ran over the
// context button and the pact chip (tracker 0.18). Playwright's 1280x720 is narrower.
test('a full spell belt keeps clear of the context button and the tray', async ({ page }) => {
  await embarkNewHero(page);
  await page.evaluate(() => {
    const e = window.__cotwEngine!;
    for (const id of ['firebolt', 'cold_ray', 'lightning_bolt', 'fireball', 'slow', 'phase_door', 'hlidskjalf', 'light']) {
      e.player.learnSpell(id);
    }
  });
  await page.keyboard.press('Space'); // a turn, so the HUD redraws
  await expect.poll(() => page.locator('#quick-spells-bar .quick-spell-slot:not([hidden])').count()).toBe(10);
  const clashes = await page.evaluate(() => {
    const box = (el: Element) => el.getBoundingClientRect();
    const meets = (a: DOMRect, b: DOMRect) => a.right > b.left && a.left < b.right && a.bottom > b.top && a.top < b.bottom;
    const slots = [...document.querySelectorAll('#quick-spells-bar .quick-spell-slot')].filter((s) => !(s as HTMLElement).hidden);
    const cluster = box(document.querySelector('.console-center-cluster')!);
    const neighbours = ['#context-action', '#console-tray', '#hud-health-orb', '#hud-mana-orb']
      .map((sel) => document.querySelector<HTMLElement>(sel))
      .filter((el): el is HTMLElement => !!el && el.offsetParent !== null);
    return slots.flatMap((s, i) => {
      const b = box(s);
      const out = b.left < cluster.left - 0.5 || b.right > cluster.right + 0.5 ? [`slot ${i} outside the centre column`] : [];
      return [...out, ...neighbours.filter((n) => meets(b, box(n))).map((n) => `slot ${i} over #${n.id}`)];
    });
  });
  expect(clashes).toEqual([]);
});

// The bearing ends the objective line, so a line too long for its clamp cuts the bearing first.
test('every objective shows its bearing whole, at 1280, 1366 and 1920 wide', async ({ page }) => {
  await embarkNewHero(page);
  for (const [width, height] of [[1280, 720], [1366, 768], [1920, 1080]]) {
    await page.setViewportSize({ width, height });
    await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
    const cut = await page.evaluate(() => {
      const line = document.querySelector<HTMLElement>('#console-objective')!;
      const text = document.createElement('span');
      const bearing = document.createElement('span');
      bearing.className = 'objective-bearing';
      line.hidden = false;
      line.replaceChildren(text, bearing);
      const console_ = line.closest('.console-center-cluster')!.parentElement!;
      return (window.__cotwEngine!.manifest.objectives ?? []).flatMap((o) => {
        text.textContent = o.text;
        const labels = [o.pointTo?.label ?? 'stairs down', ...Object.values(o.pointToLearningStone ?? {})];
        return labels.flatMap((label) => {
          bearing.textContent = ` · ${label} 28 steps NW`;
          const box = line.getBoundingClientRect();
          const whole = bearing.getBoundingClientRect().bottom <= box.bottom + 1 && box.bottom <= console_.getBoundingClientRect().bottom;
          return whole ? [] : [`${o.id}: ${label}`];
        });
      });
    });
    expect(cut, `cut off at ${width} wide`).toEqual([]);
  }
});

// Each belt slot holds its key, rune, cost and name (tracker 4.6): with short names in one
// row a slot stayed at its minimum while "1 5 Seiðr" above the name needed more, and ran
// into the next slot (the crowding 0.18 left).
test('every belt slot holds what it shows, at 1366 and 1920 wide', async ({ page }) => {
  await embarkNewHero(page);
  await page.evaluate(() => {
    const e = window.__cotwEngine!;
    for (const id of ['firebolt', 'cold_ray', 'lightning_bolt']) e.player.learnSpell(id);
  });
  for (const [width, height] of [[1366, 768], [1920, 1080]]) {
    await page.setViewportSize({ width, height });
    await page.keyboard.press('Space');
    const spill = await page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>('#quick-spells-bar .quick-spell-slot')]
        .filter((s) => !s.hidden)
        .map((s) => s.scrollWidth - s.clientWidth)
    );
    expect(spill.length, `slots at ${width}`).toBeGreaterThan(3);
    expect(Math.max(...spill), `overflow at ${width}`).toBeLessThanOrEqual(1);
    const runes = await page.locator('#quick-spells-bar .spell-rune').evaluateAll((els) => els.filter((el) => getComputedStyle(el).display !== 'none').length);
    expect(runes, 'a rune on every spell').toBe(spill.length - 1);
  }
});

// The F1 card over the Spellbook covered the right end of its recent-messages strip at
// 1366x768 (X7, #88). It fits above the strip whole. With no menu open the card runs full
// height (the owner, #88: "Loosen it with no menu"), so the tall exploration card shows every key.
test('the F1 card ends above the recent messages at 1366x768, and shows every key with no menu open', async ({ page }) => {
  const fit = () =>
    page.evaluate(() => {
      const card = document.querySelector<HTMLElement>('#context-help-overlay .ui-dialog')!;
      const body = card.querySelector<HTMLElement>('.ui-dialog-body')!;
      const keys = card.querySelector<HTMLElement>('.fh-keys')!;
      const tip = [...card.querySelectorAll<HTMLElement>('.ui-fact')].pop()!.getBoundingClientRect();
      const box = card.getBoundingClientRect();
      const strip = document.querySelector('.cm-recent .recent-messages')?.getBoundingClientRect();
      return {
        width: Math.round(box.width),
        bottom: box.bottom,
        stripTop: strip?.top ?? null,
        logTop: document.getElementById('game-full-width-log')!.getBoundingClientRect().top,
        bodyScrolls: body.scrollHeight > body.clientHeight + 1,
        keysScroll: keys.scrollHeight > keys.clientHeight + 1,
        tipInView: tip.top >= box.top && tip.bottom <= body.getBoundingClientRect().bottom + 1,
      };
    });
  const help = page.locator('#context-help-overlay');

  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(pathToFileURL(BUNDLE).href);
  await page.locator('#btn-menu-help').click();
  await expect(help).toBeVisible();
  const guide = await fit();
  expect(guide, 'the exploration guide fits whole').toMatchObject({ keysScroll: false, bodyScrolls: false, tipInView: true });
  await page.keyboard.press('Escape');
  await expect(help).toBeHidden();

  await page.locator('#btn-menu-new-game').click();
  await createAndEmbark(page);
  await pastTheOpening(page);
  // The town card lists every townsperson with a service: it may scroll its keys, never its tip.
  await page.keyboard.press('F1');
  await expect(help).toContainText('Banker');
  const townCard = await fit();
  expect(townCard.bottom, 'the town card stays inside the window').toBeLessThanOrEqual(768);
  expect(townCard, 'the town card shows its tip').toMatchObject({ bodyScrolls: false, tipInView: true });
  await page.keyboard.press('F1');
  await expect(help).toBeHidden();
  await page.keyboard.press('KeyZ');
  await expect(page.locator('.cm-recent .recent-messages')).toBeVisible();
  await page.keyboard.press('F1');
  await expect(help).toContainText('Spellbook');
  const small = await fit();
  expect(small.stripTop).not.toBeNull();
  expect(small.bottom, 'the card ends above the recent messages').toBeLessThanOrEqual(small.stripTop!);
  expect(small, 'the Spellbook card fits whole').toMatchObject({ bodyScrolls: false, keysScroll: false });
  await page.keyboard.press('F1');
  await expect(help).toBeHidden();

  // In play no strip shows: the targeting card ends above the HUD log, and the tall
  // exploration card on a dungeon floor runs over the log's end with every key in view.
  const inPlay = async (title: string) => {
    await page.keyboard.press('F1');
    await expect(help).toContainText(title);
    const card = await fit();
    await page.keyboard.press('F1');
    await expect(help).toBeHidden();
    return card;
  };
  await page.keyboard.press('Enter');
  await expect.poll(() => page.evaluate(() => window.__cotwRenderer!.targetingOverlay.isOpen)).toBe(true);
  const targeting = await inPlay('Spell Casting');
  expect(targeting.bottom, 'the targeting card ends above the HUD log').toBeLessThanOrEqual(targeting.logTop);
  expect(targeting, 'the targeting card fits whole').toMatchObject({ bodyScrolls: false, keysScroll: false });
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => window.__cotwRenderer!.targetingOverlay.isOpen)).toBe(false);
  await page.evaluate(() => window.__cotwEngine!.diagnostics.jumpToFloor(2));
  await page.keyboard.press('Space');
  const exploring = await inPlay('Dungeon Exploration');
  expect(exploring.bottom, 'the exploration card stays inside the window').toBeLessThanOrEqual(768);
  expect(exploring, 'the exploration card fits whole').toMatchObject({ keysScroll: false, bodyScrolls: false, tipInView: true });

  // 1920x1080 keeps the Spellbook card as it was: 420px wide at the 1.25 scale.
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.keyboard.press('KeyZ');
  await expect(page.locator('.cm-recent .recent-messages')).toBeVisible();
  await page.keyboard.press('F1');
  await expect(help).toContainText('Spellbook');
  await expect.poll(async () => (await fit()).width).toBe(525);
  const large = await fit();
  expect(large.bottom).toBeLessThanOrEqual(large.stripTop!);
});

// On a wide window the console keeps together under the wider map: spread to the column's
// edges, at 2560 its pieces stood 70px apart and the belt floated in 450px of empty bar.
test('the console keeps its pieces together on a wide window', async ({ page }) => {
  await page.setViewportSize({ width: 2560, height: 1271 });
  await embarkNewHero(page);
  await page.keyboard.press('Space');
  const layout = await page.evaluate(() => {
    const bar = document.querySelector('#gothic-action-console')!;
    const pieces = [...bar.children].filter((el) => getComputedStyle(el).display !== 'none').map((el) => el.getBoundingClientRect());
    const edges = bar.getBoundingClientRect();
    return {
      count: pieces.length,
      gaps: pieces.slice(1).map((b, i) => Math.round(b.left - pieces[i].right)),
      insets: [pieces[0].left - edges.left, edges.right - pieces.at(-1)!.right],
    };
  });
  expect(layout.count, 'orbs, potions, context button, belt').toBeGreaterThanOrEqual(5);
  for (const gap of layout.gaps) expect(gap, `gaps ${layout.gaps}`).toBeLessThanOrEqual(40);
  expect(Math.abs(layout.insets[0] - layout.insets[1]), `insets ${layout.insets}`).toBeLessThanOrEqual(2);
});

// On a very wide window the map stays inside its column: a 2400px CSS cap on the column
// fought the width ViewportManager sets, and at 3840x2160 the canvas ran 320px past
// the header and under the sidebar (tracker 0.19).
test('the map stays inside its column on a very wide window', async ({ page }) => {
  await page.setViewportSize({ width: 3840, height: 2160 });
  await embarkNewHero(page);
  await page.keyboard.press('Space');
  const fit = await page.evaluate(() => {
    const box = (sel: string) => document.querySelector(sel)!.getBoundingClientRect();
    const canvas = box('#game-canvas');
    const column = box('#game-container');
    const sidebar = document.querySelector('#combat-sidebar');
    const side = sidebar ? sidebar.getBoundingClientRect() : null;
    return {
      inColumn: canvas.left >= column.left - 0.5 && canvas.right <= column.right + 0.5,
      clearOfSidebar: !side || side.width === 0 || canvas.right <= side.left + 0.5,
    };
  });
  expect(fit).toEqual({ inColumn: true, clearOfSidebar: true });
});

// Planning a point redraws the Character tab; its scrolled columns stay where they were
// (each + jumped them back to the top, tracker 0.21).
test('planning a point keeps the Character tab where it was scrolled', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 600 });
  await embarkNewHero(page);
  await page.evaluate(() => {
    const e = window.__cotwEngine!;
    e.diagnostics.grantLevel();
    e.diagnostics.grantLevel();
  });
  await page.keyboard.press('e');
  const add = page.locator('#character-menu-tab-content .ch-pm.is-add[data-plan="dexterity"]');
  await expect(add).toBeVisible();
  const cols = '#character-menu-tab-content .ch-grid > .ui-col';
  const before = await page.evaluate((sel) => {
    const all = [...document.querySelectorAll<HTMLElement>(sel)];
    all.forEach((c) => (c.scrollTop = 60));
    return all.map((c) => c.scrollTop);
  }, cols);
  expect(before.some((t) => t > 0), 'a column must scroll at this height').toBe(true);
  await add.evaluate((b: HTMLElement) => b.click());
  const after = await page.evaluate((sel) => [...document.querySelectorAll<HTMLElement>(sel)].map((c) => c.scrollTop), cols);
  expect(after).toEqual(before);
});

// On a narrow window the character menu's side columns took their full width first and
// crushed the middle ones: Backpack and Ground 19px with their text overlapping, the
// Character tab's point rows 15px, the Spellbook's middle 0px (playtest, 18 Oct). They keep
// a usable width, and the menu scrolls sideways to reach them.
test('the character menu keeps every column usable on a narrow window', async ({ page }) => {
  await page.setViewportSize({ width: 760, height: 900 });
  await embarkNewHero(page);
  const columns = (grid: string) =>
    page.evaluate((sel) => {
      const el = document.querySelector(`#character-menu-tab-content ${sel}`)!;
      return getComputedStyle(el).gridTemplateColumns.split(' ').map((w) => Math.round(parseFloat(w)));
    }, grid);
  await page.keyboard.press('i');
  await expect(page.locator('#character-menu-tab-content .inv-grid')).toBeVisible();
  for (const w of await columns('.inv-grid')) expect(w, 'an inventory column').toBeGreaterThanOrEqual(150);
  await page.keyboard.press('Escape');
  await page.keyboard.press('e');
  await expect(page.locator('#character-menu-tab-content .ch-grid')).toBeVisible();
  for (const w of await columns('.ch-grid')) expect(w, 'a character column').toBeGreaterThanOrEqual(200);
});

// The open map (M) redraws when the window changes size: its backing store was set once
// per floor shown, so the floor stayed squashed until reopened (tracker 0.22).
test('the open map redraws to fit when the window is resized', async ({ page }) => {
  await embarkNewHero(page);
  await page.keyboard.press('KeyM');
  const canvas = page.locator('#map-viewer-canvas');
  await expect(canvas).toBeVisible();
  const fit = () =>
    canvas.evaluate((c: HTMLCanvasElement) => {
      const dpr = window.devicePixelRatio || 1;
      return { backing: [c.width, c.height], css: [Math.floor(c.clientWidth * dpr), Math.floor(c.clientHeight * dpr)] };
    });
  await page.setViewportSize({ width: 1280, height: 560 });
  await expect.poll(async () => {
    const f = await fit();
    return f.backing.join('x') === f.css.join('x');
  }).toBe(true);
});

// The map (M) fills most of the window: it was a 760 px dialog with a 420 px canvas, 10 px a
// tile on every screen from 1920 up (N4, tracker 4.3).
test('the map fills most of the window, and its tiles grow with it', async ({ page }) => {
  await embarkNewHero(page);
  await page.keyboard.press('KeyM');
  const canvas = page.locator('#map-viewer-canvas');
  await expect(canvas).toBeVisible();
  for (const [width, height] of [[1366, 768], [1920, 1080]]) {
    await page.setViewportSize({ width, height });
    await expect.poll(async () => (await canvas.boundingBox())?.width ?? 0, `canvas width at ${width}x${height}`).toBeGreaterThan(width * 0.85);
    const b = (await canvas.boundingBox())!;
    expect(b.height, `canvas height at ${width}x${height}`).toBeGreaterThan(height * 0.55);
  }
});

// Aiming follows the mouse and a click fires (N23, tracker 4.4); with the setting off the
// mouse leaves the reticle alone, as before.
test('while aiming, the reticle follows the mouse and a click fires the spell', async ({ page }) => {
  await embarkNewHero(page);
  const setup = await page.evaluate(async () => {
    const e = window.__cotwEngine!;
    const d = e.diagnostics;
    d.toggleGodMode();
    d.jumpToFloor(2);
    await new Promise((r) => setTimeout(r, 300));
    e.updateFov();
    d.killVisibleMonsters();
    const p = e.player;
    for (const [dx, dy] of [[3, 0], [-3, 0], [0, 3], [0, -3], [2, 2], [-2, 2], [2, -2], [-2, -2], [2, 0], [0, 2], [-2, 0], [0, -2]]) {
      const x = p.x + dx;
      const y = p.y + dy;
      if (e.map.isPassable(x, y) && !e.map.getEntityAt(x, y) && e.fov.isVisible(x, y)) {
        const m = d.spawnMonster('kobold', { position: { x, y }, aiState: 'hunting' });
        if (m) {
          e.updateFov();
          window.__cotwRenderer!.render();
          return { hero: [p.x, p.y], monster: [x, y] };
        }
      }
    }
    return null;
  });
  expect(setup, 'a kobold in sight').not.toBeNull();
  const tileCenter = (x: number, y: number) =>
    page.evaluate(({ x, y }) => {
      const r = window.__cotwRenderer as any;
      const s = r.camera.worldToScreen(x, y, r.cellSize, r.offsetX, r.offsetY);
      return r.viewport.virtualToClient(s.x + r.cellSize / 2, s.y + r.cellSize / 2) as { x: number; y: number };
    }, { x, y });
  const aim = () =>
    page.evaluate(() => {
      const t = window.__cotwRenderer!.targetingOverlay;
      const e = window.__cotwEngine!;
      return { open: t.isOpen, reticle: [t.reticleX, t.reticleY], turn: e.turnCount, stack: window.__cotwInputHandler!.modalStack.getStackIds() };
    });

  // Keyboard-first players can turn it off: the mouse then moves nothing.
  await page.evaluate(() => (window.__cotwRenderer as any).mouseAimEnabled = false);
  await page.keyboard.press('Digit1');
  await expect.poll(async () => (await aim()).open).toBe(true);
  const start = (await aim()).reticle;
  const [hx, hy] = setup!.hero;
  const beside = await tileCenter(hx, hy + 1);
  await page.mouse.move(beside.x, beside.y);
  expect((await aim()).reticle).toEqual(start);
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await aim()).open).toBe(false);

  await page.evaluate(() => (window.__cotwRenderer as any).mouseAimEnabled = true);
  await page.keyboard.press('Digit1');
  await expect.poll(async () => (await aim()).open).toBe(true);
  await page.mouse.move(beside.x, beside.y);
  await expect.poll(async () => (await aim()).reticle).toEqual([hx, hy + 1]);
  const [mx, my] = setup!.monster;
  const onMonster = await tileCenter(mx, my);
  await page.mouse.move(onMonster.x, onMonster.y);
  await expect.poll(async () => (await aim()).reticle).toEqual([mx, my]);
  const turn = (await aim()).turn;
  await page.mouse.click(onMonster.x, onMonster.y);
  await expect.poll(async () => (await aim()).open).toBe(false);
  const after = await aim();
  expect(after.turn).toBeGreaterThan(turn);
  expect(after.stack).not.toContain('targeting');
  // Once its projectile has played, the next key acts again.
  await expect.poll(() => page.evaluate(() => window.__cotwInputHandler!.isInputLocked)).toBe(false);
  const before = await state(page);
  await page.keyboard.press('Space');
  await expect
    .poll(async () => {
      const s = await state(page);
      return s.turn > before.turn ? 'acted' : JSON.stringify({ ...s, stack: await stackIds(page), focus: await page.evaluate(() => document.activeElement?.id) });
    })
    .toBe('acted');
});

// Zapping an aimed wand from the inventory opens the reticle: it fired on the hero's own tile,
// so a Wand of Fireballs exploded on him (engine bug hunt, 18 Oct).
test('zapping a wand from the inventory opens the aim instead of firing at the hero', async ({ page }) => {
  await embarkNewHero(page);
  const wandName = await page.evaluate(() => {
    const e = window.__cotwEngine!;
    const wand = e.merchants.get('merchant-astrid')!.stock.find((i) => i.id === 'astrid-wand-1')!;
    wand.identified = true;
    e.diagnostics.spawnItem(wand);
    return wand.displayName;
  });
  const wand = () =>
    page.evaluate(() => {
      const e = window.__cotwEngine!;
      const w = e.player.inventory.findItemById('astrid-wand-1') as unknown as { charges: number };
      return { charges: w.charges, hp: e.player.hp, turn: e.turnCount, aiming: window.__cotwRenderer!.targetingOverlay.isOpen, stack: window.__cotwInputHandler!.modalStack.getStackIds() };
    });
  const before = await wand();

  await page.keyboard.press('i');
  await page.locator(`#character-menu-tab-content .inv-cell[aria-label="${wandName}"]`).dblclick();
  await expect.poll(async () => (await wand()).aiming).toBe(true);
  const aiming = await wand();
  expect(aiming).toMatchObject({ charges: before.charges, hp: before.hp, turn: before.turn });
  expect(aiming.stack).toEqual(['targeting']);

  await page.keyboard.press('Escape');
  await expect.poll(async () => (await wand()).aiming).toBe(false);
  expect(await wand()).toMatchObject({ charges: before.charges, turn: before.turn });
});

// UI scale (N8, tracker 4.5): Auto grows the bars, sidebar and dialogs with a large window,
// the map still fits beside and between them, and Settings can fix the size.
test('the interface grows with a large window, and Settings can fix its size', async ({ page }) => {
  // How much bigger an element draws than it lays out.
  const zoomOf = (sel: string) =>
    page.locator(sel).first().evaluate((el: HTMLElement) => {
      const root = (el.closest('.ui-dialog') as HTMLElement | null) ?? el;
      return Math.round((root.getBoundingClientRect().width / root.offsetWidth) * 100) / 100;
    });
  await page.setViewportSize({ width: 1920, height: 1080 });
  await embarkNewHero(page);
  expect(await zoomOf('#game-header-bar')).toBe(1.25);
  expect(await zoomOf('#combat-sidebar')).toBe(1.25);
  const fits = await page.evaluate(() =>
    ['game-canvas', 'game-header-bar', 'gothic-action-console', 'game-full-width-log', 'combat-sidebar'].every((id) => {
      const r = document.getElementById(id)!.getBoundingClientRect();
      return r.right <= innerWidth + 1 && r.bottom <= innerHeight + 1;
    })
  );
  expect(fits, 'every bar and the map inside the window').toBe(true);

  await page.setViewportSize({ width: 1280, height: 720 });
  await expect.poll(() => zoomOf('#game-header-bar')).toBe(1);

  // The title screen's Settings: a fixed 150% holds at any window.
  await page.goto(pathToFileURL(BUNDLE).href);
  await page.locator('#btn-menu-settings').click();
  await page.locator('#sel-ui-scale').selectOption('1.5');
  await expect.poll(() => zoomOf('#sel-ui-scale')).toBe(1.5);
  await page.locator('#sel-ui-scale').selectOption('auto');
  await expect.poll(() => zoomOf('#sel-ui-scale')).toBe(1);
});

// The sidebar's "here" line shows all of a long prompt: on the stairs it was cut off at
// "…to a" with no ellipsis (tracker 0.23).
test("the sidebar's ground line shows the whole stairs prompt", async ({ page }) => {
  await embarkNewHero(page);
  await page.evaluate(async () => {
    const e = window.__cotwEngine!;
    e.diagnostics.jumpToFloor(2);
    await new Promise((r) => setTimeout(r, 300));
    e.diagnostics.teleportToStairs('up');
  });
  await page.keyboard.press('Space');
  const here = page.locator('#combat-sidebar .sb-here');
  await expect(here).toContainText('to ascend');
  const fits = await here.evaluate((el) =>
    [el, ...el.querySelectorAll('*')].every((n) => n.scrollWidth <= Math.ceil(n.getBoundingClientRect().width) + 1)
  );
  expect(fits).toBe(true);
});

// Auto-pickup (tracker 2.5): stepping onto a scroll picks it up by default, a potion marked
// junk stays on the ground.
test('stepping onto a scroll picks it up, and junk stays where it lies', async ({ page }) => {
  await embarkNewHero(page);
  const placed = await page.evaluate(() => {
    const e = window.__cotwEngine!;
    const pack = e.player.inventory.primaryPack;
    const scroll = pack.getItems().find((i) => i.constructor.name === 'ScrollItem');
    const potion = pack.getItems().find((i) => i.constructor.name === 'PotionItem');
    if (!scroll || !potion) return null;
    pack.removeItem(scroll.id);
    pack.removeItem(potion.id);
    potion.junk = true;
    e.map.addItemAt(e.player.x + 1, e.player.y, scroll);
    e.map.addItemAt(e.player.x + 1, e.player.y, potion);
    return { scroll: scroll.id, potion: potion.id, x: e.player.x + 1, y: e.player.y };
  });
  expect(placed).not.toBeNull();
  await page.keyboard.press('ArrowRight');
  await expect
    .poll(() => page.evaluate((id) => !!window.__cotwEngine!.player.inventory.findItemById(id), placed!.scroll))
    .toBe(true);
  const ground = await page.evaluate(({ x, y }) => window.__cotwEngine!.map.getItemsAt(x, y).map((i) => i.id), placed!);
  expect(ground).toEqual([placed!.potion]);
});

// Save & quit and choices take keys only through the modal stack, as one entry each: a
// second window listener delivered every key twice, and the choice's stack entry let
// Escape dismiss a choice that cannot be cancelled.
test('save & quit and choices take each key once, through one modal-stack entry', async ({ page }) => {
  await embarkNewHero(page);
  const start = await state(page);

  // Save & quit: gameplay keys are held back, one Escape closes it.
  await page.keyboard.press('Escape');
  await expect(page.locator('#save-quit-modal')).toBeVisible();
  expect(await stackIds(page)).toEqual(['save-quit']);
  await page.keyboard.press('ArrowRight');
  expect(await state(page)).toMatchObject({ turn: start.turn, x: start.x });
  await page.keyboard.press('Escape');
  await expect(page.locator('#save-quit-modal')).toBeHidden();
  expect(await stackIds(page)).toEqual([]);

  // Offer the pack's own choices the way movement does, recording what the modal reports.
  const offer = (choiceId: string) =>
    page.evaluate((id) => {
      const w = window as unknown as { __picked: string[]; __cancelled: number };
      w.__picked = [];
      w.__cancelled = 0;
      const engine = window.__cotwEngine!;
      engine.onChoiceInteract!(
        engine.manifest!.choices![id],
        (optionId) => w.__picked.push(optionId),
        () => (w.__cancelled += 1)
      );
    }, choiceId);
  const outcome = () =>
    page.evaluate(() => {
      const w = window as unknown as { __picked: string[]; __cancelled: number };
      return { picked: w.__picked, cancelled: w.__cancelled };
    });
  const choiceOverlay = page.locator('#choice-modal-overlay');

  // The Oath climax cannot be cancelled: Escape leaves it open. Number keys never pick
  // (number-pad movement must not choose by accident); arrows move the highlight (the first option starts lit), Enter picks once.
  await offer('oath_hearth');
  await expect(choiceOverlay).toBeVisible();
  expect(await stackIds(page)).toEqual(['choice']);
  await page.waitForTimeout(250); // past the modal's open debounce
  await page.keyboard.press('Escape');
  await expect(choiceOverlay).toBeVisible();
  expect(await stackIds(page)).toEqual(['choice']);
  await page.keyboard.press('Digit2');
  await expect(choiceOverlay).toBeVisible();
  expect(await outcome()).toEqual({ picked: [], cancelled: 0 });
  await page.keyboard.press('ArrowDown');
  // A highlight redraws the frame in place: the entrance fade, long finished, doesn't
  // replay (it blanked the window on every highlight, N9).
  expect(await runningAnimations(page, '#choice-modal-overlay')).toEqual([]);
  await page.keyboard.press('Enter');
  await expect(choiceOverlay).toBeHidden();
  expect(await outcome()).toEqual({ picked: ['break'], cancelled: 0 });
  expect(await stackIds(page)).toEqual([]);

  // A cancelable choice: Escape cancels it once, through the pack's onCancel.
  await offer('altar_tyr');
  await expect(choiceOverlay).toBeVisible();
  await page.waitForTimeout(250);
  await page.keyboard.press('Escape');
  await expect(choiceOverlay).toBeHidden();
  expect(await outcome()).toEqual({ picked: [], cancelled: 1 });
  expect(await stackIds(page)).toEqual([]);

  expect(await state(page)).toMatchObject({ turn: start.turn, x: start.x, y: start.y });
});

// The soak's chaos runs found keyboard focus left on a HUD button behind an open dialog, and
// Tab walking out of the dialog onto the HUD (ARCHITECTURE.md §6, the modal stack).
test('an open dialog holds keyboard focus, keeps Tab inside, and gives focus back on close', async ({ page }) => {
  await embarkNewHero(page);

  /** Where focus is: inside `selector`, on body, or the focused element's id or tag. */
  const focus = (selector: string) =>
    page.evaluate((sel) => {
      const active = document.activeElement;
      if (!active || active === document.body) return 'body';
      if (document.querySelector(sel)?.contains(active)) return 'inside';
      return active.id || active.tagName;
    }, selector);
  const tabTen = async (selector: string) => {
    for (let i = 0; i < 10; i++) {
      await page.keyboard.press(i % 3 === 2 ? 'Shift+Tab' : 'Tab');
      expect(await focus(selector), `Tab ${i + 1}`).toBe('inside');
    }
  };

  // The Bestiary button keeps focus after the click that opens the character menu.
  await page.locator('#btn-compendium').click();
  await expect(page.locator('#character-menu-modal')).toBeVisible();
  await expect.poll(() => focus('#character-menu-modal')).toBe('inside');
  await tabTen('#character-menu-modal');
  // Escape backs out of whatever the tabbing selected before it closes the menu.
  for (let i = 0; i < 4 && (await page.locator('#character-menu-modal').isVisible()); i++) await page.keyboard.press('Escape');
  await expect(page.locator('#character-menu-modal')).toBeHidden();
  expect(await stackIds(page)).toEqual([]);
  // Back on the button that opened it, or on the page in WebKit, which doesn't focus a
  // clicked button; never left on the hidden menu.
  expect(['btn-compendium', 'body']).toContain(await focus('#character-menu-modal'));

  // The potion picker opens inside the potion row, beside the slot buttons Tab used to reach.
  await page.locator('.potion-slot').first().click({ button: 'right' });
  await expect(page.locator('.potion-picker')).toBeVisible();
  await expect.poll(() => focus('.potion-picker')).toBe('inside');
  await tabTen('.potion-picker');
  await page.keyboard.press('Escape');
  await expect(page.locator('.potion-picker')).toHaveCount(0);

  // The developer diagnostics: pushed before they draw.
  await page.keyboard.press('F2');
  await expect(page.locator('#diagnostic-modal')).toBeVisible();
  await expect.poll(() => focus('#diagnostic-modal')).toBe('inside');
  await tabTen('#diagnostic-modal');
  await page.keyboard.press('F2');
  await expect(page.locator('#diagnostic-modal')).toBeHidden();

  // A choice the pack offers mid-move.
  await page.evaluate(() => {
    const engine = window.__cotwEngine!;
    engine.onChoiceInteract!(engine.manifest!.choices!['altar_tyr'], () => undefined, () => undefined);
  });
  await expect(page.locator('#choice-modal-overlay')).toBeVisible();
  await expect.poll(() => focus('#choice-modal-overlay')).toBe('inside');
  await tabTen('#choice-modal-overlay');
  await page.waitForTimeout(250); // past the choice's open debounce
  await page.keyboard.press('Escape');
  await expect(page.locator('#choice-modal-overlay')).toBeHidden();

  expect(await stackIds(page)).toEqual([]);
});

// Save & quit's Settings, Help, and Save Code buttons open windows that must each take the
// one modal-stack entry save & quit gives up; with none, the game took their keys.
test('windows opened from save & quit each hold one stack entry and keep keys from the game', async ({ page }) => {
  await embarkNewHero(page);
  const start = await state(page);
  const heldBack = async () => {
    await page.keyboard.press('ArrowRight');
    expect(await state(page)).toMatchObject({ turn: start.turn, x: start.x });
  };

  // Settings, including a rebind to a key InputHandler would otherwise claim (F2 toggles
  // diagnostics), pressed right after the keybind list re-renders.
  const settings = page.locator('#settings-keybind-modal');
  const pause = page.locator('#save-quit-modal');
  await page.keyboard.press('Escape');
  await page.locator('#btn-savequit-settings').click();
  await expect(settings).toBeVisible();
  expect(await stackIds(page)).toEqual(['settings']);
  await heldBack();
  await settings.locator('#settings-keybind-list button').first().click();
  await expect(page.locator('#settings-status')).toContainText('Press a key for');
  // F2 opens Diagnostics before the game reads bindings: Settings refuses it, and it
  // doesn't leak to the game either. Then V, which the game would also claim, binds.
  await page.keyboard.press('F2');
  await expect(page.locator('#settings-status')).toContainText('F2 opens Diagnostics');
  expect(await stackIds(page)).toEqual(['settings']);
  await page.keyboard.press('KeyV');
  await expect(page.locator('#settings-status')).toContainText('Moved V from "Companion Wheel (hold)" to "Move North"');
  expect(await stackIds(page)).toEqual(['settings']);
  await page.keyboard.press('Escape');
  await expect(settings).toBeHidden();
  await expect(pause).toBeVisible();
  expect(await stackIds(page)).toEqual(['save-quit']);

  // Help: the F1 help card, as on every other path to it.
  const helpCard = page.locator('#context-help-overlay');
  await page.locator('#btn-savequit-help').click();
  await expect(helpCard).toBeVisible();
  expect(await stackIds(page)).toEqual(['context_help']);
  await heldBack();
  await page.keyboard.press('Escape');
  await expect(helpCard).toBeHidden();
  await expect(pause).toBeVisible();
  expect(await stackIds(page)).toEqual(['save-quit']);

  // Save code.
  const saveCode = page.locator('#save-code-modal');
  await page.locator('#btn-savequit-copy-code').click();
  await expect(saveCode).toBeVisible();
  expect(await stackIds(page)).toEqual(['save-code']);
  await heldBack();
  await page.keyboard.press('Escape');
  await expect(saveCode).toBeHidden();
  await expect(pause).toBeVisible();
  expect(await stackIds(page)).toEqual(['save-quit']);

  // F1 over the save code: the card's close returns to the save code, not the pause menu; the
  // window's own Close button then brings the pause menu back.
  await page.locator('#btn-savequit-copy-code').click();
  await expect(saveCode).toBeVisible();
  await page.keyboard.press('F1');
  await expect(helpCard).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(helpCard).toBeHidden();
  await expect(pause).toBeHidden();
  expect(await stackIds(page)).toEqual(['save-code']);
  await page.locator('#btn-savecode-close').click();
  await expect(saveCode).toBeHidden();
  await expect(pause).toBeVisible();
  expect(await stackIds(page)).toEqual(['save-quit']);

  // Escape from the pause menu itself still reaches the map.
  await page.keyboard.press('Escape');
  await expect(pause).toBeHidden();
  expect(await stackIds(page)).toEqual([]);

  // Restoring a hero from a save code opened in the pause menu brings no pause menu back.
  await page.keyboard.press('Escape');
  await page.locator('#btn-savequit-copy-code').click();
  await expect(saveCode).toBeVisible();
  const code = await page.locator('#savecode-copy-text').inputValue();
  await page.locator('#tab-savecode-paste').click();
  await page.locator('#savecode-paste-text').fill(code);
  await page.locator('#btn-savecode-restore-action').click();
  await expect(saveCode).toBeHidden();
  await expect(pause).toBeHidden();
  expect(await stackIds(page)).toEqual([]);
});

// Settings opened some other way than the pause menu closes to the map, as before.
test('Settings opened from the command palette closes to the map, not the pause menu', async ({ page }) => {
  await embarkNewHero(page);
  await page.keyboard.press('Control+KeyK');
  await page.locator('#cmd-palette-input').fill('settings');
  await page.keyboard.press('Enter');
  await expect(page.locator('#settings-keybind-modal')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#settings-keybind-modal')).toBeHidden();
  await expect(page.locator('#save-quit-modal')).toBeHidden();
  expect(await stackIds(page)).toEqual([]);
});

// A save from another pack dropped onto the game in play asks first; until it is
// answered, the warning holds the keyboard, so the hero doesn't move behind it.
test('the other-pack save warning holds the keys until answered', async ({ page }) => {
  await embarkNewHero(page);
  const start = await state(page);

  const migrator = readFileSync(resolve(process.cwd(), 'src', 'engine', 'storage', 'migrator.ts'), 'utf8');
  const schemaVersion = Number(/CURRENT_SCHEMA_VERSION = (\d+)/.exec(migrator)![1]);
  const save = JSON.stringify({
    schemaVersion,
    contentManifestId: 'other_pack',
    timestamp: 0,
    data: { profile: { id: 'stranger', name: 'Stranger' }, player: {}, map: {} },
  });
  await page.evaluate((content) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([content], 'stranger.json', { type: 'application/json' }));
    document.getElementById('game-container')!.dispatchEvent(
      new DragEvent('drop', { dataTransfer: transfer, bubbles: true, cancelable: true })
    );
  }, save);

  const warning = page.locator('#manifest-mismatch-modal');
  await expect(warning).toBeVisible();
  expect(await stackIds(page)).toEqual(['manifest-mismatch']);
  await page.keyboard.press('ArrowRight');
  expect(await state(page)).toMatchObject({ turn: start.turn, x: start.x });

  // Escape cancels the import, as the Cancel button does, with no browser alert.
  const alerts: string[] = [];
  page.on('dialog', (d) => {
    alerts.push(d.message());
    void d.dismiss();
  });
  await page.keyboard.press('Escape');
  await expect(warning).toBeHidden();
  expect(await stackIds(page)).toEqual([]);
  await page.keyboard.press('ArrowRight');
  await expect.poll(async () => (await state(page)).x).toBe(start.x + 1);
  expect(alerts).toEqual([]);

  // The same warning from the save-code window joins the stack above it: Escape turns
  // down the import and leaves the save-code window open.
  const saveCode = page.locator('#save-code-modal');
  await page.keyboard.press('Escape');
  await page.locator('#btn-savequit-copy-code').click();
  await expect(saveCode).toBeVisible();
  await page.locator('#tab-savecode-paste').click();
  await page.locator('#savecode-paste-text').fill(Buffer.from(save).toString('base64'));
  await page.locator('#btn-savecode-restore-action').click();
  await expect(warning).toBeVisible();
  expect(await stackIds(page)).toEqual(['save-code', 'manifest-mismatch']);
  await page.keyboard.press('Escape');
  await expect(warning).toBeHidden();
  await expect(saveCode).toBeVisible();
  expect(await stackIds(page)).toEqual(['save-code']);
  await page.keyboard.press('Escape');
  await expect(saveCode).toBeHidden();
  // Closing the window opened from the pause menu brings the pause menu back.
  expect(await stackIds(page)).toEqual(['save-quit']);
  await page.keyboard.press('Escape');
  expect(await stackIds(page)).toEqual([]);
});

// The hero-creation screen is built in index.html under the main menu: until New game opens
// it, none of its controls may take keyboard focus.
test('Tab on the main menu reaches its buttons, not the hidden hero-creation screen', async ({ page }) => {
  expect(existsSync(BUNDLE), `${BUNDLE} is missing; run \`npm run build\` first`).toBe(true);
  await page.goto(pathToFileURL(BUNDLE).href);
  await expect(page.locator('#main-menu-screen')).toBeVisible();

  await expect(page.locator('#title-screen')).toBeHidden();
  await page.keyboard.press('Tab');
  const focusedInMenu = await page.evaluate(
    () => !!document.activeElement && !!document.getElementById('main-menu-screen')?.contains(document.activeElement)
  );
  expect(focusedInMenu).toBe(true);
});

// On the main menu InputHandler is disabled, so settings takes keys only through its own
// focus-holding overlay: rebinding by keyboard and Escape must work with no game running.
test('settings on the main menu rebinds and closes by keyboard', async ({ page }) => {
  expect(existsSync(BUNDLE), `${BUNDLE} is missing; run \`npm run build\` first`).toBe(true);
  await page.goto(pathToFileURL(BUNDLE).href);

  const settings = page.locator('#settings-keybind-modal');
  await page.locator('#btn-menu-settings').click();
  await expect(settings).toBeVisible();
  await settings.locator('#settings-keybind-list button').first().click();
  // G picks up, which the game answers before bindings: Settings refuses it, then takes ;.
  await page.keyboard.press('KeyG');
  await expect(page.locator('#settings-status')).toContainText('G picks up');
  await page.keyboard.press('Semicolon');
  await expect(page.locator('#settings-status')).toContainText('Bound ; to "Move North"');
  await page.keyboard.press('Escape');
  await expect(settings).toBeHidden();
});

// No game runs on the menus, so the hall of fame and the saga exchange take their own
// keys: Escape closes the saga exchange over the hall, then the hall.
test('the hall of fame and the saga exchange close on Escape from the menu', async ({ page }) => {
  expect(existsSync(BUNDLE), `${BUNDLE} is missing; run \`npm run build\` first`).toBe(true);
  await page.goto(pathToFileURL(BUNDLE).href);

  const hall = page.locator('#valhalla-modal');
  const saga = page.locator('#saga-share-modal');
  await page.locator('#btn-menu-valhalla').click();
  await expect(hall).toBeVisible();
  await page.locator('#btn-valhalla-import').click();
  await expect(saga).toBeVisible();

  await page.keyboard.press('Escape');
  await expect(saga).toBeHidden();
  await expect(hall).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(hall).toBeHidden();
});

// Load a saved game opens from the main menu, with InputHandler off: it takes its own keys,
// and deleting a save asks in the dialog frame, never with the browser's confirm().
test('load a saved game closes on Escape, and its delete asks in the dialog frame', async ({ page }) => {
  const alerts: string[] = [];
  page.on('dialog', (d) => {
    alerts.push(d.message());
    void d.dismiss();
  });
  await embarkNewHero(page);
  await page.keyboard.press('Escape');
  await page.locator('#btn-savequit-save-exit').click();

  const slots = page.locator('#save-slot-modal');
  const confirmBox = page.locator('#confirm-dialog');
  await page.locator('#btn-menu-load').click();
  await expect(slots).toBeVisible();
  await expect(slots.locator('.btn-delete-profile')).toHaveCount(1);

  // Escape on the question keeps the save and leaves the list open.
  await slots.locator('.btn-delete-profile').click();
  await expect(confirmBox).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(confirmBox).toBeHidden();
  await expect(slots).toBeVisible();
  await expect(slots.locator('.btn-delete-profile')).toHaveCount(1);

  // Escape closes the list, back to the main menu.
  await page.keyboard.press('Escape');
  await expect(slots).toBeHidden();
  await expect(page.locator('#btn-menu-load')).toBeVisible();

  // Confirming deletes the save, and the list still closes on Escape after its redraw.
  await page.locator('#btn-menu-load').click();
  await slots.locator('.btn-delete-profile').click();
  await confirmBox.locator('#btn-confirm-ok').click();
  await expect(confirmBox).toBeHidden();
  await expect(slots.locator('.btn-delete-profile')).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(slots).toBeHidden();

  expect(alerts).toEqual([]);
});

// The log's history (tracker 1.2, Q31): Shift+M or the strip's label opens every line the
// game holds, reading it takes no turn, and the key or Escape closes it.
test("the log's history opens by key or label and spends no turn", async ({ page }) => {
  await embarkNewHero(page);
  await page.keyboard.press('ArrowRight');
  const before = await state(page);
  // One row per line as every view folds it: a line repeated in a row, or by one action, counted once (×N).
  const held = await page.evaluate(() => window.__cotwLogRuns!().length);
  expect(held).toBeGreaterThan(0);

  await page.keyboard.press('Shift+KeyM');
  await expect(page.locator('#message-log-history')).toBeVisible();
  expect(await stackIds(page)).toEqual(['message-log']);
  await expect(page.locator('#message-log-history .log-line')).toHaveCount(held);
  await page.keyboard.press('Space');
  await page.keyboard.press('ArrowLeft');
  expect(await state(page)).toMatchObject({ turn: before.turn, x: before.x });
  await page.keyboard.press('Shift+KeyM');
  await expect(page.locator('#message-log-history')).toBeHidden();
  expect(await stackIds(page)).toEqual([]);

  await page.locator('#btn-log-history').click();
  await expect(page.locator('#message-log-history')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('#message-log-history')).toBeHidden();
  expect(await stackIds(page)).toEqual([]);
});

// Rest with HP and mana full says so at once, spends no turn, and a second press counts
// up (×2), so the key never looks dead (sprint U6a). The HUD Rest button says it too.
test('resting at full HP and mana says so in the log and spends no turn', async ({ page }) => {
  await embarkNewHero(page);
  await page.evaluate(() => {
    const e = window.__cotwEngine!;
    // The opening floor's countdown (the Coven's rite) refuses any rest first; end it.
    for (const def of e.manifest?.timedEvents ?? []) {
      if (def.resolvedFlag) e.setWorldFlag(def.resolvedFlag, true);
      else e.setWorldFlag(def.startFlag, false);
    }
    const p = e.player;
    p.hp = p.maxHp;
    p.mana = p.maxMana;
  });
  const before = await state(page);
  const newest = page.locator('#log-messages-stream .log-line-newest');

  await page.keyboard.press('KeyR');
  await expect(newest).toContainText('already fully rested');
  await expect(newest).not.toHaveText(/\(×\d+\)$/);
  expect((await state(page)).turn).toBe(before.turn);

  await page.keyboard.press('KeyR');
  await expect(newest).toHaveText(/already fully rested.*\(×2\)$/);
  expect((await state(page)).turn).toBe(before.turn);

  await page.locator('#btn-hud-rest').click();
  await expect(newest).toHaveText(/already fully rested.*\(×3\)$/);
  expect((await state(page)).turn).toBe(before.turn);
});

// Every way into the help card and the diagnostics registers it on the modal stack and
// every way out takes it off (§6): the HUD Help button, F2, the card's X.
test('the HUD Help button, F2 and the help card X keep the modal stack honest', async ({ page }) => {
  await embarkNewHero(page);
  const start = await state(page);
  const helpCard = page.locator('#context-help-overlay');

  // The HUD Help button: on the stack, Escape closes it, no Save & Quit behind.
  await page.locator('#btn-help-card').click();
  await expect(helpCard).toBeVisible();
  expect(await stackIds(page)).toEqual(['context_help']);
  await page.keyboard.press('ArrowRight');
  expect(await state(page)).toMatchObject({ turn: start.turn, x: start.x });
  await page.keyboard.press('Escape');
  await expect(helpCard).toBeHidden();
  expect(await stackIds(page)).toEqual([]);
  await expect(page.locator('#save-quit-modal')).toBeHidden();

  // F1, then the card's own X: the entry goes with it, so the world isn't left paused.
  await page.keyboard.press('F1');
  await expect(helpCard).toBeVisible();
  await page.locator('#btn-context-help-close').click();
  await expect(helpCard).toBeHidden();
  expect(await stackIds(page)).toEqual([]);
  expect(await page.evaluate(() => window.__cotwEngine!.isPaused)).toBe(false);

  // F2 (the Dev button is hidden): on the stack, so a movement key stays in the dialog.
  await page.keyboard.press('F2');
  await expect(page.locator('#diagnostic-modal')).toBeVisible();
  expect(await stackIds(page)).toEqual(['diagnostic-modal']);
  await page.keyboard.press('ArrowRight');
  expect(await state(page)).toMatchObject({ turn: start.turn, x: start.x });
  await page.keyboard.press('Escape');
  await expect(page.locator('#diagnostic-modal')).toBeHidden();
  expect(await stackIds(page)).toEqual([]);
});

// A click-to-travel ends as a key press does: auto-pickup takes the coins at the end of the
// walk without another key (R-main-1). And a HUD action button takes no turn while a dialog
// that leaves the HUD clickable (the F1 card) has paused the world (R-ui-3).
test('a click-to-travel auto-picks up where it ends; HUD actions do nothing under the help card', async ({ page }) => {
  await embarkNewHero(page);

  const target = await page.evaluate(() => {
    const e = window.__cotwEngine!;
    const p = e.player;
    const purse = p.inventory.purse;
    const coins = purse?.getItems()[0];
    if (!purse || !coins) return null;
    for (const [dx, dy] of [[3, 0], [-3, 0], [0, 3], [0, -3]]) {
      const x = p.x + dx, y = p.y + dy;
      const clear = [1, 2, 3].every((k) => {
        const tx = p.x + (dx / 3) * k, ty = p.y + (dy / 3) * k;
        return e.map.isPassable(tx, ty) && !e.map.getEntityAt(tx, ty) && e.map.getItemsAt(tx, ty).length === 0 && e.fov.isVisible(tx, ty);
      });
      if (!clear) continue;
      purse.removeItem(coins.id);
      e.map.addItemAt(x, y, coins);
      window.__cotwRenderer!.render();
      return { x, y, id: coins.id };
    }
    return null;
  });
  expect(target, 'a clear tile three steps away, and coins to put there').not.toBeNull();
  const center = await page.evaluate(({ x, y }) => {
    const r = window.__cotwRenderer as any;
    const s = r.camera.worldToScreen(x, y, r.cellSize, r.offsetX, r.offsetY);
    return r.viewport.virtualToClient(s.x + r.cellSize / 2, s.y + r.cellSize / 2) as { x: number; y: number };
  }, target!);
  await page.mouse.click(center.x, center.y);
  await expect.poll(async () => { const s = await state(page); return [s.x, s.y]; }).toEqual([target!.x, target!.y]);
  await expect
    .poll(() => page.evaluate(({ x, y }) => window.__cotwEngine!.map.getItemsAt(x, y).length, target!))
    .toBe(0);

  // A foe beside the hero for the console's context button, a self spell in a quick slot.
  const quickSlot = await page.evaluate(() => {
    const e = window.__cotwEngine!;
    const p = e.player;
    p.learnSpell('heal_spell');
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = p.x + dx, y = p.y + dy;
      if (e.map.isPassable(x, y) && !e.map.getEntityAt(x, y) && e.diagnostics.spawnMonster('goblin', { position: { x, y }, aiState: 'sleeping' })) break;
    }
    return p.quickSpells.indexOf('heal_spell');
  });
  expect(quickSlot).toBeGreaterThanOrEqual(0);
  await page.locator('#btn-hud-wait').click(); // a turn, so the HUD redraws
  await expect(page.locator('#context-action')).toContainText(/attack/i);

  // HUD Wait, the context button, a potion slot and a quick-spell slot under the F1 card: no turn.
  await page.keyboard.press('F1');
  await expect(page.locator('#context-help-overlay')).toBeVisible();
  const turn = (await state(page)).turn;
  await page.locator('#btn-hud-wait').click();
  await page.locator('#context-action').click();
  await page.locator('.potion-slot:has(.potion-slot-icon)').first().click();
  await page.locator('#quick-spells-bar .quick-spell-slot').nth(quickSlot).click();
  await page.waitForTimeout(150);
  expect((await state(page)).turn).toBe(turn);
  await page.keyboard.press('Escape');
});

// Closing the aim any way but its own keys (here the HUD Look button and the minimap) takes its
// stack entry with it, so the world isn't left paused behind a dead entry (R-rend-7).
test('closing the aim with the HUD Look button or the minimap leaves no targeting entry behind', async ({ page }) => {
  await embarkNewHero(page);
  const aiming = () => page.evaluate(() => window.__cotwRenderer!.targetingOverlay.isOpen);

  for (const button of ['#btn-hud-look', '.sb-minimap']) {
    await page.keyboard.press('Digit1');
    await expect.poll(aiming).toBe(true);
    expect(await stackIds(page)).toContain('targeting');
    await page.locator(button).click();
    await expect.poll(aiming).toBe(false);
    expect(await stackIds(page)).not.toContain('targeting');
    await page.keyboard.press('Escape');
    await page.evaluate(() => {
      window.__cotwRenderer!.inspectOverlay.close();
      window.__cotwRenderer!.mapOverlay.close();
      window.__cotwInputHandler!.modalStack.closeAll();
    });
  }
  expect(await page.evaluate(() => window.__cotwEngine!.isPaused)).toBe(false);
});

// Pointing at a monster shows its card with the default settings (mouse vectoring off):
// the hover alone redraws the map (R-rend-6).
test('hovering a monster with the mouse shows its target card', async ({ page }) => {
  await embarkNewHero(page);
  const at = await page.evaluate(async () => {
    const e = window.__cotwEngine!;
    const d = e.diagnostics;
    d.toggleGodMode();
    d.jumpToFloor(2);
    await new Promise((r) => setTimeout(r, 300));
    e.updateFov();
    d.killVisibleMonsters();
    const p = e.player;
    for (const [dx, dy] of [[3, 0], [-3, 0], [0, 3], [0, -3], [2, 2], [-2, 2], [2, -2], [-2, -2], [2, 0], [0, 2], [-2, 0], [0, -2]]) {
      const x = p.x + dx;
      const y = p.y + dy;
      if (e.map.isPassable(x, y) && !e.map.getEntityAt(x, y) && e.fov.isVisible(x, y)) {
        if (d.spawnMonster('kobold', { position: { x, y }, aiState: 'hunting' })) {
          e.updateFov();
          window.__cotwRenderer!.render();
          const r = window.__cotwRenderer as any;
          const s = r.camera.worldToScreen(x, y, r.cellSize, r.offsetX, r.offsetY);
          return r.viewport.virtualToClient(s.x + r.cellSize / 2, s.y + r.cellSize / 2) as { x: number; y: number };
        }
      }
    }
    return null;
  });
  expect(at, 'a kobold in sight').not.toBeNull();
  expect(await page.evaluate(() => (window.__cotwRenderer as any).mouseVectoringEnabled)).toBe(false);
  await expect(page.locator('.mc-target')).toHaveCount(0);
  await page.mouse.move(at!.x, at!.y);
  await expect(page.locator('.mc-target')).toBeVisible();
});

// A dialog that holds no focus of its own names its root, so Tab moves through its
// buttons instead of being trapped on the HUD behind it (R-ui-4).
test('Tab moves within the menu and the save-code window', async ({ page }) => {
  await embarkNewHero(page);
  const focusIn = (id: string) => page.evaluate((root) => Boolean(document.getElementById(root)?.contains(document.activeElement)), id);

  await page.keyboard.press('Escape');
  await expect(page.locator('#save-quit-modal')).toBeVisible();
  await page.keyboard.press('Tab');
  expect(await focusIn('save-quit-modal')).toBe(true);
  await page.keyboard.press('Tab');
  expect(await focusIn('save-quit-modal')).toBe(true);

  await page.locator('#btn-savequit-copy-code').click();
  await expect(page.locator('#save-code-modal')).toBeVisible();
  await page.keyboard.press('Tab');
  expect(await focusIn('save-code-modal')).toBe(true);
});

// The title screen has no modal stack, so the save-code window and the other-game warning keep
// Tab and Escape themselves. Only a browser proves it: it won't focus a window that isn't shown yet.
test('on the title screen the save-code window and the other-game warning keep Tab and Escape', async ({ page }) => {
  expect(existsSync(BUNDLE), `${BUNDLE} is missing; run \`npm run build\` first`).toBe(true);
  await page.goto(pathToFileURL(BUNDLE).href);
  await page.locator('#btn-menu-new-game').click();
  const pasteButton = page.locator('#btn-title-paste-code');
  await expect(pasteButton).toBeVisible();
  const saveCode = page.locator('#save-code-modal');
  const warning = page.locator('#manifest-mismatch-modal');
  const focusIn = (id: string) => page.evaluate((root) => Boolean(document.getElementById(root)?.contains(document.activeElement)), id);
  const focusedId = () => page.evaluate(() => document.activeElement?.id ?? '');

  // Opened with the keyboard: Tab and Shift+Tab stay inside, and Escape gives focus back to the button.
  await pasteButton.focus();
  await page.keyboard.press('Enter');
  await expect(saveCode).toBeVisible();
  for (const key of ['Tab', 'Tab', 'Tab', 'Tab', 'Tab', 'Shift+Tab', 'Shift+Tab']) {
    await page.keyboard.press(key);
    expect(await focusIn('save-code-modal'), key).toBe(true);
  }
  await page.keyboard.press('Escape');
  await expect(saveCode).toBeHidden();
  expect(await focusedId()).toBe('btn-title-paste-code');

  // A code from another game: the warning shows, Tab reaches "Import anyway", and Cancel
  // leaves the window behind it holding the keys, so Escape then closes it.
  const migrator = readFileSync(resolve(process.cwd(), 'src', 'engine', 'storage', 'migrator.ts'), 'utf8');
  const schemaVersion = Number(/CURRENT_SCHEMA_VERSION = (\d+)/.exec(migrator)![1]);
  const save = JSON.stringify({ schemaVersion, contentManifestId: 'other_pack', timestamp: 0, data: { profile: { id: 'stranger', name: 'Stranger' }, player: {}, map: {} } });
  await pasteButton.focus();
  await page.keyboard.press('Enter');
  await expect(saveCode).toBeVisible();
  await page.locator('#savecode-paste-text').fill(Buffer.from(save).toString('base64'));
  await page.locator('#btn-savecode-restore-action').click();
  await expect(warning).toBeVisible();
  await expect(warning.locator('#btn-mismatch-import')).toHaveCount(1);
  await page.keyboard.press('Tab');
  expect(await focusedId()).toBe('btn-mismatch-import');
  await page.keyboard.press('Tab');
  expect(await focusIn('manifest-mismatch-modal')).toBe(true);
  await page.locator('#btn-mismatch-cancel').focus();
  await page.keyboard.press('Enter');
  await expect(warning).toBeHidden();
  await expect(saveCode).toBeVisible();
  expect(await focusIn('save-code-modal')).toBe(true);
  await page.keyboard.press('Escape');
  await expect(saveCode).toBeHidden();
});

// The palette's Stairs says why it can't, as the keys do (R-main-14).
test('the palette stairs command off the stairs says there are none', async ({ page }) => {
  await embarkNewHero(page);
  await page.keyboard.press('Control+KeyK');
  await expect(page.locator('#cmd-palette-input')).toBeVisible();
  await page.locator('#cmd-palette-input').fill('stairs');
  await page.keyboard.press('Enter');
  await expect
    .poll(() => page.evaluate(() => window.__cotwEngine!.messages.slice(-3).join(' | ')))
    .toContain('There are no stairs here to climb.');
});

// The palette's Cast Quick Spell 1 takes the key's path: Magic Arrow, in slot 1, starts aiming (U4).
test('the palette quick-spell cast starts aiming, and Escape cancels with nothing spent', async ({ page }) => {
  await embarkNewHero(page);
  const aiming = () => page.evaluate(() => window.__cotwRenderer!.targetingOverlay.isOpen);
  const mana = () => page.evaluate(() => window.__cotwEngine!.player.mana);
  const manaBefore = await mana();

  await page.keyboard.press('Control+KeyK');
  await expect(page.locator('#cmd-palette-input')).toBeVisible();
  await page.locator('#cmd-palette-input').fill('cast quick');
  await page.keyboard.press('Enter');
  await expect.poll(aiming).toBe(true);

  await page.keyboard.press('Escape');
  await expect.poll(aiming).toBe(false);
  expect(await mana()).toBe(manaBefore);
});

// No free turns (W2): Look mode and the map viewer sit outside the dialog stack, and the palette's
// turn commands pass the same gate as the HUD. The palette chord is handled before the map and Look, so Ctrl+K opens it under both.
test('the palette spends no turn under Look or the map, and a relaunch starts with Look closed', async ({ page }) => {
  await embarkNewHero(page);
  const turn = async () => (await state(page)).turn;
  const looking = () => page.evaluate(() => window.__cotwRenderer!.inspectOverlay.isOpen);
  const passTurn = async () => {
    await page.keyboard.press('Control+KeyK');
    await expect(page.locator('#cmd-palette-input')).toBeVisible();
    await page.locator('#cmd-palette-input').fill('Pass Turn');
    await page.keyboard.press('Enter');
  };

  // Look open: Pass Turn does nothing.
  await page.keyboard.press('KeyX');
  await expect.poll(looking).toBe(true);
  const before = await turn();
  await passTurn();
  await expect(page.locator('#cmd-palette-input')).toBeHidden();
  expect(await turn()).toBe(before);
  // The HUD buttons stay clickable under Look, and take no turn either.
  await page.locator('#btn-hud-wait').click();
  expect(await turn()).toBe(before);

  // Look closed: the same command spends a turn.
  await page.keyboard.press('Escape');
  await expect.poll(looking).toBe(false);
  await passTurn();
  await expect.poll(turn).toBeGreaterThan(before);

  // The map viewer open: nothing is spent behind it.
  await page.keyboard.press('KeyM');
  await expect.poll(() => page.evaluate(() => window.__cotwRenderer!.mapOverlay.isOpen)).toBe(true);
  const mapTurn = await turn();
  await passTurn();
  await expect(page.locator('#cmd-palette-input')).toBeHidden();
  expect(await turn()).toBe(mapTurn);
  // The palette gave focus back, so this Escape is a game key and closes the map.
  await page.keyboard.press('Escape');
  await expect.poll(() => page.evaluate(() => window.__cotwRenderer!.mapOverlay.isOpen)).toBe(false);

  // Look open, Save and exit, Continue: the next run starts with Look closed.
  await page.keyboard.press('KeyX');
  await expect.poll(looking).toBe(true);
  await page.evaluate(() => window.__cotwSaveAndReturn!());
  await expect(page.locator('#btn-menu-continue')).toBeEnabled();
  await page.locator('#btn-menu-continue').click();
  await expect.poll(looking).toBe(false);
});
