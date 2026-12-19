import { AutoRestManager } from '../engine';
import type { GameEngine, Position } from '../engine';
import type { NavigationController } from './navigation';

/** The eight steps, straight ones first, so a tie between equally near tiles goes the straight way. */
const STEPS: ReadonlyArray<readonly [number, number]> = [
  [0, -1], [1, 0], [0, 1], [-1, 0], [1, -1], [1, 1], [-1, 1], [-1, -1],
];

/** At most this many walks in one explore: a guard against a floor that keeps one corner unseen. */
const MAX_LEGS = 200;

const keyOf = (x: number, y: number): string => `${x},${y}`;

/**
 * Whether the hero may walk across `(x, y)` on the way to new ground: explored, open or a door
 * that opens, no trap known to be there, no one standing on it. The same rules as click-to-walk
 * (`findAStarPath`), so a tile found here is one the walk can reach.
 */
function walkable(engine: GameEngine, x: number, y: number): boolean {
  const { map, fov } = engine;
  if (!map.inBounds(x, y) || !fov.isExplored(x, y)) return false;
  const tile = map.getTile(x, y);
  if (!tile) return false;
  const door = (tile.isClosedDoor || tile.type === 'door_closed') && !tile.locked;
  if (!tile.passable && !door) return false;
  const trap = map.getTrapAt(x, y);
  if (trap && trap.revealed && !trap.disarmed) return false;
  const standing = map.getEntityAt(x, y);
  return !standing || standing === engine.player;
}

/** Whether a tile has unexplored ground beside it. */
function bordersTheUnknown(engine: GameEngine, at: Position): boolean {
  return STEPS.some(([dx, dy]) => engine.map.inBounds(at.x + dx, at.y + dy) && !engine.fov.isExplored(at.x + dx, at.y + dy));
}

/**
 * The nearest tile, by steps from the hero, that the hero can reach and that borders unexplored
 * ground; null when none is left. `skip` holds tiles already walked to whose unknown neighbours
 * stayed unknown, so they are not picked again.
 */
export function nearestFrontier(engine: GameEngine, skip: ReadonlySet<string> = new Set()): Position | null {
  const hero = engine.player;
  const queue: Position[] = [{ x: hero.x, y: hero.y }];
  const seen = new Set([keyOf(hero.x, hero.y)]);
  for (let i = 0; i < queue.length; i++) {
    const at = queue[i];
    if (i > 0 && !skip.has(keyOf(at.x, at.y)) && bordersTheUnknown(engine, at)) return at;
    for (const [dx, dy] of STEPS) {
      const x = at.x + dx;
      const y = at.y + dy;
      if (seen.has(keyOf(x, y)) || !walkable(engine, x, y)) continue;
      // No squeezing diagonally between two walls, as click-to-walk won't.
      if (dx !== 0 && dy !== 0 && !walkable(engine, at.x + dx, at.y) && !walkable(engine, at.x, at.y + dy)) continue;
      seen.add(keyOf(x, y));
      queue.push({ x, y });
    }
  }
  return null;
}

export interface AutoExploreHooks {
  /** After every step, so the HUD redraws as for a key press. */
  onStep?: () => void;
  /** Once, when exploring stops for any reason. */
  onDone?: () => void;
}

/**
 * Auto-explore: walks the hero, through click-to-walk, to the nearest ground not yet seen, then
 * on to the next, until a foe comes into view, nothing reachable is left unseen, or anything
 * that stops a walk (a key, a dialog, damage, a trap spotted ahead) stops it.
 */
export class AutoExplorer {
  private running = false;
  private hooks: AutoExploreHooks = {};
  private reached = new Set<string>();
  private legs = 0;

  constructor(
    private readonly engine: GameEngine,
    private readonly nav: NavigationController
  ) {}

  get active(): boolean {
    return this.running;
  }

  start(hooks: AutoExploreHooks = {}): void {
    if (this.running) this.stop();
    if (this.engine.isPaused || !this.engine.player.isAlive()) return;
    this.hooks = hooks;
    this.reached = new Set();
    this.legs = 0;
    this.running = true;
    this.leg();
  }

  /** Stops exploring, and the walk under way with it. */
  stop(): void {
    if (!this.running) return;
    this.running = false;
    this.nav.cancel();
    const done = this.hooks.onDone;
    this.hooks = {};
    done?.();
  }

  private finish(line?: string): void {
    if (line) this.engine.log(line);
    this.running = false;
    const done = this.hooks.onDone;
    this.hooks = {};
    done?.();
  }

  private leg(): void {
    if (!this.running) return;
    if (this.engine.isPaused || !this.engine.player.isAlive()) return this.finish();
    const foe = AutoRestManager.visibleHostiles(this.engine)[0];
    if (foe) {
      const named = `${/^[aeiou]/i.test(foe.name) ? 'an' : 'a'} ${foe.name}`;
      return this.finish(this.legs === 0 ? `Not while ${named} is in sight.` : `You stop exploring: ${named} is in sight.`);
    }
    if (++this.legs > MAX_LEGS) return this.finish('You stop exploring: press it again to go on.');
    const target = nearestFrontier(this.engine, this.reached);
    if (!target) return this.finish('Nothing you can reach is left unexplored here.');
    const started = this.nav.navigatePlayerTo(target.x, target.y, {
      onStep: () => this.hooks.onStep?.(),
      onComplete: () => {
        this.reached.add(keyOf(target.x, target.y));
        this.leg();
      },
      // The walk said why it stopped (a foe, a key, a trap ahead); exploring stops with it.
      onCancel: () => {
        if (this.running) this.finish();
      },
    });
    if (!started) this.finish();
  }
}
