// The playtester's only window on the game: an MCP server whose tools are a
// screen, a keyboard, a mouse and a notepad. It owns a Chromium page with the
// built game and blocks all network. Separately, and never shown to the
// tester, it logs what really happened (floor, HP, turn, messages) beside
// each action, so a confused note can be matched to the game state.
//
// Env: PLAYTEST_GAME_URL (file:// URL of the built game),
//      PLAYTEST_OUT_DIR (where actions.jsonl and screenshots go),
//      PLAYTEST_CLOSED=1 (debrief: no browser, every tool says the game is closed),
//      PLAYTEST_IMG_WIDTH (width of the image the tester sees; default 960, 1366 for full size).
//
// The game always lays out at 1366x768 and the shots on disk stay full size;
// the tester sees a scaled copy, and its clicks are scaled back.

import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { modelViewport, scaleClick, VIEWPORT } from './coords.mjs';
import { serveStdio } from './protocol.mjs';

const MODEL_VIEWPORT = modelViewport(process.env.PLAYTEST_IMG_WIDTH);
const MODEL_JPEG_QUALITY = 0.72;
const SETTLE_TRIES = 12; // let moves and effects play before the next look
const MAX_KEYS = 20;
const MAX_TEXT = 200;

const closedMode = process.env.PLAYTEST_CLOSED === '1';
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
const pending = { dialogs: [], pageErrors: [], blocked: [] };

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
  page = await context.newPage();
  if (MODEL_VIEWPORT.width < VIEWPORT.width) resizerPage = await browser.newPage();
  page.on('dialog', async (d) => {
    pending.dialogs.push(`${d.type()}: ${d.message()}`);
    await d.accept().catch(() => {});
  });
  page.on('pageerror', (err) => pending.pageErrors.push(String(err?.message ?? err)));
  await page.goto(gameUrl, { waitUntil: 'load' });
  await settle(page);
  return page;
}

const nextFrames = (p) =>
  p.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done()))));

/**
 * Wait until the screen stops changing, as a player waits for a move or an
 * effect to finish. Ambient animation (falling snow) never stops, so give up
 * after a few tries.
 */
async function settle(p) {
  let prev = null;
  for (let i = 0; i < SETTLE_TRIES; i++) {
    await nextFrames(p);
    const shot = await p.screenshot({ type: 'jpeg', quality: 30 });
    if (prev?.equals(shot)) return;
    prev = shot;
  }
}

// Harness-only: read the engine the way a debugger would. Never returned to the tester.
async function truth() {
  try {
    return await page.evaluate(() => {
      const e = window.__cotwEngine;
      if (!e?.player) return { inGame: false };
      const gs = e.gameState ?? {};
      return {
        inGame: true,
        floor: e.currentFloor,
        turn: e.turnCount,
        hp: e.player.hp,
        maxHp: e.player.maxHp,
        level: e.player.level,
        xp: e.player.xp,
        status: gs.status ?? gs.questStatus ?? null,
        lastMessages: Array.isArray(e.messages) ? e.messages.slice(-4) : [],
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
async function act(tool, args, doIt) {
  if (closedMode) return closed();
  if (quit) return text('You have already stopped playing.');
  await ensurePage();
  if (doIt) {
    await doIt(page);
    await settle(page);
  }
  const { image, shot } = await screen();
  const events = drain();
  log({ step, tool, args, shot, truth: await truth(), ...events });
  const content = [];
  // A browser dialog is something a player would see, so say what it said.
  for (const d of events.dialogs) content.push({ type: 'text', text: `A browser pop-up said: "${d}". You pressed OK.` });
  content.push(image);
  return { content };
}

const text = (t) => ({ content: [{ type: 'text', text: t }] });
const closed = () => text('The game is closed; the session is over.');

const tools = [
  {
    name: 'look',
    description: 'Look at the screen.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    run: () => act('look', {}),
  },
  {
    name: 'press',
    description:
      'Press one or more keys in order, then see the screen. Key names: letters and digits ("a", "5"), ' +
      '"Enter", "Escape", "Space", "Tab", "Backspace", "ArrowUp"/"ArrowDown"/"ArrowLeft"/"ArrowRight", ' +
      '"F1"-"F12", and combinations such as "Shift+G" or "Control+s".',
    inputSchema: {
      type: 'object',
      properties: { keys: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: MAX_KEYS } },
      required: ['keys'],
      additionalProperties: false,
    },
    run: ({ keys }) => {
      const list = Array.isArray(keys) ? keys.slice(0, MAX_KEYS).map(String) : [String(keys)];
      return act('press', { keys: list }, async (p) => {
        for (const k of list) {
          await p.keyboard.press(k);
          await nextFrames(p);
        }
      });
    },
  },
  {
    name: 'type_text',
    description: 'Type some text (for example a name), then see the screen.',
    inputSchema: {
      type: 'object',
      properties: { text: { type: 'string', maxLength: MAX_TEXT } },
      required: ['text'],
      additionalProperties: false,
    },
    run: ({ text: t }) => {
      const s = String(t ?? '').slice(0, MAX_TEXT);
      return act('type_text', { text: s }, (p) => p.keyboard.type(s, { delay: 30 }));
    },
  },
  {
    name: 'click',
    description: `Click a point on the screen, in screenshot pixels (the screen is ${MODEL_VIEWPORT.width}x${MODEL_VIEWPORT.height}), then see the screen.`,
    inputSchema: {
      type: 'object',
      properties: {
        x: { type: 'number', minimum: 0, maximum: MODEL_VIEWPORT.width },
        y: { type: 'number', minimum: 0, maximum: MODEL_VIEWPORT.height },
        button: { type: 'string', enum: ['left', 'right'] },
      },
      required: ['x', 'y'],
      additionalProperties: false,
    },
    run: ({ x, y, button }) => {
      const at = scaleClick(x, y, MODEL_VIEWPORT, VIEWPORT);
      const b = button === 'right' ? 'right' : 'left';
      return act('click', { x, y, viewportX: at.x, viewportY: at.y, button: b }, (p) => p.mouse.click(at.x, at.y, { button: b }));
    },
  },
  {
    name: 'note',
    description: 'Think aloud: a sentence or two about what you expect, notice, enjoy or find confusing.',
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
      quit = String(reason ?? '');
      log({ step, tool: 'quit', reason: quit, truth: page ? await truth() : null });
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
