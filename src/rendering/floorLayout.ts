import type { GameMap } from '../engine';

/** Where the floor's tiles lie in a canvas: one block of `cell` pixels each, the whole centered. */
export function floorLayout(canvas: { width: number; height: number }, map: GameMap, maxCell = Infinity): { cell: number; ox: number; oy: number } {
  const cell = Math.max(1, Math.min(maxCell, Math.floor(Math.min(canvas.width / map.width, canvas.height / map.height))));
  return { cell, ox: Math.floor((canvas.width - map.width * cell) / 2), oy: Math.floor((canvas.height - map.height * cell) / 2) };
}

/** The tile drawn at a canvas pixel, or null off the floor. */
export function floorTileAt(
  canvas: { width: number; height: number },
  map: GameMap,
  px: number,
  py: number,
  maxCell?: number
): { x: number; y: number } | null {
  const { cell, ox, oy } = floorLayout(canvas, map, maxCell);
  const at = { x: Math.floor((px - ox) / cell), y: Math.floor((py - oy) / cell) };
  return map.inBounds(at.x, at.y) ? at : null;
}
