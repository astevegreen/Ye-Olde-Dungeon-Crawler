type Point = { x: number; y: number };

/**
 * How far past a tile's edge, in tiles, the pointer must go to have crossed it: a hand resting on
 * the line between two tiles would otherwise step the hero to and fro.
 */
const PAST_THE_EDGE = 0.15;

/**
 * The spaces a pointer crosses as it drags the hero. They are the tiles of the grid as it lies on
 * the screen, which stays put while the camera follows the hero (it moves by whole tiles), so only
 * the pointer's own travel counts: held still, it never steps, wherever the hero went under it.
 */
export class HeroDrag {
  private readonly start: Point;
  private tile: Point;

  /** `at` is the pointer on that grid, in tiles; `gridPlace` names where the grid lies on the page. */
  constructor(at: Point, private gridPlace: string) {
    this.start = tileOf(at);
    this.tile = this.start;
  }

  /** The steps, each to one of the eight neighbours, that the pointer took to `at`. */
  public moveTo(at: Point, gridPlace: string): [number, number][] {
    if (gridPlace !== this.gridPlace) {
      // The grid moved, not the pointer.
      this.gridPlace = gridPlace;
      this.tile = tileOf(at);
      return [];
    }
    const from = this.tile;
    const past = (axis: 'x' | 'y') => Math.abs(at[axis] - (from[axis] + 0.5)) > 0.5 + PAST_THE_EDGE;
    if (!past('x') && !past('y')) return [];
    this.tile = tileOf(at);
    const [dx, dy] = [this.tile.x - from.x, this.tile.y - from.y];
    const count = Math.max(Math.abs(dx), Math.abs(dy));
    const along = (d: number, i: number) => Math.round((d * i) / count);
    return Array.from({ length: count }, (_, i): [number, number] => [along(dx, i + 1) - along(dx, i), along(dy, i + 1) - along(dy, i)]);
  }

  /** Whether the pointer is over the tile it was pressed on. */
  public isAtStart(at: Point): boolean {
    const tile = tileOf(at);
    return tile.x === this.start.x && tile.y === this.start.y;
  }
}

const tileOf = (at: Point): Point => ({ x: Math.floor(at.x), y: Math.floor(at.y) });
