import { AutoRestManager, Container, EncumbranceLevel, getEncumbranceLevel } from '../engine';
import type { GameEngine, Item, Position } from '../engine';
import { heroHasRoomFor } from './autoPickup';
import { trapInTheWay, withArticle, type NavigationController } from './navigation';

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
 * (`findAStarPath`), so a tile found here is one the walk can reach. `overTraps` counts the known
 * traps as open ground, to tell what they keep the hero from.
 */
function walkable(engine: GameEngine, x: number, y: number, overTraps = false): boolean {
  const { map, fov } = engine;
  if (!map.inBounds(x, y) || !fov.isExplored(x, y)) return false;
  const tile = map.getTile(x, y);
  if (!tile) return false;
  const door = (tile.isClosedDoor || tile.type === 'door_closed') && !tile.locked;
  if (!tile.passable && !door) return false;
  const trap = map.getTrapAt(x, y);
  if (!overTraps && trap && trap.revealed && !trap.disarmed) return false;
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
export function nearestFrontier(engine: GameEngine, skip: ReadonlySet<string> = new Set(), overTraps = false): Position | null {
  return nearestReachable(engine, (at) => !skip.has(keyOf(at.x, at.y)) && bordersTheUnknown(engine, at), overTraps);
}

/** The nearest tile the hero can walk to that `wanted` picks, their own apart; null when there is none. */
function nearestReachable(engine: GameEngine, wanted: (at: Position) => boolean, overTraps = false): Position | null {
  const hero = engine.player;
  const queue: Position[] = [{ x: hero.x, y: hero.y }];
  const seen = new Set([keyOf(hero.x, hero.y)]);
  for (let i = 0; i < queue.length; i++) {
    const at = queue[i];
    if (i > 0 && wanted(at)) return at;
    for (const [dx, dy] of STEPS) {
      const x = at.x + dx;
      const y = at.y + dy;
      if (seen.has(keyOf(x, y)) || !walkable(engine, x, y, overTraps)) continue;
      // No squeezing diagonally between two walls, as click-to-walk won't.
      if (dx !== 0 && dy !== 0 && !walkable(engine, at.x + dx, at.y, overTraps) && !walkable(engine, at.x, at.y + dy, overTraps)) continue;
      seen.add(keyOf(x, y));
      queue.push({ x, y });
    }
  }
  return null;
}

/** Whether the hero picks an item up just by stepping onto it (auto-pickup); by default coins alone. */
export type Gathers = (item: Item) => boolean;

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
 *
 * Items it uncovers: it goes first to those the hero picks up by stepping on them (coins, and the
 * kinds auto-pickup takes), and stops at the first sight of anything else worth a look. An item the
 * hero has stood on is left behind for good, whether they had no room for it or dropped it there.
 */
export class AutoExplorer {
  private running = false;
  private hooks: AutoExploreHooks = {};
  private reached = new Set<string>();
  private legs = 0;
  /** Steps walked since it set out, over all its legs. */
  private steps = 0;
  /** Items in view at some time since the run was launched. */
  private readonly seen = new Set<string>();
  /** Items the hero has stood on, or that lay on ground they knew when the run was launched. */
  private readonly leftBehind = new Set<string>();
  /** Items to go to, by id: in view while exploring, or when it set out. */
  private readonly toGather = new Map<string, Position & { floor: number }>();
  /** Where the hero stood at the last look: what they dropped there since is left behind. */
  private stoodAt: Position & { floor: number };

  constructor(
    private readonly engine: GameEngine,
    private readonly nav: NavigationController,
    private readonly gathers: Gathers = (item) => item.category === 'currency'
  ) {
    this.stoodAt = this.heroSpot();
    for (const floor of engine.getVisitedFloors()) {
      const known = engine.getFloorFov(floor);
      for (const { x, y, items } of engine.getFloorMap(floor)?.getAllGroundItems() ?? []) {
        if (known?.isExplored(x, y)) for (const item of items) this.leftBehind.add(item.id);
      }
    }
    this.look();
  }

  private heroSpot(): Position & { floor: number } {
    return { x: this.engine.player.x, y: this.engine.player.y, floor: this.engine.currentFloor };
  }

  private itemsInSight(): { item: Item; at: Position }[] {
    const { map, fov } = this.engine;
    return map
      .getAllGroundItems()
      .filter(({ x, y }) => fov.isVisible(x, y))
      .flatMap(({ x, y, items }) => items.map((item) => ({ item, at: { x, y } })));
  }

  /**
   * Takes note of the items in view; the HUD's refresh calls it after every action, before
   * auto-pickup, so it knows what the hero has stood on and dropped by hand too. Returns those
   * seen for the first time.
   */
  look(): { item: Item; at: Position }[] {
    const here = this.heroSpot();
    for (const spot of [this.stoodAt, here]) {
      if (spot.floor !== here.floor) continue;
      for (const item of this.engine.map.getItemsAt(spot.x, spot.y)) this.leftBehind.add(item.id);
    }
    this.stoodAt = here;
    const fresh = this.itemsInSight().filter(({ item }) => !this.seen.has(item.id));
    for (const { item } of fresh) this.seen.add(item.id);
    return fresh.filter(({ item }) => !this.leftBehind.has(item.id));
  }

  /** Whether to walk to an item: stepping on it picks it up, and its weight does not pin the hero (coins; `gathers` leaves other heavy things). */
  private worthGoingTo(item: Item): boolean {
    const { inventory, carryStrength } = this.engine.player;
    return this.gathers(item) && getEncumbranceLevel(inventory.totalWeight() + item.totalWeight(), carryStrength) !== EncumbranceLevel.Immobilized;
  }

  /** Puts the items in view that the hero would pick up on the list to go to. */
  private noteGatherable(found: readonly { item: Item; at: Position }[]): void {
    for (const { item, at } of found) {
      if (!this.leftBehind.has(item.id) && this.worthGoingTo(item)) this.toGather.set(item.id, { ...at, floor: this.engine.currentFloor });
    }
  }

  /** The nearest tile with something to gather; those gone or left behind fall off the list. */
  private nearestToGather(): Position | null {
    const tiles = new Set<string>();
    for (const [id, at] of this.toGather) {
      if (at.floor !== this.engine.currentFloor) continue;
      const item = this.engine.map.getItemsAt(at.x, at.y).find((i) => i.id === id);
      if (!item || this.leftBehind.has(id)) this.toGather.delete(id);
      else if (this.worthGoingTo(item)) tiles.add(keyOf(at.x, at.y));
    }
    return tiles.size === 0 ? null : nearestReachable(this.engine, (at) => tiles.has(keyOf(at.x, at.y)));
  }

  /** After a step: notes what it uncovered, and stops for a find the hero must decide about. */
  private stopForFind(): void {
    const fresh = this.look();
    this.noteGatherable(fresh);
    // With a foe in sight too, the walk stops for that instead and says so.
    if (AutoRestManager.visibleHostiles(this.engine).length > 0) return;
    const finds = fresh.filter(({ item }) => !item.junk && !this.gathers(item) && (item instanceof Container || heroHasRoomFor(this.engine, item)));
    if (finds.length === 0) return;
    this.running = false;
    this.nav.cancel();
    this.finish(`You stop exploring: something lies in sight (${finds.map(({ item }) => item.displayName).join(', ')}).`);
  }

  get active(): boolean {
    return this.running;
  }

  start(hooks: AutoExploreHooks = {}): void {
    if (this.running) this.stop();
    if (this.engine.isPaused || !this.engine.player.isAlive()) return;
    this.hooks = hooks;
    this.reached = new Set();
    this.legs = 0;
    this.steps = 0;
    this.running = true;
    this.look();
    this.noteGatherable(this.itemsInSight());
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

  /** The line for nothing left to explore; it names the known trap that keeps the hero from more. */
  private allExplored(): string {
    const done = 'Nothing you can reach is left unexplored here.';
    const beyond = nearestFrontier(this.engine, this.reached, true);
    const trap = beyond && trapInTheWay(this.engine, beyond);
    return trap ? `${done} The ${trap} trap you found bars the way to more.` : done;
  }

  private leg(): void {
    if (!this.running) return;
    if (this.engine.isPaused || !this.engine.player.isAlive()) return this.finish();
    const foe = AutoRestManager.visibleHostiles(this.engine)[0];
    if (foe) {
      const named = withArticle(foe.name);
      return this.finish(this.legs === 0 ? `Not while ${named} is in sight.` : `You stop exploring: ${named} is in sight.`);
    }
    if (++this.legs > MAX_LEGS) return this.finish('You stop exploring: press it again to go on.');
    const target = this.nearestToGather() ?? nearestFrontier(this.engine, this.reached);
    if (!target) return this.finish(this.allExplored());
    const started = this.nav.navigatePlayerTo(target.x, target.y, {
      exploring: true,
      stepsBefore: this.steps,
      onStep: () => {
        this.steps++;
        const { onStep } = this.hooks;
        this.stopForFind();
        onStep?.();
      },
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
