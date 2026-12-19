// How a `press` key name becomes keyboard input. Modifier combinations
// ("Shift+G") go to Playwright as one press; two or more ordinary keys joined
// by "+" ("ArrowUp+ArrowRight") are held down together, so the game reads a
// chord rather than two presses in a row.

const MODIFIERS = new Set(['Shift', 'Control', 'Alt', 'Meta']);

/** @returns {{ key: string, held?: undefined } | { held: string[], key?: undefined }} */
export function pressPlan(name) {
  const k = String(name);
  // "+" alone, or a key ending in "+" ("Shift++"), is the plus key itself.
  const parts = k.length > 1 ? k.split(/\+(?!$)/).filter(Boolean) : [k];
  if (parts.length >= 2 && parts.filter((p) => !MODIFIERS.has(p)).length >= 2) return { held: parts };
  return { key: k };
}
