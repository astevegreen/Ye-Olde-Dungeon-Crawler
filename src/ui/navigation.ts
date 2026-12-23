import { AutoRestManager, Monster, MovementAction, NPC, OpenDoorAction, findAStarPath, stairsLine } from '../engine';
import type { AiState, GameEngine, Position, TileDefinition } from '../engine';

export interface NavigationOptions {
  stepDelayMs?: number;
  /** Steps the same journey took before this walk (auto-explore's earlier legs), for its pace. */
  stepsBefore?: number;
  onStep?: (remainingPath: Position[]) => void;
  onComplete?: () => void;
  onCancel?: (reason: string) => void;
  /**
   * Auto-explore's walk: it minds the foes a rest does (sleepers, not those running away), so it
   * is never cut to one step, and it strikes nobody.
   */
  exploring?: boolean;
}

/** One walk under way. */
interface Trip {
  readonly options: NavigationOptions;
  /** With an awake foe in sight a click is one step, taken at once. */
  readonly oneStep: boolean;
  /** Foes in sight at the last step that the walk did not stop for, and what they were doing. */
  ignored: ReadonlyMap<string, AiState>;
  /** The hero moved or opened a door; until then a stop means the click went nowhere. */
  acted: boolean;
  /** Steps of the journey so far. */
  steps: number;
  /** Whether a status (poison, bleeding) has hurt the hero on this trip; undefined before the first step. */
  ailing?: boolean;
}

/** The pause between a walk's steps; a long one gets quicker once its first steps showed the way. */
const STEP_MS = 55;
const LONG_WALK_STEP_MS = 22;
const LONG_WALK_AFTER = 8;

/** "an Orc", "a Kobold". */
export function withArticle(name: string): string {
  return `${/^[aeiou]/i.test(name) ? 'an' : 'a'} ${name}`;
}

const capitalized = (text: string): string => text.charAt(0).toUpperCase() + text.slice(1);

/** Every living hostile monster in sight, whatever it is doing. */
function foesInSight(engine: GameEngine): Monster[] {
  const { map, fov, player } = engine;
  return map
    .getAllEntities()
    .filter((e): e is Monster => e instanceof Monster && e.isAlive() && fov.isVisible(e.x, e.y) && player.isHostileTo(e));
}

/**
 * The awake foes in sight: with one, a click walks a single step and a longer walk stops or
 * won't begin (owner, 21 Dec 2026). Only sleepers don't count: one running away is awake, though
 * `AutoRestManager.visibleHostiles`, which rest and auto-explore go by, leaves it out.
 */
export function awakeFoesInSight(engine: GameEngine): Monster[] {
  return foesInSight(engine).filter((foe) => foe.aiState !== 'sleeping');
}

/** What an ignored foe did when it becomes one to stop for. */
const STIRS: Partial<Record<AiState, string>> = { sleeping: 'wakes', fleeing: 'turns on you' };

const isClosedDoor = (tile: TileDefinition): boolean => Boolean(tile.isClosedDoor) || tile.type === 'door_closed';

/** A wall as the player knows it: an unfound secret door is one too. */
const isWall = (tile: TileDefinition): boolean =>
  tile.type === 'wall' || tile.type === 'secret_door' || Boolean(tile.hidden) || tile.name.toLowerCase().includes('wall');

const isStairsDown = (tile: TileDefinition | null): boolean => Boolean(tile?.isStairsDown) || tile?.type === 'stairs_down';

/** The share of full health at which a walk stops for poison too: a hero that low must decide each step. */
const BADLY_HURT = 0.25;

/** The kind of the first trap the hero knows of on the way to `target`, when only such traps keep them from it. */
export function trapInTheWay(engine: GameEngine, target: Position): string | undefined {
  const { map, fov, player } = engine;
  const way = findAStarPath(map, fov, { x: player.x, y: player.y }, target, { avoidTraps: false });
  return way.map((at) => map.getTrapAt(at.x, at.y)).find((trap) => trap?.revealed && !trap.disarmed)?.type;
}

/** Steps between two tiles, a diagonal being one. */
const stepsApart = (a: Position, b: Position): number => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));

/**
 * Click-to-walk: takes the hero to a tile along explored ground, one step at a time, and stops
 * when an awake foe comes into view. With one already in sight, a click is one step.
 */
export class NavigationController {
  public currentPath: Position[] = [];
  public isNavigating = false;
  private timerId: number | null = null;
  /** The walk under way; `cancel` reports to its `onCancel`, whatever stopped it. */
  private trip?: Trip;
  /** The trip's last step was one passing through: stairs it landed on went unannounced. */
  private passedThrough = false;
  /** "One step at a time" was told since a foe came into sight: not again on every click. */
  private toldOneStep = false;
  private readonly engine: GameEngine;

  constructor(engine: GameEngine) {
    this.engine = engine;
  }

  /**
   * A click on a tile: walks there, or takes the first step alone while an awake foe is in sight.
   * On a foe beside the hero it strikes; a walk toward a farther one stops short of it. Returns
   * false when the click went nowhere, with a line that says why (none for the hero's own tile).
   */
  public navigatePlayerTo(targetX: number, targetY: number, options: NavigationOptions = {}): boolean {
    if (this.isNavigating) this.cancel('Redirected navigation.');
    const { engine } = this;
    const hero = engine.player;
    if (engine.isPaused || !hero.isAlive()) return false;

    const target = { x: targetX, y: targetY };
    const beside = stepsApart(hero, target) === 1;
    const standing = beside && engine.fov.isVisible(targetX, targetY) ? engine.map.getEntityAt(targetX, targetY) : null;
    if (!options.exploring && standing instanceof Monster && standing.isAlive() && hero.isHostileTo(standing)) {
      engine.handlePlayerAction(new MovementAction(hero, targetX - hero.x, targetY - hero.y));
      options.onStep?.([]);
      options.onComplete?.();
      return true;
    }
    if (standing instanceof NPC && standing.isAlive()) {
      engine.log(`No path: ${standing.name} stands there. Walk into them to talk.`);
      return false;
    }
    return this.walkTo(target, options);
  }

  /**
   * A walk chosen from the full map, or to the stairs: never one step of it, so it won't begin
   * with an awake foe in sight, and it strikes nothing.
   */
  public travelTo(targetX: number, targetY: number, options: NavigationOptions = {}): boolean {
    if (this.isNavigating) this.cancel('Redirected navigation.');
    if (this.engine.isPaused || !this.engine.player.isAlive()) return false;
    const foe = awakeFoesInSight(this.engine)[0];
    if (foe) {
      this.engine.log(`Not while ${withArticle(foe.name)} is in sight.`);
      return false;
    }
    return this.walkTo({ x: targetX, y: targetY }, options);
  }

  /** Walks to the nearest stairs down the hero has seen on this floor. */
  public travelToStairsDown(options: NavigationOptions = {}): boolean {
    const { map, fov, player } = this.engine;
    if (isStairsDown(map.getTile(player.x, player.y))) {
      this.engine.log('You are on the stairs down.');
      return false;
    }
    const known: Position[] = [];
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) if (fov.isExplored(x, y) && isStairsDown(map.getTile(x, y))) known.push({ x, y });
    }
    if (known.length === 0) {
      this.engine.log('You have not found stairs down on this floor.');
      return false;
    }
    const nearest = this.shortestPath(known)?.at(-1) ?? known[0];
    return this.travelTo(nearest.x, nearest.y, options);
  }

  /** Sets out along the shortest explored way to `target`, or beside it when no one can stand there. */
  private walkTo(target: Position, options: NavigationOptions): boolean {
    const { engine } = this;
    const path = this.planPath(target);
    if (typeof path === 'string') {
      if (path) engine.log(path);
      return false;
    }
    const foe = options.exploring ? undefined : awakeFoesInSight(engine)[0];
    if (!foe) this.toldOneStep = false;
    else if (path.length > 1 && !this.toldOneStep) {
      this.toldOneStep = true;
      engine.log(`One step at a time while ${withArticle(foe.name)} is in sight.`);
    }

    this.currentPath = foe ? [path[0]] : path;
    this.isNavigating = true;
    this.passedThrough = false;
    const trip: Trip = { options, oneStep: Boolean(foe), ignored: new Map(), acted: false, steps: options.stepsBefore ?? 0 };
    this.trip = trip;
    if (trip.oneStep) {
      if (this.takeStep(trip)) this.arrived(trip);
    } else {
      this.timerId = window.setTimeout(() => this.walkOn(trip), 0);
    }
    return true;
  }

  /** The way to a tile, or why there is none; '' for the hero's own tile, which needs no word. */
  private planPath(target: Position): Position[] | string {
    const { map, fov, player } = this.engine;
    if (stepsApart(player, target) === 0) return '';
    if (!fov.isExplored(target.x, target.y)) return 'You cannot navigate into unexplored darkness.';
    const tile = map.getTile(target.x, target.y);
    if (!tile || tile.passable || (isClosedDoor(tile) && !tile.locked)) {
      return this.shortestPath([target]) ?? this.noClearPath('that location', [target]);
    }
    if (isWall(tile)) return 'No path: that is a wall.';
    // A stall, a statue, a well: walk up to it.
    const name = tile.name.toLowerCase();
    if (stepsApart(player, target) === 1) return `No path: the ${name} is in the way, right beside you.`;
    const beside = this.openTilesBeside(target);
    return this.shortestPath(beside) ?? this.noClearPath(`the ${name}`, beside);
  }

  /** Why there is no way there: a trap the hero knows of, when it alone bars it. */
  private noClearPath(place: string, targets: readonly Position[]): string {
    for (const target of targets) {
      const trap = trapInTheWay(this.engine, target);
      if (trap) return `No clear path to ${place}: the ${trap} trap you found is in the way.`;
    }
    return `No clear path to ${place}.`;
  }

  private openTilesBeside(at: Position): Position[] {
    const { map, fov } = this.engine;
    const open: Position[] = [];
    for (let y = at.y - 1; y <= at.y + 1; y++) {
      for (let x = at.x - 1; x <= at.x + 1; x++) {
        if (!map.inBounds(x, y) || !fov.isExplored(x, y) || !map.getTile(x, y)?.passable || map.getEntityAt(x, y)) continue;
        const trap = map.getTrapAt(x, y);
        if (!trap?.revealed || trap.disarmed) open.push({ x, y });
      }
    }
    return open;
  }

  /** The shortest of the ways to `targets`; null when none can be reached. */
  private shortestPath(targets: readonly Position[]): Position[] | null {
    const { map, fov, player } = this.engine;
    const ways = targets.map((t) => findAStarPath(map, fov, { x: player.x, y: player.y }, t)).filter((way) => way.length > 0);
    return ways.reduce<Position[] | null>((best, way) => (best && best.length <= way.length ? best : way), null);
  }

  /** The next beat of a walk: its end, a reason to stop, or one more step. */
  private walkOn(trip: Trip): void {
    if (this.trip !== trip) return;
    // A dialog opened with the mouse pauses the engine without a key press: stop there.
    if (this.engine.isPaused) return this.cancel('Travel halted.');
    if (this.currentPath.length === 0) return this.arrived(trip);
    if (!this.engine.player.isAlive()) return this.cancel('Navigation aborted: player defeated.');
    const threat = this.threatToTrip(trip);
    if (threat) return this.halt(trip, `Path interrupted! ${capitalized(threat)}!`, `${threat}.`);
    if (this.takeStep(trip)) this.timerId = window.setTimeout(() => this.walkOn(trip), this.stepDelay(trip));
  }

  /** Quicker on a long walk, unless a foe is in sight, even one asleep or running: there each step counts. */
  private stepDelay(trip: Trip): number {
    if (trip.options.stepDelayMs !== undefined) return trip.options.stepDelayMs;
    return trip.steps >= LONG_WALK_AFTER && foesInSight(this.engine).length === 0 ? LONG_WALK_STEP_MS : STEP_MS;
  }

  private arrived(trip: Trip): void {
    this.tellPassedStairs();
    this.currentPath = [];
    this.isNavigating = false;
    this.timerId = null;
    this.trip = undefined;
    trip.options.onComplete?.();
  }

  /** Stops the trip with the reason; before the hero has moved, says the click went nowhere, and why. */
  private halt(trip: Trip, reason: string, unmoved = reason): void {
    this.cancel(trip.acted ? reason : `No path: ${unmoved}`);
  }

  /** One step along the path, or the door before it opened. True while the trip goes on. */
  private takeStep(trip: Trip): boolean {
    const { map, player } = this.engine;
    const next = this.currentPath[0];
    const tile = map.getTile(next.x, next.y);
    if (tile && isClosedDoor(tile)) return this.openDoor(trip, next);

    // A step into a creature that keeps its place would talk or strike: a walk does neither. It
    // stops beside them instead, quietly at the end of the trip, with a word in the middle of it.
    const occupant = map.getEntityAt(next.x, next.y);
    if (occupant?.isAlive() && (occupant instanceof NPC || player.isHostileTo(occupant))) {
      // Auto-explore takes an arrival for ground reached: a foe standing on it is not one.
      const beside = this.currentPath.length === 1 && trip.acted && !(trip.options.exploring && occupant instanceof Monster);
      if (beside) this.arrived(trip);
      else this.halt(trip, `${this.engine.fov.isVisible(next.x, next.y) ? occupant.name : 'Something'} is in the way.`);
      return false;
    }

    // Stairs crossed before the last step are not announced.
    const hpBefore = player.hp;
    const tickedBefore = player.statusManager.tickDamageTotal;
    const passingThrough = this.currentPath.length > 1;
    const moved = this.engine.handlePlayerAction(new MovementAction(player, next.x - player.x, next.y - player.y, passingThrough));
    this.passedThrough = moved.success && passingThrough;
    if (!moved.success) {
      this.halt(trip, `Path blocked: ${moved.message}`, moved.message ?? 'the way is blocked.');
      return false;
    }
    trip.acted = true;
    if (!trip.oneStep) {
      if (this.stopsForHurt(trip, hpBefore, player.statusManager.tickDamageTotal - tickedBefore)) {
        this.cancel('Path interrupted: player took damage!');
        return false;
      }
      // A blink or a teleport carried the hero off the route: the rest of it starts elsewhere.
      if (player.x !== next.x || player.y !== next.y) {
        this.cancel('Travel halted: you were carried off your path.');
        return false;
      }
    }
    this.currentPath.shift();
    return this.stepTaken(trip) && !this.trapAhead();
  }

  /**
   * Whether the health lost in a step ends the walk: a blow, a trap or bad ground does. Poison or
   * bleeding (`ticked`) already under way at the first step does not, until it leaves the hero badly hurt.
   */
  private stopsForHurt(trip: Trip, hpBefore: number, ticked: number): boolean {
    const { hp, maxHp } = this.engine.player;
    const caughtOnTheWay = ticked > 0 && trip.ailing === false;
    trip.ailing = trip.ailing || ticked > 0;
    if (hp >= hpBefore) return false;
    const low = maxHp * BADLY_HURT;
    return hpBefore - hp > ticked || caughtOnTheWay || (hp <= low && hpBefore > low);
  }

  private openDoor(trip: Trip, door: Position): boolean {
    const opened = this.engine.handlePlayerAction(new OpenDoorAction(this.engine.player, door.x, door.y));
    const after = this.engine.map.getTile(door.x, door.y);
    if (!opened.success || !after || isClosedDoor(after)) {
      this.halt(trip, `Path blocked: ${opened.message}`, opened.message ?? 'the door will not open.');
      return false;
    }
    // The door is open and the hero still before it: the next step walks into the doorway.
    trip.acted = true;
    return this.stepTaken(trip);
  }

  /** Tells the trip's owner of a step; false when that ended the trip. */
  private stepTaken(trip: Trip): boolean {
    trip.steps++;
    trip.options.onStep?.([...this.currentPath]);
    return this.trip === trip;
  }

  /** Stops the trip when a trap came to light on the way still to go. */
  private trapAhead(): boolean {
    for (const at of this.currentPath) {
      const trap = this.engine.map.getTrapAt(at.x, at.y);
      if (trap && trap.revealed && !trap.disarmed) {
        this.cancel(`Path halted: A ${trap.type} trap was spotted ahead!`);
        return true;
      }
    }
    return false;
  }

  /** A trip that ends on stairs its last step only passed tells them now, as an arrival would have. */
  private tellPassedStairs(): void {
    if (!this.passedThrough) return;
    this.passedThrough = false;
    const hero = this.engine.player;
    const stairs = stairsLine(this.engine, this.engine.map.getTile(hero.x, hero.y));
    if (stairs) this.engine.log(stairs);
  }

  /** Why a walk under way should stop for a foe, if it should; it takes note of those it goes on past. */
  private threatToTrip(trip: Trip): string | undefined {
    const minded = trip.options.exploring ? AutoRestManager.visibleHostiles(this.engine) : awakeFoesInSight(this.engine);
    const foe = minded[0];
    if (foe) return `${withArticle(foe.name)} ${STIRS[trip.ignored.get(foe.id) ?? 'hunting'] ?? 'comes into view'}`;
    trip.ignored = new Map(foesInSight(this.engine).map((f) => [f.id, f.aiState]));
    return undefined;
  }

  /**
   * Immediately halts active path navigation and clears the breadcrumb path.
   */
  public cancel(reason?: string): void {
    if (!this.isNavigating && this.currentPath.length === 0) return;
    this.isNavigating = false;
    this.currentPath = [];
    if (this.timerId !== null) {
      clearTimeout(this.timerId);
      this.timerId = null;
    }
    if (reason) {
      this.engine.log(reason);
    }
    // Stopped on stairs it was only passing: they are told now, after why the trip stopped.
    this.tellPassedStairs();
    // Whatever stopped the trip (a hostile, a block, damage, a redirect), the HUD hears of it.
    const trip = this.trip;
    this.trip = undefined;
    trip?.options.onCancel?.(reason ?? '');
  }
}
