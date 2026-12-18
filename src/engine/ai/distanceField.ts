import type { GameMap } from '../grid/map';
import type { Position } from '../types';
import { isOpenableDoor, isRevealedTrap } from './pathfinding';

/**
 * Walking distances to one goal over a whole floor, for awake monsters beyond the pursuit
 * radius. One breadth-first pass serves every such monster headed to that goal that turn (the
 * hero, or the tile where an alarm rang), so a far monster's step is a neighbour lookup rather
 * than a path search of its own: per-actor work stays bounded (ARCHITECTURE.md §6) even when an
 * alarm wakes the whole floor. Terrain only: closed doors count as open (monsters open them) and
 * entities are ignored, so a crowd doesn't hide the way. A locked door and a trap the hero has
 * revealed (`isRevealedTrap`) are walls.
 */
interface CachedFields {
  turn: number;
  /** `GameMap.terrainVersion` when built: a wall raised or a door opened mid-turn rebuilds it. */
  terrainVersion: number;
  byGoal: Map<number, Int32Array>;
}

const UNREACHED = -1;
/** Distinct goals kept per turn; past that a field is computed and not kept. */
const MAX_FIELDS_PER_TURN = 8;
const fields = new WeakMap<GameMap, CachedFields>();

const DIRECTIONS = [
  [0, -1], [0, 1], [-1, 0], [1, 0],
  [-1, -1], [1, -1], [-1, 1], [1, 1],
] as const;

function walkable(map: GameMap, x: number, y: number): boolean {
  const tile = map.getTile(x, y);
  if (!tile || isRevealedTrap(map, x, y)) return false;
  return Boolean((tile.walkable ?? tile.passable) || isOpenableDoor(tile));
}

/** Diagonal moves may not squeeze between two blocked orthogonals (as `findPath`). */
function diagonalOpen(map: GameMap, x: number, y: number, dx: number, dy: number): boolean {
  if (dx === 0 || dy === 0) return true;
  const horiz = map.getTile(x + dx, y);
  const vert = map.getTile(x, y + dy);
  return Boolean((horiz && (horiz.walkable ?? horiz.passable)) || (vert && (vert.walkable ?? vert.passable)));
}

function fieldFor(map: GameMap, goal: Position, turn: number): Int32Array {
  let cached = fields.get(map);
  if (!cached || cached.turn !== turn || cached.terrainVersion !== map.terrainVersion) {
    cached = { turn, terrainVersion: map.terrainVersion, byGoal: new Map() };
    fields.set(map, cached);
  }
  const goalKey = goal.y * map.width + goal.x;
  const known = cached.byGoal.get(goalKey);
  if (known) return known;
  const { width, height } = map;
  const distances = new Int32Array(width * height).fill(UNREACHED);
  const queue = new Int32Array(width * height);
  let head = 0;
  let tail = 0;
  distances[goal.y * width + goal.x] = 0;
  queue[tail++] = goal.y * width + goal.x;
  while (head < tail) {
    const cell = queue[head++];
    const x = cell % width;
    const y = (cell - x) / width;
    for (const [dx, dy] of DIRECTIONS) {
      const nx = x + dx;
      const ny = y + dy;
      if (!map.inBounds(nx, ny)) continue;
      const next = ny * width + nx;
      if (distances[next] !== UNREACHED || !walkable(map, nx, ny) || !diagonalOpen(map, x, y, dx, dy)) continue;
      distances[next] = distances[cell] + 1;
      queue[tail++] = next;
    }
  }
  if (cached.byGoal.size < MAX_FIELDS_PER_TURN) cached.byGoal.set(goalKey, distances);
  return distances;
}

/**
 * The floor's way from `from` toward `goal`, up to `maxSteps` tiles, by terrain alone: each step
 * the neighbour nearest the goal by walking distance, creatures and all. Ends at the goal, or
 * where no neighbour is nearer.
 */
export function fieldRoute(map: GameMap, from: Position, goal: Position, turn: number, maxSteps: number): Position[] {
  const distances = fieldFor(map, goal, turn);
  const route: Position[] = [];
  let at = from;
  while (route.length < maxSteps) {
    let best: Position | null = null;
    let bestDistance = distances[at.y * map.width + at.x];
    if (bestDistance === UNREACHED || bestDistance === 0) break;
    for (const [dx, dy] of DIRECTIONS) {
      const nx = at.x + dx;
      const ny = at.y + dy;
      if (!map.inBounds(nx, ny)) continue;
      const d = distances[ny * map.width + nx];
      if (d === UNREACHED || d >= bestDistance || !diagonalOpen(map, at.x, at.y, dx, dy)) continue;
      best = { x: nx, y: ny };
      bestDistance = d;
    }
    if (!best) break;
    route.push(best);
    at = best;
  }
  return route;
}

/**
 * The free neighbouring tile that brings `from` closest to `goal` by walking distance, or null
 * when no free neighbour is closer (blocked in, or no way there).
 */
export function stepAlongDistanceField(map: GameMap, from: Position, goal: Position, turn: number): Position | null {
  const distances = fieldFor(map, goal, turn);
  const here = distances[from.y * map.width + from.x];
  let best: Position | null = null;
  let bestDistance = here === UNREACHED ? Number.MAX_SAFE_INTEGER : here;
  for (const [dx, dy] of DIRECTIONS) {
    const nx = from.x + dx;
    const ny = from.y + dy;
    if (!map.inBounds(nx, ny)) continue;
    const d = distances[ny * map.width + nx];
    if (d === UNREACHED || d >= bestDistance) continue;
    if (!diagonalOpen(map, from.x, from.y, dx, dy)) continue;
    if (map.getEntityAt(nx, ny) && !(nx === goal.x && ny === goal.y)) continue;
    best = { x: nx, y: ny };
    bestDistance = d;
  }
  return best;
}
