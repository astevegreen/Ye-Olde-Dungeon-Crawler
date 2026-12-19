// The instrumented game page every runner plays on: the built game in
// Chromium with all network blocked, an optional planted problem, and the
// harness-only read of the real game state ("truth") that signals.mjs uses.
// The game server (AI testers) and the human runner (the owner) share it, so
// both logs read the same way.

import { chromium } from 'playwright';
import { VIEWPORT } from './coords.mjs';
import { plantScript } from './plants.mjs';

export const SETTLE_MS = 150; // after input, let a move or an effect play before the next look
export const FIRST_SETTLE_MS = 300; // after the page loads

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export const nextFrames = (p, n = 2) =>
  p.evaluate(
    (count) =>
      new Promise((done) => {
        const tick = (left) => (left <= 0 ? done() : requestAnimationFrame(() => tick(left - 1)));
        tick(count);
      }),
    n,
  );

/**
 * Let a move or an effect play out, as a player waits a moment before looking.
 * A fixed window, not a wait for a still screen: ambient animation (falling
 * snow) never stops, and comparing screenshots cost a dozen encodes a turn.
 */
export async function settle(p, ms = SETTLE_MS) {
  await nextFrames(p, 3);
  await sleep(ms);
}

/**
 * Open the built game. `pending` collects what a player would notice but the
 * page doesn't show in its DOM: browser dialogs (accepted), page errors and
 * blocked requests. `headless: false` opens a window a person plays in.
 */
export async function openGame({ gameUrl, plant = null, headless = true, pending, beforeLoad }) {
  const browser = await chromium.launch({ headless });
  const context = await browser.newContext({ viewport: VIEWPORT });
  // The built game is one offline file; anything else is a leak or a bug.
  await context.route('**/*', (route) => {
    const url = route.request().url();
    if (/^(file|data|blob):/.test(url)) return route.continue();
    pending.blocked.push(url);
    return route.abort();
  });
  if (plant) await context.addInitScript(plantScript(plant));
  if (beforeLoad) await beforeLoad(context);
  const page = await context.newPage();
  page.on('dialog', async (d) => {
    pending.dialogs.push(`${d.type()}: ${d.message()}`);
    await d.accept().catch(() => {});
  });
  page.on('pageerror', (err) => pending.pageErrors.push(String(err?.message ?? err)));
  await page.goto(gameUrl, { waitUntil: 'load' });
  await settle(page, FIRST_SETTLE_MS);
  return { browser, context, page };
}

// Harness-only: read the engine and the page the way a debugger would. Never
// shown to a tester. `screen` names what is in front (the title screen, the
// topmost dialog, or the game); `uiHash` changes whenever the page's text or a
// field's value does, so an input that changed nothing on screen can be told
// apart from one that did (scripts/playtest/signals.mjs).
export async function readTruth(page) {
  try {
    return await page.evaluate(() => {
      const visible = (el) => el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
      const dialogs = [...document.querySelectorAll('[role="dialog"]')].filter(visible);
      const top = dialogs.at(-1);
      const dialogName = top
        ? (top.querySelector('.ui-dialog-title')?.textContent || top.getAttribute('aria-label') || top.querySelector('h1,h2,h3')?.textContent || 'dialog').trim().slice(0, 40)
        : null;
      const title = document.getElementById('title-screen');
      const e = window.__cotwEngine;
      let screen = 'game';
      if (dialogName) screen = `dialog: ${dialogName}`;
      else if (visible(title)) screen = 'title';
      else if (!e?.player) screen = 'menu';
      const values = [...document.querySelectorAll('input, textarea, select')].map((f) => f.value).join('|');
      const raw = `${document.body?.innerText ?? ''}|${values}|${screen}`;
      let h = 0;
      for (let i = 0; i < raw.length; i++) h = (Math.imul(h, 31) + (raw.codePointAt(i) ?? 0)) | 0;
      const uiHash = (h >>> 0).toString(16);
      // How many changes a planted problem made (plants.mjs); absent with no plant.
      const planted = window.__playtestPlanted === undefined ? {} : { planted: window.__playtestPlanted };
      if (!e?.player) return { inGame: false, screen, uiHash, ...planted };
      const gs = e.gameState ?? {};
      const inv = e.player.inventory;
      const COIN = { copper: 1, silver: 10, gold: 100 };
      let gold = 0;
      for (const c of [...(inv?.coinPurses ?? []).map((p) => p.container), inv?.primaryPack]) {
        for (const it of c?.getItems?.() ?? []) {
          if (it?.category === 'currency') gold += (COIN[it.denomination] ?? 0) * (it.count ?? 0);
        }
      }
      let kills = 0;
      for (const entry of e.compendium?.getAllEntries?.() ?? []) kills += entry?.kills ?? 0;
      return {
        inGame: true,
        screen,
        uiHash,
        floor: e.currentFloor,
        deepestFloor: gs.deepestFloor ?? e.currentFloor,
        turn: e.turnCount,
        x: e.player.x,
        y: e.player.y,
        hp: e.player.hp,
        maxHp: e.player.maxHp,
        level: e.player.level,
        xp: e.player.xp,
        gold,
        items: inv?.getAllCarriedItems?.().length ?? null,
        kills,
        status: gs.runStatus ?? null,
        causeOfDeath: gs.causeOfDeath || null,
        killerName: gs.killerName || null,
        lastMessages: Array.isArray(e.messages) ? e.messages.slice(-4) : [],
        ...planted,
      };
    });
  } catch (err) {
    return { error: String(err?.message ?? err) };
  }
}
