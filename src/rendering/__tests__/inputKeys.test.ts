import { describe, it, expect } from 'vitest';
import { LOOK_CURSOR_STEPS, isTextEntryTarget, resolveRadialDirection } from '../inputKeys';

describe('inputKeys', () => {
  it('the Look cursor steps by arrows, WASD, vi keys and the numpad, diagonals included', () => {
    expect(LOOK_CURSOR_STEPS.ArrowUp).toEqual([0, -1]);
    expect(LOOK_CURSOR_STEPS.KeyH).toEqual([-1, 0]);
    expect(LOOK_CURSOR_STEPS.Numpad3).toEqual([1, 1]);
    expect(LOOK_CURSOR_STEPS.KeyY).toEqual([-1, -1]);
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
