import type { Position, TileDefinition } from '../types';
import type { GameMap } from '../grid/map';
import type { FovManager } from '../fov/fov-manager';
import type { GameEngine } from '../engine';
import { isPrologueRunning } from '../quest/prologue';

export interface SpawnSiteRules {
  /** Where the hero is (or arrives): sites must be reachable from here and not too near it. */
  anchor: Position;
  /** The least straight-line distance from the anchor. */
  minDistance: number;
  /** When given, a site must be out of this view (a wanderer is never seen arriving). */
  hiddenFrom?: FovManager;
}

/**
 * The one rule for where a monster may be put, at generation and at run time alike:
 * population, wanderers, revisit catch-up and the cleared-floor respawn (R-ai-5, -7, -16).
 * A site is passable and empty, not a staircase, out of the anchor's clear radius, and
 * reachable from the anchor without a secret door. That last test keeps monsters out of
 * secret caches (since R-ai-4 the only cells a secret door hides) and out of sealed vault
 * cages, where one could never path out. Reach is walked once per filter.
 */
export class SpawnSiteFilter {
  private readonly reach: Uint8Array;

  constructor(
    private readonly map: GameMap,
    private readonly rules: SpawnSiteRules
  ) {
    this.reach = walkFrom(map, [rules.anchor], (x, y) => isOpenGround(map.getTile(x, y)));
  }

  /** Whether the hero can walk from the anchor to (x, y) without a secret door. */
  public reaches(x: number, y: number): boolean {
    const { map } = this;
    return x >= 0 && y >= 0 && x < map.width && y < map.height && this.reach[y * map.width + x] === 1;
  }

  public allows(x: number, y: number): boolean {
    const { map, rules } = this;
    if (!this.reaches(x, y)) return false;
    if (!map.isPassable(x, y) || map.getEntityAt(x, y)) return false;
    const type = map.getTile(x, y)?.type;
    if (type === 'stairs_up' || type === 'stairs_down') return false;
    if (Math.hypot(x - rules.anchor.x, y - rules.anchor.y) < rules.minDistance) return false;
    if (rules.hiddenFrom?.isVisible(x, y)) return false;
    return true;
  }

  /** Every allowed site, scanned with a stride (2 is plenty for picking a few). */
  public sites(stride = 1): Position[] {
    const out: Position[] = [];
    for (let y = 1; y < this.map.height - 1; y += stride) {
      for (let x = 1; x < this.map.width - 1; x += stride) if (this.allows(x, y)) out.push({ x, y });
    }
    return out;
  }
}

/**
 * Where a staircase can be walked to, so where a blink, swap or fling may set the hero down:
 * never a sealed vault cage or a rock in a chasm. The walk starts at the stairs, not at the hero,
 * so one already cut off can still blink out. Every door counts as open (locked and secret ones
 * too) unless `doorsBarred` (`StairsReach.forHero`), and a temporary wall as the floor it will give
 * back. A floor with no staircase is all in reach.
 */
export class StairsReach {
  private readonly reach: Uint8Array | null;

  /** The reach on the hero's floor: a prologue that bars the doors (`PrologueDefinition.barsDoors`) shuts them while it runs. */
  public static forHero(engine: GameEngine): StairsReach {
    const prologue = engine.manifest?.prologue;
    const barred = !!prologue?.barsDoors && engine.currentFloor === 0 && isPrologueRunning(engine.worldState, prologue);
    return new StairsReach(engine.map, barred);
  }

  constructor(private readonly map: GameMap, doorsBarred = false) {
    const lasting = (x: number, y: number) => map.tempWalls.underAt(x, y) ?? map.getTile(x, y);
    const stairs: Position[] = [];
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        const type = lasting(x, y)?.type;
        if (type === 'stairs_up' || type === 'stairs_down') stairs.push({ x, y });
      }
    }
    const crosses = (x: number, y: number) => {
      const tile = lasting(x, y);
      if (doorsBarred && isDoor(tile)) return false;
      return isOpenGround(tile) || tile?.type === 'secret_door';
    };
    this.reach = stairs.length > 0 ? walkFrom(map, stairs, crosses) : null;
  }

  public reaches(x: number, y: number): boolean {
    return !this.reach || (this.map.inBounds(x, y) && this.reach[y * this.map.width + x] === 1);
  }

  /** Whether going from `from` to `to` would cut the hero off from the stairs, when they aren't already. */
  public strands(from: Position, to: Position): boolean {
    return !this.reaches(to.x, to.y) && this.reaches(from.x, from.y);
  }

  /** The random landings open to a hero at `from`: those with a way to the stairs, or all of them when a hero already cut off has none such. */
  public landingsWithWayOut(from: Position, landings: Position[]): Position[] {
    const safe = landings.filter((p) => this.reaches(p.x, p.y));
    return safe.length === 0 && !this.reaches(from.x, from.y) ? landings : safe;
  }
}

/**
 * Whether something standing at (x, y) is in the way: the cells it can be entered from are not
 * joined through the eight around it, so it fills a one-tile passage or a doorway's mouth.
 */
export function standsInTheWay(map: GameMap, x: number, y: number): boolean {
  const around = (px: number, py: number) => Math.max(Math.abs(px - x), Math.abs(py - y)) === 1;
  const open = (px: number, py: number) => isOpenGround(map.getTile(px, py)) || map.getTile(px, py)?.type === 'secret_door';
  const entries = DIR4.map(([dx, dy]) => ({ x: x + dx, y: y + dy })).filter((p) => open(p.x, p.y));
  if (entries.length < 2) return false;
  const joined = walkFrom(map, [entries[0]], (px, py) => around(px, py) && open(px, py));
  return entries.some((p) => joined[p.y * map.width + p.x] === 0);
}

/** Any door, open, shut or secret. */
function isDoor(tile: TileDefinition | null): boolean {
  return !!tile && (!!tile.isDoor || !!tile.isOpenDoor || !!tile.isClosedDoor || tile.type === 'door_open' || tile.type === 'door_closed' || tile.type === 'secret_door');
}

/** A tile anyone can cross: walkable, or a door to open (a secret one is rock until found). */
function isOpenGround(tile: TileDefinition | null): boolean {
  return !!tile && (tile.walkable || tile.type === 'door_closed' || tile.type === 'door_open');
}

/** The cell that `fits`, fewest steps on foot from `from` (doors opened on the way); null if none does. */
export function nearestOnFoot(map: GameMap, from: Position, fits: (x: number, y: number) => boolean): Position | null {
  let found: Position | null = null;
  walkFrom(map, [from], (x, y) => isOpenGround(map.getTile(x, y)), (x, y) => {
    if (fits(x, y)) found = { x, y };
    return found !== null;
  });
  return found;
}

/**
 * The cells reached from `starts` by 4-way steps over cells that `crosses` allows, nearest
 * first; the walk ends early at a cell `stopsAt` accepts.
 */
function walkFrom(
  map: GameMap,
  starts: readonly Position[],
  crosses: (x: number, y: number) => boolean,
  stopsAt?: (x: number, y: number) => boolean
): Uint8Array {
  const W = map.width;
  const H = map.height;
  const seen = new Uint8Array(W * H);
  const queue = starts.filter((p) => map.inBounds(p.x, p.y)).map((p) => p.y * W + p.x);
  for (const start of queue) seen[start] = 1;
  for (let k = 0; k < queue.length; k++) {
    const x = queue[k] % W;
    const y = (queue[k] - x) / W;
    if (stopsAt?.(x, y)) break;
    for (const [dx, dy] of DIR4) {
      const nx = x + dx;
      const ny = y + dy;
      if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
      const j = ny * W + nx;
      if (seen[j] || !crosses(nx, ny)) continue;
      seen[j] = 1;
      queue.push(j);
    }
  }
  return seen;
}

const DIR4 = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
] as const;
