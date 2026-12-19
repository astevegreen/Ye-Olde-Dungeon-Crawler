// The human runner: the owner plays the same instrumented game in a visible
// window (run.mjs --runner human), as the baseline AI testers are set against.
//
// Listeners on the page report each key, click and wheel turn. Inputs that come
// close together (a held arrow, a quick double press) are one action: once the
// player pauses for QUIET_MS, the batch is logged to actions.jsonl with a
// screenshot and the real game state, in the shape the game server logs for an
// AI tester, so signals.mjs reads both alike. There is no debrief; closing the
// window ends the run.

import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { openGame, readTruth } from '../page.mjs';

export const QUIET_MS = 250;

// Runs in the page before the game's own scripts. Capture phase, so the game
// stopping an event can't hide it from the log.
const LISTENER = `(() => {
  const send = (ev) => window.__playtestInput?.(ev);
  const MODS = ['Control', 'Shift', 'Alt', 'Meta'];
  addEventListener('keydown', (e) => {
    if (MODS.includes(e.key)) return;
    const mods = (e.ctrlKey ? 'Control+' : '') + (e.altKey ? 'Alt+' : '') + (e.metaKey ? 'Meta+' : '') +
      (e.shiftKey && e.key.length > 1 ? 'Shift+' : '');
    send({ kind: 'key', key: mods + (e.key === ' ' ? 'Space' : e.key) });
  }, true);
  addEventListener('mousedown', (e) => send({ kind: 'click', x: Math.round(e.clientX), y: Math.round(e.clientY), button: ['left', 'middle', 'right'][e.button] ?? 'left' }), true);
  addEventListener('wheel', (e) => send({ kind: 'scroll', deltaY: Math.round(e.deltaY) }), { capture: true, passive: true });
})();`;

/** Keys in order, a run of the same key written once with its count ("ArrowUp×4"). */
export function collapseKeys(keys) {
  const out = [];
  for (const k of keys) {
    const last = out.at(-1);
    if (last?.key === k) last.n++;
    else out.push({ key: k, n: 1 });
  }
  return out.map(({ key, n }) => (n > 1 ? `${key}×${n}` : key));
}

/**
 * One logged action for a batch of inputs: a press when it holds keys, else a
 * click, else a scroll; the args keep every kind the batch held.
 */
export function batchAction(inputs) {
  const keys = inputs.filter((i) => i.kind === 'key').map((i) => i.key);
  const clicks = inputs.filter((i) => i.kind === 'click');
  const scrolls = inputs.filter((i) => i.kind === 'scroll');
  const args = {};
  if (keys.length) args.keys = collapseKeys(keys);
  if (clicks.length) {
    const last = clicks.at(-1);
    Object.assign(args, { viewportX: last.x, viewportY: last.y, button: last.button });
    if (clicks.length > 1) args.clicks = clicks.length;
  }
  if (scrolls.length) args.deltaY = scrolls.reduce((sum, s) => sum + (s.deltaY ?? 0), 0);
  let tool = 'scroll';
  if (keys.length) tool = 'press';
  else if (clicks.length) tool = 'click';
  return { tool, args };
}

/**
 * Play one session by hand.
 * @param {{ dir: string, gameUrl: string, opts: { timeoutMin: number, plant?: string | null, headless?: boolean },
 *   drive?: (page: import('playwright').Page) => Promise<void> }} session
 *   `drive` plays instead of a person (the harness's own smoke check).
 * @returns {Promise<import('./types').PlaySessionResult>}
 */
export async function playHuman({ dir, gameUrl, opts, drive }) {
  mkdirSync(join(dir, 'shots'), { recursive: true });
  const pending = { dialogs: [], pageErrors: [], blocked: [] };
  const log = (entry) => appendFileSync(join(dir, 'actions.jsonl'), JSON.stringify({ t: new Date().toISOString(), ...entry }) + '\n');
  let step = 0;
  let batch = [];
  let timer = null;
  let lastTruth = null;
  let open = true;
  let chain = Promise.resolve();
  let page = null;

  const flush = () => {
    timer = null;
    const inputs = batch;
    batch = [];
    if (!inputs.length || !open) return;
    chain = chain.then(async () => {
      if (!open) return;
      // No settle here: the quiet window already let the batch's effects play,
      // and waiting longer lets the player's next input land before the read.
      try {
        const n = String(++step).padStart(4, '0');
        await page.screenshot({ type: 'jpeg', quality: 70, path: join(dir, 'shots', `${n}.jpg`) });
        lastTruth = await readTruth(page);
        const events = { dialogs: pending.dialogs.splice(0), pageErrors: pending.pageErrors.splice(0), blocked: pending.blocked.splice(0) };
        log({ step, ...batchAction(inputs), shot: `shots/${n}.jpg`, truth: lastTruth, ...events });
      } catch {
        // the window closed while this batch was read; its inputs are lost with it
      }
    });
  };
  const onInput = (ev) => {
    if (!open) return;
    batch.push(ev);
    if (timer) clearTimeout(timer);
    timer = setTimeout(flush, QUIET_MS);
  };

  const game = await openGame({
    gameUrl,
    plant: opts.plant ?? null,
    start: opts.start ?? 'title',
    headless: opts.headless ?? false,
    pending,
    beforeLoad: async (context) => {
      await context.exposeBinding('__playtestInput', (_source, ev) => onInput(ev));
      await context.addInitScript(LISTENER);
    },
  });
  page = game.page;
  lastTruth = await readTruth(page);
  log({ step, tool: 'look', args: {}, shot: null, truth: lastTruth });

  let ended = 'quit';
  const closed = new Promise((resolveClosed) => {
    page.on('close', resolveClosed);
    game.browser.on('disconnected', resolveClosed);
  });
  const timeout = new Promise((resolveTimeout) => setTimeout(() => resolveTimeout('timeout'), opts.timeoutMin * 60_000).unref());
  const driven = drive ? drive(page).then(() => page.close()) : null;
  if ((await Promise.race([closed, timeout, ...(driven ? [driven] : [])])) === 'timeout') ended = 'timeout';
  if (timer) {
    clearTimeout(timer);
    flush();
  }
  await chain;
  open = false;
  log({ step, tool: 'quit', reason: ended === 'timeout' ? 'time limit' : 'window closed', truth: lastTruth });
  await game.browser.close().catch(() => {});
  return { ended, turns: step, estCostUsd: 0, isolation: [], debrief: null, debriefRaw: null };
}
