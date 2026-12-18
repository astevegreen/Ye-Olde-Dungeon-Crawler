/**
 * The fixed keys: what InputHandler answers before it reads the player's bindings. One table,
 * read by InputHandler to match a key and by Settings to refuse binding it to anything else
 * (`HARD_WIRED_KEYS`, `hardWiredConflict`), so the two cannot drift (MNT-2). A branch added to
 * InputHandler for a fixed key names its row here; `fixedKeys.test.ts` fails on a raw key
 * literal left in the handler.
 *
 * A code is a `KeyboardEvent.code` ("KeyB"); "Shift+Period" is that key with Shift held, and
 * a plain code answers with or without Shift (Settings judge a Shift chord by its bare key).
 * `chars` match the typed character, for a layout that types it on another key.
 *
 * Left out on purpose (Decision (architect), 16 Dec 2026; the reasons are in each test):
 * - Keys a window owns while it is open (the map viewer's Space, a dialog's Enter and Tab,
 *   the Character tab's undo and redo). The window takes them before play does, and out of
 *   the window the key is free, so a binding on it works wherever play reads it.
 * - `conditional` keys, which fix a key only in one situation and leave it to a binding there.
 */
export interface FixedKey {
  /** The key codes, or "Shift+<code>" for a key that answers only with Shift held. */
  readonly codes: readonly string[];
  /** Typed characters that also match, whatever key types them. */
  readonly chars?: readonly string[];
  /** What it does, in the words Settings refuses with ("opens Help"). */
  readonly does: string;
  /** The action that owns the key, which may take it back; absent when none does. */
  readonly actionId?: string | ((code: string) => string);
  /** Codes that act only in one situation, so Settings do not refuse them (see the row). */
  readonly conditional?: readonly string[];
  /** InputHandler reads this row after the stairs row, so a typed `>` on its key climbs. */
  readonly yieldsToTyped?: boolean;
}

export const FIXED_KEYS = {
  menu: { codes: ['Escape'], does: 'opens the menu' },
  help: { codes: ['F1', 'Slash'], does: 'opens Help' },
  diagnostics: { codes: ['F2', 'Backquote'], chars: ['`', '~'], does: 'opens Diagnostics' },
  feedback: { codes: ['F3'], does: 'opens Feedback' },
  bestiary: { codes: ['KeyB'], does: 'opens the Bestiary', actionId: 'compendium' },
  pacts: { codes: ['KeyP'], does: 'opens Pacts', actionId: 'pact' },
  levelPoints: { codes: ['KeyU'], does: 'opens the Character tab' },
  character: { codes: ['KeyE'], does: 'opens the Character tab', actionId: 'character_menu', yieldsToTyped: true },
  inventory: { codes: ['KeyI'], does: 'opens the Inventory', actionId: 'inventory' },
  spellbook: { codes: ['KeyZ'], does: 'opens the Spellbook', actionId: 'cast_spell' },
  look: { codes: ['KeyX', 'KeyL'], does: 'starts Look', actionId: 'inspect' },
  closeDoor: { codes: ['KeyC'], does: 'closes a door', actionId: 'close_door' },
  search: { codes: ['KeyS'], does: 'searches', actionId: 'search' },
  map: { codes: ['KeyM'], does: 'opens the map', actionId: 'map' },
  quit: { codes: ['KeyQ'], does: 'saves and quits' },
  pickup: { codes: ['KeyG', 'Comma'], does: 'picks up', actionId: 'pickup', yieldsToTyped: true },
  // Read before `pickup`: the chord is Quick-Loot's, not a bare G/comma with Shift held.
  quickLoot: { codes: ['Shift+KeyG', 'Shift+Comma'], does: 'quick-loots', actionId: 'quick_loot', yieldsToTyped: true },
  quickSpell: {
    codes: ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5', 'Digit6', 'Digit7', 'Digit8', 'Digit9', 'Digit0'],
    does: 'casts quick spell',
    actionId: (code: string) => `quick_spell_${code.slice('Digit'.length)}`,
  },
  /**
   * `>` and Shift+Period climb the stairs wherever the hero stands. Enter climbs only on a
   * stair tile, and only while Enter is bound to nothing else (InputHandler): a player who
   * gives Enter another action gets that action there too, so Enter is not refused.
   */
  stairs: {
    codes: ['Shift+Period'],
    chars: ['>'],
    does: 'climbs stairs',
    actionId: 'stairs',
    conditional: ['Enter'],
  },
} as const satisfies Record<string, FixedKey>;

export type FixedKeyId = keyof typeof FIXED_KEYS;

/** The parts of a key event the table reads. */
export interface FixedKeyEvent {
  readonly code: string;
  readonly key: string;
  readonly shiftKey?: boolean;
}

/** Whether the key event is one of the row's keys. */
export function isFixedKey(id: FixedKeyId, e: FixedKeyEvent): boolean {
  const row: FixedKey = FIXED_KEYS[id];
  if (row.chars?.includes(e.key)) return true;
  return row.codes.some((code) => (code.startsWith('Shift+') ? !!e.shiftKey && e.code === code.slice('Shift+'.length) : e.code === code));
}

/** Whether the row fixes `code` only in one situation (InputHandler decides which). */
export function isConditionalKey(id: FixedKeyId, code: string): boolean {
  const row: FixedKey = FIXED_KEYS[id];
  return row.conditional?.includes(code) ?? false;
}

/** What typing `char` does, whatever key types it (a German `>` is Shift+IntlBackslash), for the row's keys by character. */
export function fixedKeyForChar(char: string): { does: string; actionId?: string } | undefined {
  const row = Object.values<FixedKey>(FIXED_KEYS).find((r) => r.chars?.includes(char));
  if (!row) return undefined;
  return typeof row.actionId === 'string' ? { does: row.does, actionId: row.actionId } : { does: row.does };
}

/** The codes a typed character is judged ahead of (a Dvorak `>` is Shift on the E key). */
export function codesYieldingToTyped(): ReadonlySet<string> {
  return new Set(Object.values<FixedKey>(FIXED_KEYS).flatMap((row) => (row.yieldsToTyped ? row.codes : [])));
}

/** Every refused code with what it does and the action that owns it; the table, flattened. */
export function flattenFixedKeys(): Record<string, { does: string; actionId?: string }> {
  const flat: Record<string, { does: string; actionId?: string }> = {};
  for (const row of Object.values<FixedKey>(FIXED_KEYS)) {
    for (const code of row.codes) {
      const actionId = typeof row.actionId === 'function' ? row.actionId(code) : row.actionId;
      const does = row.actionId && typeof row.actionId === 'function' ? `${row.does} ${code.slice('Digit'.length)}` : row.does;
      flat[code] = actionId ? { does, actionId } : { does };
    }
  }
  return flat;
}
