import { describe, it, expect } from 'vitest';
import { LOOK_CURSOR_STEPS, isTextEntryTarget, resolveRadialDirection } from '../inputKeys';

describe('inputKeys', () => {
  it('the Look cursor steps by arrows, WASD, vi keys and the numpad, diagonals included, and nothing else', () => {
    const N = [0, -1], S = [0, 1], W = [-1, 0], E = [1, 0];
    expect(LOOK_CURSOR_STEPS).toEqual({
      ArrowUp: N, KeyW: N, KeyK: N, Numpad8: N,
      ArrowDown: S, KeyS: S, KeyJ: S, Numpad2: S,
      ArrowLeft: W, KeyA: W, KeyH: W, Numpad4: W,
      ArrowRight: E, KeyD: E, Numpad6: E,
      Numpad7: [-1, -1], KeyY: [-1, -1],
      Numpad9: [1, -1], KeyU: [1, -1],
      Numpad1: [-1, 1], KeyB: [-1, 1],
      Numpad3: [1, 1], KeyN: [1, 1],
    });
  });

  it('L is not a Look step: in Look mode it closes the cursor', () => {
    expect(Object.hasOwn(LOOK_CURSOR_STEPS, 'KeyL')).toBe(false);
  });

  it('held keys resolve to a wheel wedge, the latest key breaking a tie', () => {
    expect(resolveRadialDirection(new Set(['ArrowUp', 'ArrowRight']))).toBe('NE');
    expect(resolveRadialDirection(new Set(['ArrowUp', 'ArrowDown']), 'ArrowDown')).toBe('S');
    expect(resolveRadialDirection(new Set(['KeyA']), 'Numpad9')).toBe('NE');
    expect(resolveRadialDirection(new Set())).toBeNull();
  });

  it('text fields and contenteditable count as text entry', () => {
    expect(isTextEntryTarget({ tagName: 'input' } as unknown as EventTarget)).toBe(true);
    expect(isTextEntryTarget({ tagName: 'DIV', isContentEditable: true } as unknown as EventTarget)).toBe(true);
    expect(isTextEntryTarget({ tagName: 'BUTTON' } as unknown as EventTarget)).toBe(false);
    expect(isTextEntryTarget(null)).toBe(false);
  });
});
