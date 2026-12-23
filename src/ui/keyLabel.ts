/** The four arrow keys: the code, the thin arrow a hint writes, and the triangle drawn.
 *  Triangles, not arrows: Courier New draws ← and → as dashes (D1-4); any fallback font has these. */
const ARROWS = [
  { code: 'ArrowUp', thin: '↑', glyph: '▲' },
  { code: 'ArrowDown', thin: '↓', glyph: '▼' },
  { code: 'ArrowLeft', thin: '←', glyph: '◀' },
  { code: 'ArrowRight', thin: '→', glyph: '▶' },
] as const;

const THIN_TO_GLYPH: Record<string, string> = Object.fromEntries(ARROWS.map((a) => [a.thin, a.glyph]));

/** A chip's text with a thin arrow swapped for its triangle; any other text is unchanged. */
export function chipGlyph(text: string): string {
  return THIN_TO_GLYPH[text] ?? text;
}

const NAMED: Record<string, string> = {
  Escape: 'Esc',
  Space: 'Space',
  Enter: 'Enter',
  Tab: 'Tab',
  Backspace: '⌫',
  ...Object.fromEntries(ARROWS.map((a) => [a.code, a.glyph])),
  Period: '.',
  Comma: ',',
  Slash: '/',
  Semicolon: ';',
  Quote: "'",
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Backquote: '`',
  Minus: '-',
  Equal: '=',
};

/** Every key bound to an action, spelled out: "Space / Num 5 / Shift+O". */
export function codesLabel(codes: readonly string[]): string {
  return codes.map(keyName).join(' / ');
}

/** A KeyboardEvent code, or a "Shift+" chord of one, as a key chip reads it: "KeyE" -> "E",
 *  "Shift+KeyT" -> "⇧T", "Numpad8" -> "Num 8". For a narrow chip; elsewhere `keyName`. */
export function keyLabel(code: string): string {
  const shift = code.startsWith('Shift+');
  const bare = shift ? code.slice('Shift+'.length) : code;
  let label = NAMED[bare];
  if (!label) {
    if (/^Key[A-Z]$/.test(bare)) label = bare.slice(3);
    else if (/^Digit\d$/.test(bare)) label = bare.slice(5);
    else if (/^Numpad\d$/.test(bare)) label = `Num ${bare.slice(6)}`;
    else label = bare;
  }
  return shift ? `⇧${label}` : label;
}

/** A chip's label written out where there is room: "⇧O" -> "Shift+O", which is not read as a plain O. */
export function spellShift(label: string): string {
  return label.replace(/^⇧/, 'Shift+');
}

/** A key's name in a sentence, a tooltip or a wide list: "Shift+KeyO" -> "Shift+O". */
export function keyName(code: string): string {
  return spellShift(keyLabel(code));
}
