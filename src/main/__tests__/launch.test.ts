import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { installDom, removeDom } from '../../../tests/setup/happyDom';

/** A 2D context that accepts every call and answers measureText and the gradients a drawer reads. */
function fakeContext(): CanvasRenderingContext2D {
  const state: Record<string, unknown> = {};
  return new Proxy(state, {
    get(target, prop: string) {
      if (prop in target) return target[prop];
      if (prop === 'measureText') return () => ({ width: 8, actualBoundingBoxAscent: 8, actualBoundingBoxDescent: 2 });
      if (prop === 'canvas') return document.createElement('canvas');
      if (/^create(Linear|Radial|Conic)Gradient$/.test(prop)) return () => ({ addColorStop: () => {} });
      if (prop === 'createPattern') return () => null;
      if (prop === 'getImageData') return () => ({ data: new Uint8ClampedArray(4), width: 1, height: 1 });
      return () => {};
    },
    set(target, prop: string, value) {
      target[prop] = value;
      return true;
    },
  }) as unknown as CanvasRenderingContext2D;
}

describe('main.ts launches under happy-dom', () => {
  beforeEach(() => {
    vi.stubEnv('VITE_THEME', 'cotw');
    // Held, never advanced: the renderer's idle-motion timers must not fire after the page is gone.
    vi.useFakeTimers({ toFake: ['setTimeout'] });
    const doc = installDom();
    const html = readFileSync('index.html', 'utf8');
    doc.documentElement.innerHTML = html;
    for (const script of Array.from(doc.querySelectorAll('script'))) script.remove(); // main.ts is imported below
    for (const canvas of Array.from(doc.querySelectorAll('canvas'))) {
      (canvas as HTMLCanvasElement).getContext = (() => fakeContext()) as never;
    }
  });
  afterEach(() => {
    removeDom();
    vi.resetModules(); // later files re-import what main.ts pulled in, so their mocks apply
    vi.unstubAllEnvs();
    vi.useRealTimers(); // drops the idle-motion timers the renderer left pending
  });

  it('shows the main menu, then starts a run: the engine, the renderer and the input handler are wired', async () => {
    await import('../../main');
    window.dispatchEvent(new Event('DOMContentLoaded'));
    await Promise.resolve();
    expect(document.body.textContent).toMatch(/new game/i);
    const press = (label: RegExp): void => {
      const button = Array.from(document.querySelectorAll('button')).find((b) => label.test(b.textContent ?? ''));
      expect(button, String(label)).toBeTruthy();
      button!.click();
    };
    press(/new game/i);
    press(/create & embark/i);
    const w = window as unknown as Record<string, unknown>;
    // Points left to place are asked about first.
    document.querySelector<HTMLElement>('#confirm-dialog #btn-confirm-ok')?.click();
    expect(w.__cotwEngine).toBeTruthy();
    expect(w.__cotwRenderer).toBeTruthy();
    expect(w.__cotwInputHandler).toBeTruthy();
  }, 60_000);
});
