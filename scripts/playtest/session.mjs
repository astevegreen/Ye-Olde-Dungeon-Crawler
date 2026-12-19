// Pieces every runner shares: the game server's location and settings, the
// debrief parser, the round log and PATH lookup.

import { existsSync } from 'node:fs';
import { delimiter, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));

export const GAME_SERVER_SCRIPT = join(here, 'gameServer.mjs');

/** The game server's own settings (see gameServer.mjs); the caller adds the OS environment. */
export function gameServerVars({ gameUrl, outDir, closed = false, imgWidth, stallLimit, plant, start }) {
  const env = { PLAYTEST_GAME_URL: gameUrl, PLAYTEST_OUT_DIR: outDir };
  if (imgWidth) env.PLAYTEST_IMG_WIDTH = String(imgWidth);
  if (stallLimit) env.PLAYTEST_STALL_LIMIT = String(stallLimit);
  if (plant) env.PLAYTEST_PLANT = plant;
  if (start && start !== 'title') env.PLAYTEST_START = start;
  if (closed) env.PLAYTEST_CLOSED = '1';
  return env;
}

/** The JSON object in a debrief answer, or null when there is none. */
export function parseDebrief(text) {
  const s = String(text ?? '');
  const start = s.indexOf('{');
  const end = s.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(s.slice(start, end + 1));
  } catch {
    return null;
  }
}

export function log(msg) {
  process.stdout.write(`[playtest ${new Date().toISOString().slice(11, 19)}] ${msg}\n`);
}

/** An executable's absolute path, found on PATH once, so no later call resolves a bare name. */
export function findOnPath(name) {
  const exts = process.platform === 'win32' ? ['.exe', '.cmd', ''] : [''];
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    for (const ext of exts) {
      const candidate = join(dir, name + ext);
      if (dir && existsSync(candidate)) return candidate;
    }
  }
  throw new Error(`${name} not found on PATH`);
}
