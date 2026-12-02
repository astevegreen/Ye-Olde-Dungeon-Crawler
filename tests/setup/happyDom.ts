/**
 * A real DOM for UI tests that need one (`happy-dom`, a dev-only package), in place of a hand-built
 * stand-in for `document`. Vitest runs in `node`, so a test that renders a dialog calls `installDom()`
 * in `beforeEach` and `removeDom()` in `afterEach`:
 *
 *   beforeEach(() => { doc = installDom(); });
 *   afterEach(() => { removeDom(); });
 *
 * The globals it puts in place are the ones UI code reaches by bare name; `vi.unstubAllGlobals()`
 * (called by `removeDom`) puts back whatever was there, so a file leaves the worker as it found it
 * (tests/setup/sharedState.ts: the workers share one module graph).
 */
import { vi } from 'vitest';
import { Window } from 'happy-dom';

const GLOBALS = [
  'window',
  'document',
  'navigator',
  'Node',
  'Element',
  'HTMLElement',
  'HTMLInputElement',
  'HTMLButtonElement',
  'HTMLTextAreaElement',
  'HTMLSelectElement',
  'HTMLCanvasElement',
  'Event',
  'KeyboardEvent',
  'MouseEvent',
  'CustomEvent',
  'DocumentFragment',
  'getComputedStyle',
  'requestAnimationFrame',
  'cancelAnimationFrame',
] as const;

let current: Window | null = null;

/** Builds a fresh page and makes it the global `document` (and `window` and the DOM classes). */
export function installDom(): Document {
  removeDom();
  const win = new Window({ url: 'http://localhost/' });
  const source = win as unknown as Record<string, unknown>;
  for (const name of GLOBALS) {
    const value = source[name];
    if (value !== undefined) vi.stubGlobal(name, typeof value === 'function' && !/^[A-Z]/.test(name) ? (value as (...a: unknown[]) => unknown).bind(win) : value);
  }
  vi.stubGlobal('window', win);
  vi.stubGlobal('document', win.document);
  // happy-dom does no layout: `getClientRects` answers one rect even under `display: none`, which code
  // that asks "is it shown?" (the modal stack) reads. Here a hidden element or one under a hidden
  // ancestor answers none, as a browser's does. `restoreMocks` puts the original back after the test.
  const proto = win.Element.prototype as unknown as { getClientRects(this: unknown): unknown };
  const rects = proto.getClientRects;
  vi.spyOn(proto, 'getClientRects').mockImplementation(function (this: unknown) {
    for (let e = this as HTMLElement | null; e; e = e.parentElement) {
      if (e.style.display === 'none') return [];
    }
    return rects.call(this);
  });
  current = win;
  return win.document as unknown as Document;
}

/** Closes the page and puts back the globals `installDom` replaced. */
export function removeDom(): void {
  if (!current) return;
  vi.unstubAllGlobals();
  void current.happyDOM.close();
  current = null;
}
