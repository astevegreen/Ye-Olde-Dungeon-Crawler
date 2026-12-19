import type { Position } from '../engine';
import type { GameEngine } from '../engine';
import { findAStarPath } from '../engine';
import { MovementAction } from '../engine';
import { OpenDoorAction } from '../engine';
import { AutoRestManager } from '../engine';
import { NPC } from '../engine';
import { stairsLine } from '../engine';
import type { Entity } from '../engine';

export interface NavigationOptions {
  stepDelayMs?: number;
  onStep?: (remainingPath: Position[]) => void;
  onComplete?: () => void;
  onCancel?: (reason: string) => void;
}

/**
 * Controller for click-to-move pathfinding navigation in the UI layer.
 */
export class NavigationController {
  public currentPath: Position[] = [];
  public isNavigating = false;
  private timerId: number | null = null;
  /** The trip under way's callbacks: `cancel` reports to its `onCancel`, whatever stopped it. */
  private tripOptions?: NavigationOptions;
  /** The trip's last step was one passing through: stairs it landed on went unannounced. */
  private passedThrough = false;
  private readonly engine: GameEngine;

  constructor(engine: GameEngine) {
    this.engine = engine;
  }

  /**
   * Plans and executes an asynchronous path to the given world coordinate.
   */
  public navigatePlayerTo(targetX: number, targetY: number, options?: NavigationOptions): boolean {
    if (this.isNavigating) {
      this.cancel('Redirected navigation.');
    }

    if (this.engine.isPaused || !this.engine.player.isAlive()) {
      return false;
    }

    // Explored constraint check
    if (!this.engine.fov.isExplored(targetX, targetY)) {
      this.engine.log('You cannot navigate into unexplored darkness.');
      return false;
    }

    const playerPos = { x: this.engine.player.x, y: this.engine.player.y };
    const path = findAStarPath(this.engine.map, this.engine.fov, playerPos, { x: targetX, y: targetY });

    if (path.length === 0) {
      this.engine.log('No clear path to that location.');
      return false;
    }

    this.currentPath = [...path];
    this.isNavigating = true;
    this.tripOptions = options;
    this.passedThrough = false;
    const stepDelay = options?.stepDelayMs ?? 55;
    // Hostiles in sight when the trip began, or since: walking on past them was the click's intent.
    let known = new Set(AutoRestManager.visibleHostiles(this.engine).map((h) => h.id));

    const arrived = () => {
      this.tellPassedStairs();
      this.currentPath = [];
      this.isNavigating = false;
      this.timerId = null;
      this.tripOptions = undefined;
      if (options?.onComplete) options.onComplete();
    };

    const step = () => {
      if (!this.isNavigating) return;
      // A dialog opened with the mouse pauses the engine without a key press: stop there.
      if (this.engine.isPaused) {
        this.cancel('Travel halted.');
        return;
      }

      if (this.currentPath.length === 0) {
        arrived();
        return;
      }

      // Safety check 1: a hostile newly in sight, or one already seen that has come up beside the hero.
      const threat = this.threatToTrip(known);
      if (threat) {
        this.cancel(threat);
        return;
      }
      known = new Set(AutoRestManager.visibleHostiles(this.engine).map((h) => h.id));

      // Safety check 2: Player life
      if (!this.engine.player.isAlive()) {
        this.cancel('Navigation aborted: player defeated.');
        return;
      }

      const next = this.currentPath[0];
      if (!next || typeof next.x !== 'number' || typeof next.y !== 'number') {
        this.cancel('Navigation path was interrupted.');
        return;
      }
      const px = this.engine.player.x;
      const py = this.engine.player.y;
      const dx = next.x - px;
      const dy = next.y - py;

      // Check if next tile is closed door
      const tile = this.engine.map.getTile(next.x, next.y);
      if (tile && (tile.type === 'door_closed' || tile.isClosedDoor)) {
        const openResult = this.engine.handlePlayerAction(new OpenDoorAction(this.engine.player, next.x, next.y));
        const after = this.engine.map.getTile(next.x, next.y);
        if (!openResult.success || !after || after.type === 'door_closed' || after.isClosedDoor) {
          this.cancel(`Path blocked: ${openResult.message}`);
          return;
        }
        // The door is open and the hero still before it: the next step walks into the doorway.
        if (options?.onStep) options.onStep([...this.currentPath]);
        this.timerId = window.setTimeout(step, stepDelay);
        return;
      } else {
        // A step into a villager would talk to them and leave the hero where they are: stop
        // beside them instead, quietly at the end of the trip, with a word in the middle of it.
        const occupant = this.engine.map.getEntityAt(next.x, next.y);
        if (occupant instanceof NPC && occupant.isAlive()) {
          if (this.currentPath.length === 1) arrived();
          else this.cancel(`${occupant.name} is in the way.`);
          return;
        }

        // Step forward: stairs crossed before the last step are not announced.
        const hpBefore = this.engine.player.hp;
        const passingThrough = this.currentPath.length > 1;
        const moveResult = this.engine.handlePlayerAction(new MovementAction(this.engine.player, dx, dy, passingThrough));
        this.passedThrough = moveResult.success && passingThrough;

        if (!moveResult.success) {
          this.cancel(`Path blocked: ${moveResult.message}`);
          return;
        }

        // Interrupted if player took unexpected damage
        if (this.engine.player.hp < hpBefore) {
          this.cancel('Path interrupted: player took damage!');
          return;
        }

        // A blink or a teleport carried the hero off the route: the rest of it starts elsewhere.
        if (this.engine.player.x !== next.x || this.engine.player.y !== next.y) {
          this.cancel('Travel halted: you were carried off your path.');
          return;
        }
      }

      this.currentPath.shift();
      if (options?.onStep) {
        options.onStep([...this.currentPath]);
      }

      // Check for freshly revealed traps along remaining path
      for (const remaining of this.currentPath) {
        const trap = this.engine.map.getTrapAt(remaining.x, remaining.y);
        if (trap && trap.revealed && !trap.disarmed) {
          this.cancel(`Path halted: A ${trap.type} trap was spotted ahead!`);
          return;
        }
      }

      this.timerId = window.setTimeout(step, stepDelay);
    };

    this.timerId = window.setTimeout(step, 0);
    return true;
  }

  /** A trip that ends on stairs its last step only passed tells them now, as an arrival would have. */
  private tellPassedStairs(): void {
    if (!this.passedThrough) return;
    this.passedThrough = false;
    const hero = this.engine.player;
    const stairs = stairsLine(this.engine, this.engine.map.getTile(hero.x, hero.y));
    if (stairs) this.engine.log(stairs);
  }

  /**
   * Why a trip under way should stop for a hostile, if it should: one not in sight at the last
   * step (`known`), or a known one now beside the hero. Undefined when the way stays clear.
   */
  private threatToTrip(known: ReadonlySet<string>): string | undefined {
    const hero = this.engine.player;
    const beside = (h: Entity) => Math.max(Math.abs(h.x - hero.x), Math.abs(h.y - hero.y)) <= 1;
    const hostiles = AutoRestManager.visibleHostiles(this.engine);
    const article = (name: string) => (/^[aeiou]/i.test(name) ? 'an' : 'a');
    const fresh = hostiles.find((h) => !known.has(h.id));
    if (fresh) return `Path interrupted! ${article(fresh.name) === 'an' ? 'An' : 'A'} ${fresh.name} comes into view!`;
    const close = hostiles.find(beside);
    if (close) return `Path interrupted: ${article(close.name)} ${close.name} is beside you!`;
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
    const trip = this.tripOptions;
    this.tripOptions = undefined;
    trip?.onCancel?.(reason ?? '');
  }
}
