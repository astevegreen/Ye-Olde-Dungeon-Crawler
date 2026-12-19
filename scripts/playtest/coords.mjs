// The tester sees a smaller copy of the screen than the game draws, which
// cuts vision tokens roughly by the area ratio; clicks are mapped back.

export const VIEWPORT = { width: 1366, height: 768 };
export const DEFAULT_IMG_WIDTH = 960;
export const MIN_IMG_WIDTH = 320;

/** The size of the image the tester sees: full size when the width is missing, bad or not smaller. */
export function modelViewport(rawWidth, viewport = VIEWPORT) {
  const w = Number(rawWidth ?? DEFAULT_IMG_WIDTH);
  const width = Number.isFinite(w) && w > 0 && w < viewport.width ? Math.round(w) : viewport.width;
  return { width, height: Math.round((width * viewport.height) / viewport.width) };
}

/** Map a point from one screen size to another, rounded and kept on the screen. */
export function scaleClick(x, y, from, to) {
  const clamp = (v, size) => Math.max(0, Math.min(size - 1, Math.round(v)));
  return {
    x: clamp((Number(x) * to.width) / from.width, to.width),
    y: clamp((Number(y) * to.height) / from.height, to.height),
  };
}
