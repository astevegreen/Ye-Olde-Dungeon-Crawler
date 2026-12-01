import type { RadialDirection } from './radialMenu';

/**
 * The keyboard's fixed vocabulary for `InputHandler`: which codes are directions, the steps
 * they take, the keys that never reach the browser, and how held keys resolve to a wedge of
 * the companion wheel. Pure lookups; no listeners and no game state.
 */

function isUpKey(code: string): boolean {
  return code === 'ArrowUp' || code === 'KeyW' || code === 'KeyK' || code === 'Numpad8';
}

function isDownKey(code: string): boolean {
  return code === 'ArrowDown' || code === 'KeyS' || code === 'KeyJ' || code === 'Numpad2';
}

function isLeftKey(code: string): boolean {
  return code === 'ArrowLeft' || code === 'KeyA' || code === 'KeyH' || code === 'Numpad4';
}

function isRightKey(code: string): boolean {
  return code === 'ArrowRight' || code === 'KeyD' || code === 'KeyL' || code === 'Numpad6';
}

function getDirectDiagonal(code: string): RadialDirection | null {
  switch (code) {
    case 'Numpad7': case 'KeyY': return 'NW';
    case 'Numpad9': case 'KeyU': return 'NE';
    case 'Numpad1': case 'KeyB': return 'SW';
    case 'Numpad3': case 'KeyN': return 'SE';
    default: return null;
  }
}

export function resolveRadialDirection(heldKeys: Set<string>, latestCode?: string): RadialDirection | null {
  if (latestCode) {
    const direct = getDirectDiagonal(latestCode);
    if (direct) return direct;
  }
  for (const k of heldKeys) {
    const direct = getDirectDiagonal(k);
    if (direct) return direct;
  }

  let hasUp = false;
  let hasDown = false;
  let hasLeft = false;
  let hasRight = false;

  for (const k of heldKeys) {
    if (isUpKey(k)) hasUp = true;
    if (isDownKey(k)) hasDown = true;
    if (isLeftKey(k)) hasLeft = true;
    if (isRightKey(k)) hasRight = true;
  }

  let vertical: 'up' | 'down' | null = null;
  if (hasUp && hasDown) {
    if (latestCode && isUpKey(latestCode)) vertical = 'up';
    else if (latestCode && isDownKey(latestCode)) vertical = 'down';
    else vertical = null;
  } else if (hasUp) {
    vertical = 'up';
  } else if (hasDown) {
    vertical = 'down';
  }

  let horizontal: 'left' | 'right' | null = null;
  if (hasLeft && hasRight) {
    if (latestCode && isLeftKey(latestCode)) horizontal = 'left';
    else if (latestCode && isRightKey(latestCode)) horizontal = 'right';
    else horizontal = null;
  } else if (hasLeft) {
    horizontal = 'left';
  } else if (hasRight) {
    horizontal = 'right';
  }

  if (vertical === 'up' && horizontal === 'right') return 'NE';
  if (vertical === 'up' && horizontal === 'left') return 'NW';
  if (vertical === 'down' && horizontal === 'right') return 'SE';
  if (vertical === 'down' && horizontal === 'left') return 'SW';
  if (vertical === 'up') return 'N';
  if (vertical === 'down') return 'S';
  if (horizontal === 'right') return 'E';
  if (horizontal === 'left') return 'W';

  return null;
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
export const LOOK_CURSOR_STEPS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowUp: [0, -1],
  KeyW: [0, -1],
  KeyK: [0, -1],
  Numpad8: [0, -1],
  ArrowDown: [0, 1],
  KeyS: [0, 1],
  KeyJ: [0, 1],
  Numpad2: [0, 1],
  ArrowLeft: [-1, 0],
  KeyA: [-1, 0],
  KeyH: [-1, 0],
  Numpad4: [-1, 0],
  ArrowRight: [1, 0],
  KeyD: [1, 0],
  Numpad6: [1, 0],
  Numpad7: [-1, -1],
  KeyY: [-1, -1],
  Numpad9: [1, -1],
  KeyU: [1, -1],
  Numpad1: [-1, 1],
  KeyB: [-1, 1],
  Numpad3: [1, 1],
  KeyN: [1, 1],
};
