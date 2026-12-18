import type { GameEngine } from '../engine';
import { sumWorn, wearsFlag } from '../items/wornModifiers';
import type { Entity } from '../entities/entity';
import { Monster } from '../entities/monster';
import type { Position } from '../types';
import { harm } from './deathResolver';
import { meetGround } from '../dungeon/landing';
import { strengthOf } from '../stats/attributeCalculator';

/** The trap type used when an entity lands on a trap tile during impulse resolution. */
const DEFAULT_IMPULSE_TRAP_TYPE = 'pit';
/** Status effect type applied when an entity slams into a wall (wall splat). */
const WALL_SPLAT_STATUS = 'stunned';
/** Duration in turns for the wall splat stun. */
const WALL_SPLAT_STUN_DURATION = 1;
/** Threshold HP above which an entity is treated as a massive boss with chasm plunge immunity. */
const BOSS_CHASM_IMMUNITY_HP_THRESHOLD = 200;
/** Minimum crushing fall damage dealt to a boss surviving a chasm plunge. */
const BOSS_CHASM_FALL_MIN_DAMAGE = 50;
/** Proportional fraction of max HP dealt to a boss surviving a chasm plunge. */
const BOSS_CHASM_FALL_HP_FRACTION = 0.5;

export interface ImpulseResult {
  pushed: boolean;
  distanceTraveled: number;
  wallSplat: boolean;
  /** It went over the edge; one that clings to the ledge did not. */
  fellInChasm: boolean;
  triggeredTrap?: string;
  impactDamageDealt: number;
  stunned: boolean;
  killed: boolean;
  newPosition?: Position;
  /** A teleport rune took it off the trap tile, and has already set it down elsewhere. */
  carriedOff?: boolean;
}

/**
 * Applies a physical impulse shove displacing an entity along a directional vector (dx, dy).
 *
 * Trajectory & Collision Resolution:
 * 1. Open passable tile: Displaces entity tile-by-tile up to `distance`.
 * 2. Wall Splat: Colliding with an impassable obstacle (Wall, Closed Door, Pillar, or Entity)
 *    halts movement, inflicts bonus kinetic impact damage scaled to remaining shove distance + STR,
 *    and applies a 1-turn 'stunned' status effect.
 * 3. Chasm Hazard: Pushing onto a 'chasm' tile triggers an instant fatal plunge (or heavy fall damage for the hero and bosses);
 *    an invulnerable target stops on the brink.
 * 4. Trap Hazard: Pushing onto a trap tile triggers immediate trap activation.
 * 5. Landing: a target moved at least one tile meets the ground where it ends (`meetGround`:
 *    surface, gas, holy ground), never what it was shoved across.
 */
export function applyImpulse(
  engine: GameEngine,
  source: Entity | undefined,
  target: Entity,
  dx: number,
  dy: number,
  distance = 1,
  /** The most tiles it may travel, the pusher's bonus included (a pull that stops beside its caster). */
  maxDistance = Infinity
): ImpulseResult {
  const result = travel(engine, source, target, dx, dy, distance, maxDistance);
  if (result.distanceTraveled > 0 && !result.fellInChasm && !result.carriedOff && target.isAlive()) {
    meetGround(engine, target);
    result.killed = !target.isAlive();
  }
  return result;
}

function travel(
  engine: GameEngine,
  source: Entity | undefined,
  target: Entity,
  dx: number,
  dy: number,
  distance: number,
  maxDistance: number
): ImpulseResult {
  // A target that nothing can move (Shield-Wall, `impulseImmune`) stands where it is.
  if (!target.isAlive() || distance <= 0 || wearsFlag(target, 'impulseImmune')) {
    return {
      pushed: false,
      distanceTraveled: 0,
      wallSplat: false,
      fellInChasm: false,
      impactDamageDealt: 0,
      stunned: false,
      killed: false,
      newPosition: { x: target.x, y: target.y },
    };
  }

  // What the pusher wears throws farther (Ox-Shoulders, `knockbackBonus`).
  if (source) distance += sumWorn(source, 'knockbackBonus');
  distance = Math.min(distance, maxDistance);

  const stepX = Math.sign(dx);
  const stepY = Math.sign(dy);

  if (stepX === 0 && stepY === 0) {
    return {
      pushed: false,
      distanceTraveled: 0,
      wallSplat: false,
      fellInChasm: false,
      impactDamageDealt: 0,
      stunned: false,
      killed: false,
      newPosition: { x: target.x, y: target.y },
    };
  }

  let currX = target.x;
  let currY = target.y;
  let distanceTraveled = 0;
  let triggeredTrapType: string | undefined;

  for (let step = 0; step < distance; step++) {
    const nextX = currX + stepX;
    const nextY = currY + stepY;

    // Out of bounds collision -> Wall Splat on map boundary
    if (!engine.map.inBounds(nextX, nextY)) {
      const remainingDist = distance - step;
      return resolveWallSplat(engine, source, target, 'the impassable edge of the abyss', remainingDist, distanceTraveled);
    }

    const nextTile = engine.map.getTile(nextX, nextY);
    if (!nextTile) {
      const remainingDist = distance - step;
      return resolveWallSplat(engine, source, target, 'solid stone', remainingDist, distanceTraveled);
    }

    // 1. Chasm Check: Fatal plunge (or heavy damage for the hero and massive bosses)
    if (nextTile.type === 'chasm') {
      // Nothing can harm an invulnerable target (god mode), so the plunge can't take it either.
      if (target.isInvulnerable) {
        engine.log(`${target.name} stops on the brink of the chasm!`);
        return {
          pushed: distanceTraveled > 0,
          distanceTraveled,
          wallSplat: false,
          fellInChasm: false,
          triggeredTrap: triggeredTrapType,
          impactDamageDealt: 0,
          stunned: false,
          killed: false,
          newPosition: { x: currX, y: currY },
        };
      }
      const bossId = engine.manifest?.quest?.bossMonsterId;
      // The hero always clings to the ledge: a charge that threw them into a chasm was an
      // instant death under 200 max HP, a chasm tile beside them being easy to miss.
      const clings =
        target === engine.player ||
        (bossId && target instanceof Monster && target.definitionId === bossId) ||
        target.maxHp >= BOSS_CHASM_IMMUNITY_HP_THRESHOLD;

      if (clings) {
        const fallDmg = Math.max(BOSS_CHASM_FALL_MIN_DAMAGE, Math.floor(target.maxHp * BOSS_CHASM_FALL_HP_FRACTION));
        const { damageDealt, killed } = harm(engine, target, fallDmg, 'a fall against the chasm wall', {
          by: source,
          line: (n) => `*** ${target.name} resists the abyss but suffers ${n} crushing fall damage clinging to the chasm ledge! ***`,
        });
        // It hangs on the brink, where the push left it: not in the chasm, not a tile further.
        return {
          pushed: distanceTraveled > 0,
          distanceTraveled,
          wallSplat: false,
          fellInChasm: false,
          triggeredTrap: triggeredTrapType,
          impactDamageDealt: damageDealt,
          stunned: false,
          killed,
          newPosition: { x: target.x, y: target.y },
        };
      } else {
        engine.log(`*** ${target.name} is knocked into the chasm and plunges into the bottomless abyss! ***`);
        // The resolver removes the dead, and a death it refuses (a last stand, a companion's
        // bond) leaves the target on the brink, still on the map.
        const { damageDealt } = harm(engine, target, Math.max(999, target.maxHp), 'a fall into the chasm', { by: source, fatal: true });
        if (target.isAlive()) {
          engine.log(`*** ${target.name} catches the edge of the chasm! ***`);
          return {
            pushed: distanceTraveled > 0,
            distanceTraveled,
            wallSplat: false,
            fellInChasm: false,
            impactDamageDealt: damageDealt,
            stunned: false,
            killed: false,
            newPosition: { x: currX, y: currY },
          };
        }
        return {
          pushed: true,
          distanceTraveled: distanceTraveled + 1,
          wallSplat: false,
          fellInChasm: true,
          impactDamageDealt: damageDealt,
          stunned: false,
          killed: true,
          newPosition: { x: nextX, y: nextY },
        };
      }
    }

    // 2. Obstacle / Entity Collision -> Wall Splat
    const blockingEntity = engine.map.getEntityAt(nextX, nextY);
    if (!nextTile.passable || blockingEntity) {
      const obstacleName = blockingEntity ? blockingEntity.name : (nextTile.name || 'a solid obstacle');
      const remainingDist = distance - step;
      return resolveWallSplat(engine, source, target, obstacleName, remainingDist, distanceTraveled);
    }

    // Move entity to next tile
    engine.map.moveEntity(target, nextX, nextY);
    currX = nextX;
    currY = nextY;
    distanceTraveled += 1;

    // 3. Trap Check: Immediate trap activation upon landing on trap
    const trap = engine.map.getTrapAt(nextX, nextY);
    if (trap && !trap.disarmed) {
      triggeredTrapType = trap.type;
      engine.log(`*** ${target.name} is shoved directly onto a ${trap.type} trap! ***`);
      trap.trigger(target, engine);
      // A trap that kills the target or carries it off (a teleport rune) ends the push, as it
      // ends a step: the push would otherwise go on from the trap tile and drag it back.
      if (!target.isAlive() || target.x !== currX || target.y !== currY) {
        return {
          pushed: true,
          distanceTraveled,
          wallSplat: false,
          fellInChasm: false,
          triggeredTrap: trap.type,
          impactDamageDealt: 0,
          stunned: false,
          killed: !target.isAlive(),
          newPosition: { x: target.x, y: target.y },
          carriedOff: target.x !== currX || target.y !== currY,
        };
      }
    } else if (nextTile.type === 'trap' && !wearsFlag(target, 'trapImmune')) {
      triggeredTrapType = DEFAULT_IMPULSE_TRAP_TYPE;
      engine.log(`*** ${target.name} triggers a hidden trap upon landing! ***`);
      const { damageDealt, killed } = harm(engine, target, 10, 'a hidden trap', { by: source });
      // Dead, or burst and gone (a decoy).
      if (killed || !target.isAlive()) {
        return {
          pushed: true,
          distanceTraveled,
          wallSplat: false,
          fellInChasm: false,
          triggeredTrap: DEFAULT_IMPULSE_TRAP_TYPE,
          impactDamageDealt: damageDealt,
          stunned: false,
          killed: true,
          newPosition: { x: currX, y: currY },
        };
      }
    }
  }

  return {
    pushed: distanceTraveled > 0,
    distanceTraveled,
    wallSplat: false,
    fellInChasm: false,
    triggeredTrap: triggeredTrapType,
    impactDamageDealt: 0,
    stunned: false,
    killed: !target.isAlive(),
    newPosition: { x: target.x, y: target.y },
  };
}

/**
 * Handles wall splat collision damage and stun affliction.
 */
function resolveWallSplat(
  engine: GameEngine,
  source: Entity | undefined,
  target: Entity,
  obstacleName: string,
  remainingDist: number,
  distanceTraveled: number
): ImpulseResult {
  const strBonus = Math.floor(((source ? strengthOf(source) : undefined) ?? strengthOf(target) ?? 10) / 2);
  const impactDamage = Math.max(3, remainingDist * 4 + strBonus);

  // Stunned first, as before: the splat line says so, and a kill resolves after it. A target
  // immune to stuns (Stalwart) is not, and the line and result say only what happened.
  const stunned = target.statusManager.applyStatus(
    { type: WALL_SPLAT_STATUS, duration: WALL_SPLAT_STUN_DURATION },
    target.statusImmunities,
    target,
    engine
  );

  const { damageDealt, killed } = harm(engine, target, impactDamage, 'a wall splat', {
    by: source,
    line: (n) =>
      `*** WALL SPLAT! ${target.name} slams violently into ${obstacleName} for ${n} kinetic impact damage${stunned ? ' and is stunned' : ''}! ***`,
  });

  return {
    pushed: distanceTraveled > 0,
    distanceTraveled,
    wallSplat: true,
    fellInChasm: false,
    impactDamageDealt: damageDealt,
    stunned,
    killed,
    newPosition: { x: target.x, y: target.y },
  };
}
