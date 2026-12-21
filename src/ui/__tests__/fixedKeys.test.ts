import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { flattenFixedKeys, isConditionalKey, isFixedKey } from '../settings/fixedKeys';
import { ACTION_METADATA, HARD_WIRED_KEYS, isHardWiredChord, SETTINGS_STORAGE_KEY, SettingsManager, hardWiredConflict } from '../settings/settingsManager';
import { InputHandler } from '../../rendering/input-handler';
import { ClimbStairsAction, GameEngine, PickUpAction, QuickLootAction, GameMap, MemoryStorage, Player, TILES, WaitAction } from '../../engine';

// MNT-2: Settings' list of fixed keys is the table InputHandler reads, so a key the handler
// answers first cannot be missing from it.

/**
 * The raw key literals InputHandler may still hold, with how many places and why each is not a
 * fixed key. A new branch on any of them raises its count and fails the scan below.
 */
const OWN_LITERALS: Readonly<Record<string, { count: number; why: string }>> = {
  Escape: { count: 3, why: 'closes the window that owns the keyboard: a text field, the wheel, the door prompt' },
  KeyK: { count: 1, why: 'Ctrl/Cmd+K, a modifier chord, which Settings cannot bind' },
  Slash: { count: 3, why: 'Shift+Slash is the palette; the bare Help key judges both' },
  Space: { count: 2, why: 'dialog and map-viewer button presses; a window owns it while one is open' },
  Enter: { count: 3, why: 'the same, and the first-time hint, which it closes while one shows; as the stairs it is the table\'s conditional key, read through isConditionalKey' },
  NumpadEnter: { count: 3, why: 'the same as Enter' },
  '.has(code)': { count: 2, why: 'MOVEMENT_KEYS: the keys that must not scroll the page' },
};

describe('the fixed-key table', () => {
  it('leaves InputHandler no key literal that the table does not own (MNT-2)', () => {
    const source = readFileSync(join(__dirname, '..', '..', 'rendering', 'input-handler.ts'), 'utf8');
    const found = [
      ...[...source.matchAll(/\b(?:code|key)\s*[!=]==?\s*['"]([^'"]+)['"]/g)].map((m) => m[1]),
      ...[...source.matchAll(/\bcase\s+['"]((?:Key|Digit|Numpad|Arrow|F\d|Enter|Escape|Space|Slash|Comma|Period|Backquote)\w*)['"]/g)].map((m) => m[1]),
      ...[...source.matchAll(/startsWith\(['"](?:Key|Digit|Numpad|Arrow)/g)].map((m) => m[0]),
      ...[...source.matchAll(/\.(?:has|includes)\(code\)/g)].map((m) => m[0]),
    ];
    const counts: Record<string, number> = {};
    for (const literal of found) counts[literal] = (counts[literal] ?? 0) + 1;
    const allowed = Object.fromEntries(Object.entries(OWN_LITERALS).map(([literal, { count }]) => [literal, count]));
    expect(counts).toEqual(allowed);
  });

  it('refuses every key the table lists, to every action but its owner', () => {
    const flat = flattenFixedKeys();
    expect(Object.keys(flat).length).toBeGreaterThan(20);
    for (const [code, { does, actionId }] of Object.entries(flat)) {
      for (const action of ACTION_METADATA) {
        expect(hardWiredConflict(action.id, code), `${action.id} on ${code}`).toBe(actionId === action.id ? null : does);
      }
    }
  });

  it.each([
    ['Shift+Period', 'climbs stairs'],
    ['Period', null], // Wait's own default, and not Shift+Period's key: only the chord is fixed
  ])('judges %s as the table says', (code, refusal) => {
    expect(hardWiredConflict('search', code)).toBe(refusal);
  });

  it('lets the stairs take Shift+Period, but nothing else', () => {
    expect(hardWiredConflict('stairs', 'Shift+Period')).toBeNull();
    expect(hardWiredConflict('wait', 'Shift+Period')).toBe('climbs stairs');
  });

  // Decision (architect): Enter climbs only on a stair tile, and gives way to a binding there,
  // so binding it leaves no key that doesn't work. Refusing it would take it from players who
  // use it today, so Settings do not.
  it('does not refuse Enter, which is fixed only on stairs and yields to a binding', () => {
    expect(isConditionalKey('stairs', 'Enter')).toBe(true);
    expect(Object.hasOwn(HARD_WIRED_KEYS, 'Enter')).toBe(false);
    expect(hardWiredConflict('wait', 'Enter')).toBeNull();
  });

  it.each([
    ['search', '>', 'climbs stairs'],
    ['search', '~', 'opens Diagnostics'],
    ['stairs', '>', null],
    ['search', 'x', null],
  ])('judges %s typed as "%s" on any key (the German > is Shift+IntlBackslash)', (actionId, key, refusal) => {
    expect(hardWiredConflict(actionId, 'Shift+IntlBackslash', key)).toBe(refusal);
  });

  it('matches a key by code, by Shift chord and by typed character', () => {
    expect(isFixedKey('stairs', { code: 'Period', key: '.', shiftKey: false })).toBe(false);
    expect(isFixedKey('stairs', { code: 'Period', key: '>', shiftKey: true })).toBe(true);
    expect(isFixedKey('stairs', { code: 'IntlBackslash', key: '>', shiftKey: true })).toBe(true);
    expect(isFixedKey('diagnostics', { code: 'Quote', key: '`' })).toBe(true);
    expect(isFixedKey('quickSpell', { code: 'Digit0', key: ')', shiftKey: true })).toBe(true);
    expect(isFixedKey('quickSpell', { code: 'Numpad1', key: '1' })).toBe(false);
  });
});

describe('Quick-Loot owns Shift+G and Shift+Comma', () => {
  it.each(['Shift+KeyG', 'Shift+Comma'])('%s is refused to Pick Up and to every action but Quick-Loot', (code) => {
    expect(hardWiredConflict('quick_loot', code)).toBeNull();
    for (const action of ACTION_METADATA.filter((a) => a.id !== 'quick_loot')) {
      expect(hardWiredConflict(action.id, code), action.id).toBe('quick-loots');
    }
    expect(isHardWiredChord(code)).toBe(true); // named whole: the key screen leaves out "(Shift or not)"
  });
});

describe('InputHandler and the fixed stairs keys', () => {
  function setup(saved?: unknown, standOnStairs = true) {
    const storage = new MemoryStorage();
    if (saved) storage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify({ keybinds: saved }));
    const settings = new SettingsManager(storage);
    const map = new GameMap(10, 10, TILES.FLOOR);
    if (standOnStairs) map.setTile(5, 5, TILES.STAIRS_DOWN);
    const engine = new GameEngine({ map, player: new Player({ position: { x: 5, y: 5 } }) });
    const handled = vi.spyOn(engine, 'handlePlayerAction');
    const input = new InputHandler(engine, vi.fn(), vi.fn(), undefined, undefined, undefined, undefined, undefined, undefined, undefined, settings);
    input.enabled = true;
    const press = (code: string, key = code, shiftKey = false) =>
      input.handleKeyDown({ code, key, shiftKey, repeat: false, preventDefault: vi.fn(), stopPropagation: vi.fn() } as unknown as KeyboardEvent);
    return { press, handled, input, settings };
  }

  it.each([
    ['KeyG', false, PickUpAction],
    ['Comma', false, PickUpAction],
    ['KeyG', true, QuickLootAction],
    ['Comma', true, QuickLootAction],
  ])('%s (Shift %s) does what its row says in play', (code, shift, expected) => {
    const { press, handled, input } = setup();
    press(code, code, shift);
    expect(handled.mock.calls.at(-1)?.[0]).toBeInstanceOf(expected);
    input.destroy();
  });

  // An action that owns a fixed bare key may be given its Shift chord. In play, the chord must
  // do what the bare key does, or the binding Settings accepted never fires (Shift+G once
  // quick-looted instead of picking up). Compared by what the handler does, per owner.
  const ownedChords = Object.entries(flattenFixedKeys()).flatMap(([code, { actionId }]) =>
    actionId && !code.startsWith('Shift+') && hardWiredConflict(actionId, `Shift+${code}`) === null ? [[actionId, code]] : []
  );

  it.each(ownedChords)('%s given Shift+%s does what the bare key does', (actionId, code) => {
    const signature = (h: ReturnType<typeof setup>, shift: boolean) => {
      const returned = h.press(code, code, shift);
      return { returned, actions: h.handled.mock.calls.map((c) => (c[0] as object).constructor.name) };
    };
    const bare = setup();
    const expected = signature(bare, false);
    bare.input.destroy();
    const chord = setup(undefined, false);
    chord.settings.bindKey(actionId, `Shift+${code}`);
    expect(signature(chord, true)).toEqual(expected);
    chord.input.destroy();
  });

  it('Enter climbs on a stair tile as it does today', () => {
    const { press, handled, input } = setup();
    press('Enter');
    expect(handled.mock.calls.at(-1)?.[0]).toBeInstanceOf(ClimbStairsAction);
    input.destroy();
  });

  it('Enter given to Wait waits on a stair tile, as bound', () => {
    const { press, handled, input, settings } = setup();
    settings.bindKey('wait', 'Enter');
    press('Enter');
    expect(handled.mock.calls.at(-1)?.[0]).toBeInstanceOf(WaitAction);
    input.destroy();
  });

  // The same lookup as every other: the Shift chord first, then the bare key.
  it('Shift+Enter given to Wait waits on a stair tile, though Enter keeps the stairs', () => {
    const { press, handled, input, settings } = setup();
    settings.bindKey('wait', 'Shift+Enter');
    press('Enter', 'Enter', true);
    expect(handled.mock.calls.at(-1)?.[0]).toBeInstanceOf(WaitAction);
    press('Enter');
    expect(handled.mock.calls.at(-1)?.[0]).toBeInstanceOf(ClimbStairsAction);
    input.destroy();
  });

  it('Enter with no binding at all still climbs on a stair tile', () => {
    const { press, handled, input, settings } = setup();
    settings.unbindKey('Enter');
    press('Enter');
    expect(handled.mock.calls.at(-1)?.[0]).toBeInstanceOf(ClimbStairsAction);
    input.destroy();
  });

  // A binding saved before Shift+Period was listed: it loads as saved (no error, nothing
  // dropped, Wait keeps its other keys), and the key climbs the stairs, as it always did.
  it('loads a saved Shift+Period binding without loss, and the key still climbs', () => {
    const { press, handled, input, settings } = setup({ wait: ['Space', 'Shift+Period'] }, false);
    expect(settings.getCodesForAction('wait')).toEqual(['Space', 'Shift+Period']);
    expect(() => press('Period', '>', true)).not.toThrow();
    expect(handled.mock.calls.at(-1)?.[0]).toBeInstanceOf(ClimbStairsAction);
    input.destroy();
  });
});
