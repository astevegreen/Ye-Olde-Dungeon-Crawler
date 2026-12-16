import { expect } from 'vitest';

/** The keys that press a focused dialog button: `[event.code, event.key]`. */
export const KEYS = [
  ['Enter', 'Enter'],
  ['Space', ' '],
  ['NumpadEnter', 'Enter'],
] as const;

/** Finders and key senders for dialog tests, reading the document as the test installs it. */
export function dialogKeyTools(getDoc: () => Document) {
  return {
    /** The element for `selector`, which must exist. */
    button(selector: string): HTMLElement {
      const found = getDoc().querySelector<HTMLElement>(selector);
      expect(found, selector).not.toBeNull();
      return found!;
    },
    /** Sends one key down to whatever has focus, as the browser does. */
    keydown([code, key]: readonly [string, string], repeat = false): KeyboardEvent {
      const doc = getDoc();
      const e = new KeyboardEvent('keydown', { code, key, repeat, bubbles: true, cancelable: true });
      (doc.activeElement ?? doc.body).dispatchEvent(e);
      return e;
    },
  };
}
