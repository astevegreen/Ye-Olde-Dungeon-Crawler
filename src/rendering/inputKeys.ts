import type { RadialDirection } from './radialMenu';

/**
 * The keyboard's fixed vocabulary for `InputHandler`: which codes are directions, the steps
 * they take, the keys that never reach the browser, and how held keys resolve to a wedge of
 * the companion wheel. Pure lookups; no listeners and no game state.
 */

const UP_KEYS: ReadonlySet<string> = new Set(['ArrowUp', 'KeyW', 'KeyK', 'Numpad8']);
const DOWN_KEYS: ReadonlySet<string> = new Set(['ArrowDown', 'KeyS', 'KeyJ', 'Numpad2']);
const LEFT_KEYS: ReadonlySet<string> = new Set(['ArrowLeft', 'KeyA', 'KeyH', 'Numpad4']);
const RIGHT_KEYS: ReadonlySet<string> = new Set(['ArrowRight', 'KeyD', 'KeyL', 'Numpad6']);

/** Keys that name a diagonal wedge outright. */
const DIAGONAL_KEYS: Readonly<Record<string, RadialDirection>> = {
  Numpad7: 'NW', KeyY: 'NW',
  Numpad9: 'NE', KeyU: 'NE',
  Numpad1: 'SW', KeyB: 'SW',
  Numpad3: 'SE', KeyN: 'SE',
};

/** The step of each diagonal wedge (dy -1 is up). */
const DIAGONAL_STEPS: Readonly<Record<string, readonly [number, number]>> = {
  NW: [-1, -1], NE: [1, -1], SW: [-1, 1], SE: [1, 1],
};

/** Each code paired with one step. */
function stepEntries(codes: Iterable<string>, step: readonly [number, number]): Array<readonly [string, readonly [number, number]]> {
  return Array.from(codes, (code) => [code, step] as const);
}

/** The wedge for each `dx,dy` pair (dy -1 is up). */
const WEDGES: Readonly<Record<string, RadialDirection>> = {
  '0,-1': 'N', '1,-1': 'NE', '1,0': 'E', '1,1': 'SE',
  '0,1': 'S', '-1,1': 'SW', '-1,0': 'W', '-1,-1': 'NW',
};

function directDiagonal(code: string): RadialDirection | null {
  return Object.hasOwn(DIAGONAL_KEYS, code) ? DIAGONAL_KEYS[code] : null;
}

/** One axis of the held keys: -1, +1, or 0 when neither or both are held and the latest key does not break the tie. */
function axis(heldKeys: Set<string>, latestCode: string | undefined, neg: ReadonlySet<string>, pos: ReadonlySet<string>): -1 | 0 | 1 {
  let hasNeg = false;
  let hasPos = false;
  for (const k of heldKeys) {
    if (neg.has(k)) hasNeg = true;
    if (pos.has(k)) hasPos = true;
  }
  if (hasNeg !== hasPos) return hasNeg ? -1 : 1;
  if (!hasNeg || latestCode === undefined) return 0;
  if (neg.has(latestCode)) return -1;
  if (pos.has(latestCode)) return 1;
  return 0;
}

export function resolveRadialDirection(heldKeys: Set<string>, latestCode?: string): RadialDirection | null {
  if (latestCode) {
    const direct = directDiagonal(latestCode);
    if (direct) return direct;
  }
  for (const k of heldKeys) {
    const direct = directDiagonal(k);
    if (direct) return direct;
  }
  const dx = axis(heldKeys, latestCode, LEFT_KEYS, RIGHT_KEYS);
  const dy = axis(heldKeys, latestCode, UP_KEYS, DOWN_KEYS);
  return WEDGES[`${dx},${dy}`] ?? null;
}

/** The move each arrow chords for in `ChordBuffer`, which reads the arrows' own directions. */
export const ARROW_MOVES: Readonly<Record<string, string>> = {
  ArrowUp: 'move_n',
  ArrowDown: 'move_s',
  ArrowLeft: 'move_w',
  ArrowRight: 'move_e',
};

/** The step each movement action takes, for a prompt that asks for a direction. */
export const MOVE_STEPS: Readonly<Record<string, readonly [number, number]>> = {
  move_n: [0, -1],
  move_s: [0, 1],
  move_w: [-1, 0],
  move_e: [1, 0],
  move_nw: [-1, -1],
  move_ne: [1, -1],
  move_sw: [-1, 1],
  move_se: [1, 1],
};

/** The arrows, the numpad and its NumLock-off twins (Home, End, PageUp, PageDown). */
export const MOVEMENT_KEYS: ReadonlySet<string> = new Set([
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'PageUp',
  'PageDown',
  'Home',
  'End',
  'Numpad8',
  'Numpad2',
  'Numpad4',
  'Numpad6',
  'Numpad7',
  'Numpad9',
  'Numpad1',
  'Numpad3',
  'Numpad5',
]);

/** Enter, Space and F fire a spell's aim. */
export function isAimConfirmKey(code: string): boolean {
  return code === 'Enter' || code === 'NumpadEnter' || code === 'Space' || code === 'KeyF';
}

/** Shift, Ctrl, Alt, Meta and Caps Lock do nothing by themselves. */
export function isModifierKey(code: string): boolean {
  return /^(?:Shift|Control|Alt|Meta)(?:Left|Right)$|^CapsLock$/.test(code);
}

/** Typing in a text field belongs to that field (the bug-report form, the save-code box). */
export function isTextEntryTarget(target: EventTarget | null): boolean {
  const el = target as { tagName?: string; isContentEditable?: boolean } | null;
  if (!el) return false;
  const tag = el.tagName?.toUpperCase();
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || el.isContentEditable === true;
}

/**
 * The step each fixed key moves the Look cursor: arrows, WASD, vi keys and the numpad, with
 * vi's diagonals (Y U B N). L is not here: in Look mode it closes the cursor, as X does.
 */
export const LOOK_CURSOR_STEPS: Readonly<Record<string, readonly [number, number]>> = Object.fromEntries([
  ...stepEntries(UP_KEYS, [0, -1]),
  ...stepEntries(DOWN_KEYS, [0, 1]),
  ...stepEntries(LEFT_KEYS, [-1, 0]),
  ...stepEntries([...RIGHT_KEYS].filter((code) => code !== 'KeyL'), [1, 0]),
  ...Object.entries(DIAGONAL_KEYS).map(([code, dir]) => [code, DIAGONAL_STEPS[dir]] as const),
]);
