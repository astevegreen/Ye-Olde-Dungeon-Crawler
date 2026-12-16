import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { FIXED_KEYS, flattenFixedKeys, isConditionalKey, isFixedKey } from '../settings/fixedKeys';
import { ACTION_METADATA, HARD_WIRED_KEYS, SETTINGS_STORAGE_KEY, SettingsManager, hardWiredConflict } from '../settings/settingsManager';
import { InputHandler } from '../../rendering/input-handler';
import { ClimbStairsAction, GameEngine, GameMap, MemoryStorage, Player, TILES, WaitAction } from '../../engine';

// MNT-2: Settings' list of fixed keys is the table InputHandler reads, so a key the handler
// answers first cannot be missing from it.

/** The key and code literals InputHandler may still compare, each with why it is not a fixed key. */
const OWN_LITERALS: Readonly<Record<string, string>> = {
  Escape: 'closes the window that owns the keyboard: a text field, the wheel, the door prompt',
  KeyK: 'Ctrl/Cmd+K, a modifier chord, which Settings cannot bind',
  Slash: 'Shift+Slash is the palette; the bare Help key judges both',
  Space: 'dialog and map-viewer button presses; a window owns it while one is open',
  Enter: 'the same, and the stairs when standing on them (conditional in the table)',
  NumpadEnter: 'the same as Enter',
};

describe('the fixed-key table', () => {
  it('leaves InputHandler no key literal that the table does not own (MNT-2)', () => {
    const source = readFileSync(join(__dirname, '..', '..', 'rendering', 'input-handler.ts'), 'utf8');
    const literals = new Set([...source.matchAll(/\b(?:code|key)\s*===?\s*'([^']+)'/g)].map((m) => m[1]));
    expect([...literals].filter((l) => !Object.hasOwn(OWN_LITERALS, l)).sort()).toEqual([]);
  });

  it('refuses every key the table lists, to every action but its owner', () => {
    const free = ACTION_METADATA.filter((a) => !Object.hasOwn(FIXED_KEYS, a.id));
    const flat = flattenFixedKeys();
    expect(Object.keys(flat).length).toBeGreaterThan(20);
    for (const [code, { does, actionId }] of Object.entries(flat)) {
      for (const action of free) {
        // An action's own default chords may be put back (R-ui-8): not these codes.
        if (action.defaultCodes.includes(code)) continue;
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

  it('matches a key by code, by Shift chord and by typed character', () => {
    expect(isFixedKey('stairs', { code: 'Period', key: '.', shiftKey: false })).toBe(false);
    expect(isFixedKey('stairs', { code: 'Period', key: '>', shiftKey: true })).toBe(true);
    expect(isFixedKey('stairs', { code: 'IntlBackslash', key: '>', shiftKey: true })).toBe(true);
    expect(isFixedKey('diagnostics', { code: 'Quote', key: '`' })).toBe(true);
    expect(isFixedKey('quickSpell', { code: 'Digit0', key: ')', shiftKey: true })).toBe(true);
    expect(isFixedKey('quickSpell', { code: 'Numpad1', key: '1' })).toBe(false);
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
