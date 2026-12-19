// The playtester's only window on the game: an MCP server whose tools are a
// screen, a keyboard, a mouse and a notepad. It owns a Chromium page with the
// built game and blocks all network. Separately, and never shown to the
// tester, it logs what really happened (floor, HP, turn, messages) beside
// each action, so a confused note can be matched to the game state.
//
// Env: PLAYTEST_GAME_URL (file:// URL of the built game),
//      PLAYTEST_OUT_DIR (where actions.jsonl and screenshots go),
//      PLAYTEST_CLOSED=1 (debrief: no browser, every tool says the game is closed),
//      PLAYTEST_IMG_WIDTH (width of the image the tester sees; default 960, 1366 for full size),
//      PLAYTEST_STALL_LIMIT (end the session after this many inputs in a row change nothing; 0 = never),
//      PLAYTEST_PLANT (a planted problem from plants.mjs, put into the page before the game loads).
//
// The game always lays out at 1366x768 and the shots on disk stay full size;
// the tester sees a scaled copy, and its points are scaled back.

import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { modelViewport, scaleClick, VIEWPORT } from './coords.mjs';
import { serveStdio } from './protocol.mjs';
import { pressPlan } from './keys.mjs';
import { plantScript } from './plants.mjs';
import { stateKey } from './signals.mjs';

const MODEL_VIEWPORT = modelViewport(process.env.PLAYTEST_IMG_WIDTH);
const MODEL_JPEG_QUALITY = 0.72;
const SETTLE_MS = 150; // after input, let a move or an effect play before the next look
const FIRST_SETTLE_MS = 300; // after the page loads
const CHORD_HOLD_MS = 50; // arrows held together, so the game reads one diagonal chord
const MAX_KEYS = 20;
const MAX_TEXT = 200;
const MAX_SCROLL = 2000;

const STALL_LIMIT = Math.max(0, Number.parseInt(process.env.PLAYTEST_STALL_LIMIT ?? '0', 10) || 0);

const closedMode = process.env.PLAYTEST_CLOSED === '1';
const plant = process.env.PLAYTEST_PLANT || null;
const gameUrl = process.env.PLAYTEST_GAME_URL;
const outDir = process.env.PLAYTEST_OUT_DIR;
if (!closedMode && (!gameUrl || !outDir)) {
  process.stderr.write('PLAYTEST_GAME_URL and PLAYTEST_OUT_DIR are required\n');
  process.exit(2);
}

let browser = null;
let page = null;
let resizerPage = null; // a blank page of its own, never the game's
let step = 0;
let quit = null;
let stalled = false; // the stall stop ended the session
let lastKey = null;
let unchanged = 0; // inputs in a row that changed nothing
const pending = { dialogs: [], pageErrors: [], blocked: [] };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function log(entry) {
  if (!outDir) return;
  appendFileSync(join(outDir, 'actions.jsonl'), JSON.stringify({ t: new Date().toISOString(), ...entry }) + '\n');
}

async function ensurePage() {
  if (page) return page;
  mkdirSync(join(outDir, 'shots'), { recursive: true });
  browser = await chromium.launch();
  const context = await browser.newContext({ viewport: VIEWPORT });
  // The built game is one offline file; anything else is a leak or a bug.
  await context.route('**/*', (route) => {
    const url = route.request().url();
    if (/^(file|data|blob):/.test(url)) return route.continue();
    pending.blocked.push(url);
    return route.abort();
  });
  if (plant) await context.addInitScript(plantScript(plant));
  page = await context.newPage();
  if (MODEL_VIEWPORT.width < VIEWPORT.width) resizerPage = await browser.newPage();
  page.on('dialog', async (d) => {
    pending.dialogs.push(`${d.type()}: ${d.message()}`);
    await d.accept().catch(() => {});
  });
  page.on('pageerror', (err) => pending.pageErrors.push(String(err?.message ?? err)));
  await page.goto(gameUrl, { waitUntil: 'load' });
  await settle(page, FIRST_SETTLE_MS);
  return page;
}

const nextFrames = (p, n = 2) =>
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
async function settle(p, ms = SETTLE_MS) {
  await nextFrames(p, 3);
  await sleep(ms);
}

// Harness-only: read the engine and the page the way a debugger would. Never
// returned to the tester. `screen` names what is in front (the title screen, the
// topmost dialog, or the game); `uiHash` changes whenever the page's text or a
// field's value does, so an input that changed nothing on screen can be told
// apart from one that did (scripts/playtest/signals.mjs).
async function truth() {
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

/** The full-size shot, scaled to what the tester sees, as base64 JPEG. */
async function forModel(buf) {
  const b64 = buf.toString('base64');
  if (!resizerPage) return b64;
  const dataUrl = await resizerPage.evaluate(
    async ({ b64, width, height, quality }) => {
      const res = await fetch(`data:image/jpeg;base64,${b64}`);
      const bmp = await createImageBitmap(await res.blob());
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(bmp, 0, 0, width, height);
      bmp.close();
      return canvas.toDataURL('image/jpeg', quality);
    },
    { b64, ...MODEL_VIEWPORT, quality: MODEL_JPEG_QUALITY },
  );
  return dataUrl.slice(dataUrl.indexOf(',') + 1);
}

async function screen() {
  const n = String(++step).padStart(4, '0');
  const file = join(outDir, 'shots', `${n}.jpg`);
  const buf = await page.screenshot({ type: 'jpeg', quality: 70, path: file });
  return { image: { type: 'image', data: await forModel(buf), mimeType: 'image/jpeg' }, shot: `shots/${n}.jpg` };
}

function drain() {
  const out = { ...pending };
  pending.dialogs = [];
  pending.pageErrors = [];
  pending.blocked = [];
  return out;
}

/** Run an input action, then show the screen, as a player would see it. */
async function act(tool, args, note, doIt) {
  if (closedMode) return closed();
  if (quit) return text('You have already stopped playing.');
  if (stalled) return closed();
  await ensurePage();
  if (doIt) {
    await doIt(page);
    await settle(page);
  }
  const { image, shot } = await screen();
  const events = drain();
  const t = await truth();
  log({ step, tool, args, shot, truth: t, ...events });
  if (typeof note === 'string' && note.trim()) log({ step, tool: 'note', text: note.trim() });
  const key = stateKey(t);
  if (doIt) unchanged = key !== null && key === lastKey ? unchanged + 1 : 0;
  lastKey = key;
  if (STALL_LIMIT && unchanged >= STALL_LIMIT) return stallStop();
  const content = [];
  // A browser dialog is something a player would see, so say what it said.
  for (const d of events.dialogs) content.push({ type: 'text', text: `A browser pop-up said: "${d}". You pressed OK.` });
  content.push(image);
  return { content };
}

async function closeBrowser() {
  await browser?.close().catch(() => {});
  browser = null;
  page = null;
  resizerPage = null;
}

/** The tester's last inputs changed nothing for a while: end the session, as a friend would take the laptop back. */
async function stallStop() {
  stalled = true;
  log({ step, tool: 'stall-stop', inputs: unchanged });
  await closeBrowser();
  return text('Your friend needs the computer back, so the session ends here. The game is closed; you can stop now.');
}

const text = (t) => ({ content: [{ type: 'text', text: t }] });
const closed = () => text('The game is closed; the session is over.');

const NOTE = {
  type: 'string',
  description: 'Optional: a sentence or two of thinking aloud to go with this action, instead of a separate note call.',
};
const X = { type: 'number', minimum: 0, maximum: MODEL_VIEWPORT.width };
const Y = { type: 'number', minimum: 0, maximum: MODEL_VIEWPORT.height };
const SCREEN = `in screenshot pixels (the screen is ${MODEL_VIEWPORT.width}x${MODEL_VIEWPORT.height})`;
const at = (x, y) => scaleClick(x, y, MODEL_VIEWPORT, VIEWPORT);
const schema = (properties, required) => ({
  type: 'object',
  properties: { ...properties, note: NOTE },
  required,
  additionalProperties: false,
});

const tools = [
  {
    name: 'look',
    description: 'Look at the screen.',
    inputSchema: schema({}, []),
    run: ({ note } = {}) => act('look', {}, note),
  },
  {
    name: 'press',
    description:
      'Press one or more keys in order, then see the screen. Key names: letters and top-row digits ("a", "5"), ' +
      '"Enter", "Escape", "Space", "Tab", "Backspace", "ArrowUp"/"ArrowDown"/"ArrowLeft"/"ArrowRight", "F1"-"F12", ' +
      'and the number pad as "Numpad0"-"Numpad9" and "NumpadEnter" (not the same keys as the top-row digits). ' +
      'Modifier combinations such as "Shift+G" or "Control+s"; two keys held at once, such as "ArrowUp+ArrowRight".',
    inputSchema: schema({ keys: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: MAX_KEYS } }, ['keys']),
    run: ({ keys, note }) => {
      const list = Array.isArray(keys) ? keys.slice(0, MAX_KEYS).map(String) : [String(keys)];
      return act('press', { keys: list }, note, async (p) => {
        for (const k of list) {
          const plan = pressPlan(k);
          if (plan.held) {
            for (const part of plan.held) await p.keyboard.down(part);
            await sleep(CHORD_HOLD_MS);
            for (const part of [...plan.held].reverse()) await p.keyboard.up(part);
          } else {
            await p.keyboard.press(plan.key);
          }
          await nextFrames(p);
        }
      });
    },
  },
  {
    name: 'type_text',
    description: 'Type some text (for example a name), then see the screen.',
    inputSchema: schema({ text: { type: 'string', maxLength: MAX_TEXT } }, ['text']),
    run: ({ text: t, note }) => {
      const s = String(t ?? '').slice(0, MAX_TEXT);
      return act('type_text', { text: s }, note, (p) => p.keyboard.type(s, { delay: 30 }));
    },
  },
  {
    name: 'click',
    description: `Click a point on the screen, ${SCREEN}, then see the screen.`,
    inputSchema: schema({ x: X, y: Y, button: { type: 'string', enum: ['left', 'right'] } }, ['x', 'y']),
    run: ({ x, y, button, note }) => {
      const v = at(x, y);
      const b = button === 'right' ? 'right' : 'left';
      return act('click', { x, y, viewportX: v.x, viewportY: v.y, button: b }, note, (p) => p.mouse.click(v.x, v.y, { button: b }));
    },
  },
  {
    name: 'hover',
    description: `Move the mouse to a point on the screen without clicking, ${SCREEN}, then see the screen.`,
    inputSchema: schema({ x: X, y: Y }, ['x', 'y']),
    run: ({ x, y, note }) => {
      const v = at(x, y);
      return act('hover', { x, y, viewportX: v.x, viewportY: v.y }, note, (p) => p.mouse.move(v.x, v.y));
    },
  },
  {
    name: 'scroll',
    description:
      `Turn the mouse wheel over a point on the screen, ${SCREEN}, then see the screen. ` +
      `deltaY is in pixels: positive scrolls down, negative up (at most ${MAX_SCROLL} either way).`,
    inputSchema: schema({ x: X, y: Y, deltaY: { type: 'number', minimum: -MAX_SCROLL, maximum: MAX_SCROLL } }, ['x', 'y', 'deltaY']),
    run: ({ x, y, deltaY, note }) => {
      const v = at(x, y);
      const d = Math.max(-MAX_SCROLL, Math.min(MAX_SCROLL, Math.round(Number(deltaY) || 0)));
      return act('scroll', { x, y, deltaY: d, viewportX: v.x, viewportY: v.y }, note, async (p) => {
        await p.mouse.move(v.x, v.y);
        await p.mouse.wheel(0, d);
      });
    },
  },
  {
    name: 'drag',
    description: `Press the left mouse button at one point, move to another and let go, ${SCREEN}, then see the screen.`,
    inputSchema: schema({ fromX: X, fromY: Y, toX: X, toY: Y }, ['fromX', 'fromY', 'toX', 'toY']),
    run: ({ fromX, fromY, toX, toY, note }) => {
      const from = at(fromX, fromY);
      const to = at(toX, toY);
      const args = { fromX, fromY, toX, toY, viewportFrom: from, viewportTo: to };
      return act('drag', args, note, async (p) => {
        await p.mouse.move(from.x, from.y);
        await p.mouse.down();
        await p.mouse.move(to.x, to.y, { steps: 8 });
        await p.mouse.up();
      });
    },
  },
  {
    name: 'note',
    description: 'Think aloud without acting: a sentence or two about what you expect, notice, enjoy or find confusing.',
    inputSchema: {
      type: 'object',
      properties: { text: { type: 'string' } },
      required: ['text'],
      additionalProperties: false,
    },
    run: async ({ text: t }) => {
      if (closedMode) return closed();
      log({ step, tool: 'note', text: String(t ?? '') });
      return text('Noted.');
    },
  },
  {
    name: 'quit',
    description: 'Stop playing, and say honestly why.',
    inputSchema: {
      type: 'object',
      properties: { reason: { type: 'string' } },
      required: ['reason'],
      additionalProperties: false,
    },
    run: async ({ reason }) => {
      if (closedMode) return closed();
      if (quit) return text('You have already stopped playing.');
      if (stalled) return closed();
      quit = String(reason ?? '');
      log({ step, tool: 'quit', reason: quit, truth: page ? await truth() : null });
      // Free Chromium before the debrief; the game is over for this tester.
      await closeBrowser();
      return text('You stopped playing. You can stop now.');
    },
  },
];

serveStdio(
  { name: 'game', version: '1.0.0', tools },
  {
    onClose: async () => {
      await browser?.close().catch(() => {});
      process.exit(0);
    },
  },
);
