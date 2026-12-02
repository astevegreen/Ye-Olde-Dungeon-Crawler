/** How far each arrow key moves the cursor: a cell (1) or a row (2, signed by direction). */
const ARROW_STEPS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -2, ArrowDown: 2 };

/** The arrow key's step code, or undefined when `code` is not an arrow. */
export function arrowStep(code: string): number | undefined {
  return ARROW_STEPS[code];
}

/**
 * Where an arrow moves the cursor in a panel of `count` positions: one position for
 * Left/Right, one row of `rowStep` for Up/Down. A row step off the grid's edge lands on the
 * last cell when it moves down into a shorter last row, and stays put otherwise.
 */
export function stepFocusIndex(current: number, arrow: number, count: number, rowStep: number): number {
  const isRow = Math.abs(arrow) === 2;
  let next = current + (isRow ? Math.sign(arrow) * rowStep : arrow);
  if (isRow && (next < 0 || next >= count)) {
    next = arrow > 0 && Math.floor(current / rowStep) < Math.floor((count - 1) / rowStep) ? count - 1 : current;
  }
  return Math.max(0, Math.min(count - 1, next));
}

const SPLIT_KEY_DELTAS: Record<string, number> = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1, PageDown: -10, PageUp: 10 };

/** The split dialog's amount after a key, kept within 1..max; the same amount for a key it ignores. */
export function splitAmountAfterKey(code: string, amount: number, max: number): number {
  const delta = SPLIT_KEY_DELTAS[code];
  if (delta === undefined) return amount;
  return delta < 0 ? Math.max(1, amount + delta) : Math.min(max, amount + delta);
}
