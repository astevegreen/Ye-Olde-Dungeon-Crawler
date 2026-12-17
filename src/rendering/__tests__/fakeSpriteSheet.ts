import { vi } from 'vitest';

/**
 * A fake canvas for tests that build a `CanvasRenderer` (or draw an icon) without a browser.
 * The renderer bakes its sprite sheet through `document.createElement('canvas')`, so a test
 * installs this as the document's canvas factory (`installFakeCanvasDocument`) and also hands
 * one to the renderer. Its 2D context answers every call: unknown methods are `vi.fn()`,
 * gradient and pattern factories return a stub, `measureText` is 10 wide.
 */
export interface FakeCanvasOptions {
  /** Backing size of the canvas (default 800 x 600). */
  width?: number;
  height?: number;
  /** What `getBoundingClientRect` reports (default: the backing width, 600 high). */
  rectWidth?: number;
  rectHeight?: number;
  /** `createImageData(w, h)` returns w*h*4 bytes instead of 4 (default false). */
  sizedImageData?: boolean;
  /** Report `isConnected: true`, as a canvas on the page does. */
  connected?: boolean;
  /** Called for each `fillText`, with the context's `font` at that moment. */
  onFillText?: (text: string, font: string) => void;
  /** Called for each `fillRect` / `strokeRect`, with the matching fill or stroke style. */
  onRect?: (op: 'fillRect' | 'strokeRect', style: unknown, x: number, y: number) => void;
}

export function createFakeCanvas(options: FakeCanvasOptions = {}): HTMLCanvasElement {
  const { width = 800, height = 600, rectWidth = width, rectHeight = 600, sizedImageData = false, connected = false, onFillText, onRect } = options;
  const state: Record<string, unknown> = { font: '', fillStyle: '', strokeStyle: '' };
  const ctx = new Proxy(state, {
    get: (target, prop: string) => {
      if (prop === 'fillText' && onFillText) return (text: string) => onFillText(text, String(target.font));
      if ((prop === 'fillRect' || prop === 'strokeRect') && onRect) {
        return (x: number, y: number) => onRect(prop, prop === 'fillRect' ? target.fillStyle : target.strokeStyle, x, y);
      }
      if (prop === 'measureText') return () => ({ width: 10 });
      if (prop === 'getImageData') return () => ({ data: new Uint8ClampedArray(4) });
      if (prop === 'createImageData') {
        return (w?: number, h?: number) => ({ data: new Uint8ClampedArray(sizedImageData && w && h ? w * h * 4 : 4) });
      }
      if (prop.startsWith('create')) return () => ({ addColorStop: () => {} });
      return prop in target ? target[prop] : vi.fn();
    },
    set: (target, prop: string, value) => ((target[prop] = value), true),
  });
  return {
    getContext: () => ctx,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    getBoundingClientRect: () => ({ left: 0, top: 0, width: rectWidth, height: rectHeight }),
    width,
    height,
    style: {},
    ...(connected ? { isConnected: true } : {}),
  } as unknown as HTMLCanvasElement;
}

/** Make `document.createElement` hand out fresh fake canvases; pair with `vi.unstubAllGlobals()`. */
export function installFakeCanvasDocument(make: () => HTMLCanvasElement): void {
  vi.stubGlobal('document', { createElement: make });
}
