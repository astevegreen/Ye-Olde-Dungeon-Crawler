import type { Action } from '../actions/action';
import { getMonsterDefinition } from '../bestiary/monsterDefinitions';
import type { GameEngine } from '../engine';
import type { Actor } from '../entities/actor';
import type { Monster } from '../entities/monster';
import type { Entity } from '../entities/entity';
import { MovementAction } from '../actions/movement';
import { MeleeAttackAction, WindUpDeclareAction } from '../actions/combat';
import { WaitAction } from '../actions/wait';
import { OpenDoorAction } from '../actions/door';
import { CastSpellAction } from '../actions/spell-actions';
import { findPath, findPathToNearest, findFleeStep, isOpenableDoor } from './pathfinding';
import { PURSUIT_SEARCH_BUDGET, stepTowardAction } from './pursuit';
import { castWouldReach, hasLineOfSight, perceives } from './perception';
import { fleeAction } from './flight';
import { FLANK_RADIUS, flankAction } from './packTactics';
import { computeDangerTiles } from './intent';
import { findNearestHostileActor, selectAttackTarget } from './targetSelection';
import { preferredSpell, startSpellCooldown } from './casterRules';
import type { SpellDefinition } from '../magic/types';
import type { Position } from '../types';

export interface QueuedAction {
  action: Action;
  priority?: number;
}

export interface AIStrategy {
  readonly id: string;
  readonly name: string;
  /** A routine that never moves (a turret): a monster running it never flees either. */
  readonly holdsGround?: boolean;
  decideAction(actor: Actor, engine: GameEngine): Action | QueuedAction;
}

import { activeAIStrategyStore } from '../registries/aiStrategyRegistryStore';

/**
 * Process-wide facade over whichever AI strategy store is active (ARCHITECTURE.md §3).
 * It holds no map of its own: an engine's registrations live in that engine's store, and
 * this forwards there, so there is one copy of the data rather than two.
 */
export class AIRegistry {
  public static register(strategy: AIStrategy): void {
    activeAIStrategyStore().register(strategy);
  }

  /** Register a custom alias that maps to an existing canonical strategy ID. */
  public static registerAlias(alias: string, canonicalId: string): void {
    activeAIStrategyStore().registerAlias(alias, canonicalId);
  }

  public static registerAll(
    strategies: Record<string, AIStrategy> | Map<string, AIStrategy> | readonly AIStrategy[]
  ): void {
    if (Array.isArray(strategies)) {
      for (const s of strategies) {
        this.register(s);
      }
    } else {
      const entries = strategies instanceof Map ? strategies.entries() : Object.entries(strategies);
      for (const [, strategy] of entries) {
        this.register(strategy);
      }
    }
  }

  public static get(id?: string): AIStrategy | undefined {
    return activeAIStrategyStore().get(id);
  }

  public static getDefault(): AIStrategy {
    let def = activeAIStrategyStore().getDefault();
    if (!def) {
      registerDefaultAIStrategies();
      def = activeAIStrategyStore().getDefault();
    }
    return def!;
  }

  public static has(id: string): boolean {
    return activeAIStrategyStore().has(id);
  }

  public static getAll(): ReadonlyMap<string, AIStrategy> {
    return activeAIStrategyStore().getMap();
  }

  public static unregister(id: string): boolean {
    return activeAIStrategyStore().unregister(id);
  }

  public static clear(): void {
    activeAIStrategyStore().clear();
  }

  public static resetToDefaults(): void {
    activeAIStrategyStore().clear();
    registerDefaultAIStrategies();
  }
}

// ─────────────────────────────────────────────────────────────
// Default AI Strategies
// ─────────────────────────────────────────────────────────────

export class AggressiveMeleeStrategy implements AIStrategy {
  public readonly id = 'aggressive_melee';
  public readonly name = 'Aggressive Melee';

  public decideAction(actor: Actor, engine: GameEngine): Action {
    const monster = actor as Monster;
    const player = selectAttackTarget(engine, actor);
    const chebyshevDist = Math.max(Math.abs(actor.x - player.x), Math.abs(actor.y - player.y));

    // 1. Adjacent -> Attack or Wind-up
    if (chebyshevDist <= 1) {
      if (monster.aiType === 'brute' && engine.rng() < 0.35) {
        const dangerTiles = computeDangerTiles(actor.position, player.position, 'cross', engine.map, 1, 2);
        return new WindUpDeclareAction(
          monster,
          { x: player.x, y: player.y },
          'Seismic Ground Slam',
          `${actor.name} lifts its massive arms high, winding up a Seismic Ground Slam!`,
          {
            targetTiles: dangerTiles,
            pattern: 'cross',
            turnsRemaining: 1,
            multiplier: 2.6,
            pushImpulse: 2,
            spawnSurface: 'mud',
          }
        );
      }

      monster.intent = { type: 'attack', targetTile: { x: player.x, y: player.y }, turnsRemaining: 0 };
      return new MeleeAttackAction(actor, player);
    }

    // 2. Battering Charge (distance 2-4 with LOS)
    if (
      monster.aiType === 'brute' &&
      chebyshevDist >= 2 &&
      chebyshevDist <= 4 &&
      hasLineOfSight(engine, actor.position, player.position) &&
      engine.rng() < 0.4
    ) {
      const dangerTiles = computeDangerTiles(actor.position, player.position, 'line', engine.map, 4);
      return new WindUpDeclareAction(
        monster,
        { x: player.x, y: player.y },
        'Battering Charge',
        `${actor.name} lowers its massive shoulders and prepares a Battering Charge!`,
        {
          targetTiles: dangerTiles,
          pattern: 'line',
          turnsRemaining: 1,
          multiplier: 2.4,
          pushImpulse: 3,
        }
      );
    }

    // 3. Out of range -> pathfind; a pack monster to a free side of its prey (Q14)
    if (getMonsterDefinition(monster.definitionId)?.pack && chebyshevDist <= FLANK_RADIUS) {
      const flank = flankAction(engine, monster, player);
      if (flank) {
        monster.intent = { type: 'attack', targetTile: { x: player.x, y: player.y }, turnsRemaining: 0 };
        return flank;
      }
    }
    const approach = approachAction(engine, monster, player);
    if (approach) return approach;

    monster.intent = { type: 'idle', turnsRemaining: 0 };
    return new WaitAction(actor);
  }
}

const KITING_RANGED_ID = 'kiting_ranged';

export class KitingRangedStrategy implements AIStrategy {
  public readonly id = KITING_RANGED_ID;
  public readonly name = 'Kiting Ranged';

  public decideAction(actor: Actor, engine: GameEngine): Action {
    const monster = actor as Monster;
    const player = selectAttackTarget(engine, actor);
    const chebyshevDist = Math.max(Math.abs(actor.x - player.x), Math.abs(actor.y - player.y));
    const dist = Math.hypot(actor.x - player.x, actor.y - player.y);
    const hasLos = dist <= 8 && hasLineOfSight(engine, actor.position, player.position);

    const hasSpells = Boolean(monster.spells && monster.spells.length > 0);
    // Q14: with a melee ally in front, it stays behind it rather than closing in to fight.
    const screened = hasMeleeScreen(engine, monster, player, chebyshevDist);

    // 1. If adjacent, step back to shoot, or to cast a damaging spell that is ready. A caster
    // between casts, or whose spells only hinder, stands and fights instead, unless screened.
    if (chebyshevDist <= 1) {
      const castsDamage = (monster.spells ?? []).some((id) => dealsDamage(engine.registries.spells.get(id)));
      const wantsRange = !hasSpells || screened || (castsDamage && monster.spellCooldown <= 0);
      const backStep = wantsRange ? findFleeStep(engine.map, actor.position, player.position) : null;
      if (backStep) {
        monster.intent = { type: 'attack', targetTile: { x: player.x, y: player.y }, turnsRemaining: 0 };
        return new MovementAction(actor, backStep.x - actor.x, backStep.y - actor.y);
      }
      // Cornered, or between casts: melee attack
      monster.intent = { type: 'attack', targetTile: { x: player.x, y: player.y }, turnsRemaining: 0 };
      return new MeleeAttackAction(actor, player);
    }

    // 2. Ranged spell casting at optimal range (2 - 5 tiles)
    if (chebyshevDist >= 2 && chebyshevDist <= 5 && hasLos) {
      const windUp = telegraphedAbilityAction(engine, monster, player, chebyshevDist);
      if (windUp) return windUp;

      if (monster.spells && monster.spells.length > 0 && monster.spellCooldown <= 0) {
        const chosenSpell = chooseSpell(engine, monster, player);
        // A flight that a corner would stop: it closes in for a clear shot instead (step 4).
        if (castWouldReach(engine, monster, chosenSpell, player.position)) {
          startSpellCooldown(monster);
          monster.intent = { type: 'attack', targetTile: { x: player.x, y: player.y }, turnsRemaining: 0 };
          return new CastSpellAction(monster, chosenSpell, player.x, player.y);
        }
      }

      // Screened and between casts: keep out of reach behind the melee ally, and wait to cast.
      if (screened && hasSpells) {
        monster.intent = { type: 'attack', targetTile: { x: player.x, y: player.y }, turnsRemaining: 0 };
        const backStep = chebyshevDist < 3 ? findFleeStep(engine.map, actor.position, player.position) : null;
        return backStep ? new MovementAction(actor, backStep.x - actor.x, backStep.y - actor.y) : new WaitAction(actor);
      }
    }

    // An archer at distance 2 keeps backing off toward its range; it closing in from there
    // took it back to 1 and away again, forever, never shooting (R-ai-13).
    if (chebyshevDist === 2 && !hasSpells) {
      const backStep = findFleeStep(engine.map, actor.position, player.position);
      if (backStep) {
        monster.intent = { type: 'attack', targetTile: { x: player.x, y: player.y }, turnsRemaining: 0 };
        return new MovementAction(actor, backStep.x - actor.x, backStep.y - actor.y);
      }
    }

    // 3. Piercing Snipe (range 3-7 with LOS, or 2 with nowhere left to back off to): the shot
    // of a ranged monster with no spells, an archer. A caster on cooldown never draws a
    // bowstring; it closes in to fight (step 4).
    if (chebyshevDist >= 2 && chebyshevDist <= 7 && hasLos && !hasSpells) {
      const dangerTiles = computeDangerTiles(actor.position, player.position, 'line', engine.map, 7);
      return new WindUpDeclareAction(
        monster,
        { x: player.x, y: player.y },
        'Piercing Snipe',
        `${actor.name} draws an immense bowstring taut, aiming a Piercing Snipe!`,
        {
          targetTiles: dangerTiles,
          pattern: 'line',
          turnsRemaining: 1,
          // Was 2.8: a third of a level-6 hero's HP from range (owner asked it softened).
          multiplier: 1.8,
        }
      );
    }

    // 4. Close in: into casting range, or to fight while the spells cool down
    const approach = approachAction(engine, monster, player);
    if (approach) return approach;

    monster.intent = { type: 'idle', turnsRemaining: 0 };
    return new WaitAction(actor);
  }
}

export class ImmobileTurretStrategy implements AIStrategy {
  public readonly id = 'immobile_turret';
  public readonly name = 'Immobile Turret';
  public readonly holdsGround = true;

  public decideAction(actor: Actor, engine: GameEngine): Action {
    const monster = actor as Monster;
    const player = selectAttackTarget(engine, actor);
    const dist = Math.hypot(actor.x - player.x, actor.y - player.y);
    const chebyshevDist = Math.max(Math.abs(actor.x - player.x), Math.abs(actor.y - player.y));

    // Never moves. If target in range and LOS, fire/cast or melee attack!
    if (chebyshevDist <= 1) {
      monster.intent = { type: 'attack', targetTile: { x: player.x, y: player.y }, turnsRemaining: 0 };
      return new MeleeAttackAction(actor, player);
    }

    // A wind-up or a cast needs a target it can see and perceives: casting at a wall wasted the
    // spell and logged an unseen turret's name to the hero (R-ai-11), and a blinded turret, or
    // one whose target hid in dense steam, still aimed its blast at it (B5).
    const inSight = hasLineOfSight(engine, actor.position, player.position) && perceives(engine, monster, player);
    if (inSight) {
      const windUp = telegraphedAbilityAction(engine, monster, player, chebyshevDist);
      if (windUp) return windUp;
    }

    if (dist <= 6 && inSight) {
      const chosenSpell = monster.spells?.length && monster.spellCooldown <= 0 ? chooseSpell(engine, monster, player) : undefined;
      if (chosenSpell && castWouldReach(engine, monster, chosenSpell, player.position)) {
        startSpellCooldown(monster);
        monster.intent = { type: 'attack', targetTile: { x: player.x, y: player.y }, turnsRemaining: 0 };
        return new CastSpellAction(monster, chosenSpell, player.x, player.y);
      }
    }

    monster.intent = { type: 'idle', turnsRemaining: 0 };
    return new WaitAction(actor);
  }
}

export class FleeingCowardStrategy implements AIStrategy {
  public readonly id = 'fleeing_coward';
  public readonly name = 'Fleeing Coward';

  public decideAction(actor: Actor, engine: GameEngine): Action {
    const monster = actor as Monster;
    const player = selectAttackTarget(engine, actor);
    const dist = Math.hypot(actor.x - player.x, actor.y - player.y);
    const chebyshevDist = Math.max(Math.abs(actor.x - player.x), Math.abs(actor.y - player.y));

    // If monster has flee threshold and is currently healthy, advance to attack
    const isWounded =
      monster.fleeHealthPercent != null && monster.fleeHealthPercent > 0
        ? monster.hp <= Math.floor(monster.maxHp * monster.fleeHealthPercent)
        : true;

    if (isWounded) {
      if (dist <= 8) {
        const flight = fleeAction(engine, monster, player.position);
        if (flight) {
          monster.intent = { type: 'fleeing', turnsRemaining: 0 };
          return flight;
        }
        // Trapped / cornered: fight back if the hero is in reach, else stand at bay
        if (chebyshevDist <= 1) {
          monster.intent = { type: 'attack', targetTile: { x: player.x, y: player.y }, turnsRemaining: 0 };
          return new MeleeAttackAction(actor, player);
        }
        monster.intent = { type: 'fleeing', turnsRemaining: 0 };
        return new WaitAction(actor);
      }
    } else {
      // Healthy coward: attack if adjacent, else advance
      if (chebyshevDist <= 1) {
        monster.intent = { type: 'attack', targetTile: { x: player.x, y: player.y }, turnsRemaining: 0 };
        return new MeleeAttackAction(actor, player);
      }
      const approach = approachAction(engine, monster, player);
      if (approach) return approach;
    }

    monster.intent = { type: 'idle', turnsRemaining: 0 };
    return new WaitAction(actor);
  }
}

/**
 * The wind-up of the telegraphed ability content declares on the monster's definition, when it
 * is ready, in range and its chance comes up (§3, No Engine Creep: the engine supplies the
 * wind-up mechanism; the name, flavour and shape are data). Line of sight is the caller's check.
 */
function telegraphedAbilityAction(engine: GameEngine, monster: Monster, target: Entity, chebyshevDist: number): Action | null {
  const ability = getMonsterDefinition(monster.definitionId)?.telegraphedAbility;
  if (
    !ability ||
    !monster.spells?.includes(ability.requiresSpellId) ||
    monster.spellCooldown > 0 ||
    chebyshevDist > ability.range ||
    engine.rng() >= ability.chance
  ) {
    return null;
  }
  monster.spellCooldown = ability.cooldown;
  const dangerTiles = computeDangerTiles(monster.position, target.position, ability.pattern, engine.map, ability.range, ability.radius);
  return new WindUpDeclareAction(monster, { x: target.x, y: target.y }, ability.name, ability.message.replace('{monster}', monster.name), {
    targetTiles: dangerTiles,
    pattern: ability.pattern,
    turnsRemaining: 1,
    multiplier: ability.multiplier,
    element: ability.element,
    spawnSurface: ability.spawnSurface,
  });
}

/** How near a caster a melee ally must be to screen it (Chebyshev tiles). */
const SCREEN_RADIUS = 6;

/**
 * Whether an awake melee ally screens a caster from its target: one of its faction within
 * SCREEN_RADIUS of it, not running, not a caster or turret itself, and at least as near the target
 * as the caster is (Q14, "casters stay behind melee monsters"). A bounded box scan (§6).
 */
function hasMeleeScreen(engine: GameEngine, caster: Monster, target: Entity, casterDist: number): boolean {
  const { map } = engine;
  for (let y = Math.max(0, caster.y - SCREEN_RADIUS); y <= Math.min(map.height - 1, caster.y + SCREEN_RADIUS); y++) {
    for (let x = Math.max(0, caster.x - SCREEN_RADIUS); x <= Math.min(map.width - 1, caster.x + SCREEN_RADIUS); x++) {
      for (const ally of map.getEntitiesAt(x, y)) {
        if (ally === caster || ally.type !== 'monster' || !ally.isAlive() || ally.faction !== caster.faction) continue;
        const other = ally as Monster;
        if (other.aiState === 'sleeping' || other.aiState === 'fleeing') continue;
        const routine = AIRegistry.get(other.aiRoutineId ?? other.aiType);
        if (!routine || routine.id === KITING_RANGED_ID || routine.holdsGround) continue;
        if (Math.max(Math.abs(other.x - target.x), Math.abs(other.y - target.y)) <= casterDist) return true;
      }
    }
  }
  return false;
}

/**
 * Whether a spell hurts its target, rather than only hindering it (a slow, a paralysis). A spell
 * the registry doesn't know is assumed to hurt, as every caster spell once was.
 */
function dealsDamage(spell: SpellDefinition | undefined): boolean {
  if (!spell) return true;
  return spell.effects.some((effect) => effect.type === 'damage');
}

/** The status a spell inflicts, if it is a hindering spell. */
function spellStatus(spell: SpellDefinition | undefined): string | undefined {
  return spell?.statusAffliction?.type;
}

/**
 * The spell a caster (a kiting caster or a turret) casts at `target`: the one its content prefers
 * (`preferredSpell`), else the first that does something, skipping one whose status the target
 * already suffers.
 */
function chooseSpell(engine: GameEngine, monster: Monster, target: Entity): string {
  const preferred = preferredSpell(engine, monster, target);
  if (preferred) return preferred;
  const useful = monster.spells.find((id) => {
    const status = spellStatus(engine.registries.spells.get(id));
    return !status || !target.statusManager.hasStatus(status);
  });
  return useful ?? monster.spells[0];
}

/** A monster's step toward the target it perceives (`stepTowardAction`). Null when there is no way. */
function approachAction(engine: GameEngine, monster: Monster, target: Entity): Action | null {
  const step = stepTowardAction(engine, monster, target.position);
  if (step instanceof MovementAction) {
    monster.intent = { type: 'attack', targetTile: { x: target.x, y: target.y }, turnsRemaining: 0 };
  }
  return step;
}

/** A living foe of `actor` it may strike: a pacified one is left be, as a blow would wake it. */
function isEngageableFoe(actor: Actor, other: Entity): boolean {
  return other !== actor && other.isAlive() && actor.isHostileTo(other) && !other.statusManager.hasStatus('pacified');
}

/** Shared by the routines of the hero's side below. */
function findAdjacentHostile(engine: GameEngine, actor: Actor, around: Entity = actor): Entity | undefined {
  for (let dy = -1; dy <= 1; dy++) {
    for (let dx = -1; dx <= 1; dx++) {
      if (dx === 0 && dy === 0) continue;
      const other = engine.map.getEntityAt(around.x + dx, around.y + dy);
      if (other && isEngageableFoe(actor, other)) return other;
    }
  }
  return undefined;
}

/** How far round an ally walks to a foe within its seek radius, in multiples of that radius. */
const SEEK_WALK_FACTOR = 3;

/**
 * The tiles an ally's search for a foe within `seekRadius` may visit: the square around it out to
 * SEEK_WALK_FACTOR times that radius, so a foe 6 tiles off is still found some 18 tiles round.
 */
export function seekSearchBudget(seekRadius: number): number {
  return (2 * SEEK_WALK_FACTOR * seekRadius + 1) ** 2;
}

/** A foe an ally goes for, and its first step on the way. */
interface FoeInReach {
  foe: Entity;
  step: Position;
}

/**
 * The foe within `seekRadius` (straight-line) nearest `actor` by walking, and the first step
 * there: a foe it cannot reach doesn't hide a farther one it can. The search is bounded
 * (`seekSearchBudget`), and skipped when no foe is in that radius at all.
 */
function nearestFoeInReach(engine: GameEngine, actor: Actor, seekRadius: number): FoeInReach | null {
  if (!findNearestHostileActor(engine, actor, seekRadius)) return null;
  const radiusSq = seekRadius * seekRadius;
  const foeOn = (x: number, y: number) =>
    (x - actor.x) ** 2 + (y - actor.y) ** 2 <= radiusSq ? engine.map.getEntitiesAt(x, y).find((e) => isEngageableFoe(actor, e)) : undefined;
  const path = findPathToNearest(engine.map, actor.position, (x, y) => foeOn(x, y) !== undefined, true, seekSearchBudget(seekRadius));
  const last = path.at(-1);
  const foe = last && foeOn(last.x, last.y);
  return foe ? { foe, step: path[0] } : null;
}

/** A foe at the hero's side, and the first step toward it, for a stance that waits for foes. */
function foeAtHeroInReach(engine: GameEngine, actor: Actor): FoeInReach | null {
  const foe = findAdjacentHostile(engine, actor, engine.player);
  // A bounded search (PURSUIT_SEARCH_BUDGET): a foe behind a wall costs a capped search, not the floor.
  const step = foe ? findPath(engine.map, actor.position, foe.position, true, PURSUIT_SEARCH_BUDGET)[0] : undefined;
  return foe && step ? { foe, step } : null;
}

/**
 * What an actor on the hero's side does: strike an adjacent foe; otherwise walk to the nearest
 * foe it can reach within `seekRadius` (0: only a foe next to the hero); otherwise close on the
 * hero once farther than `followDistance`; otherwise wait.
 */
function guardHeroAction(actor: Actor, engine: GameEngine, followDistance: number, seekRadius: number): Action {
  const monster = actor as Monster;
  const player = engine.player;
  if (!player.isAlive()) return new WaitAction(actor);

  const adjacentHostile = findAdjacentHostile(engine, actor);
  if (adjacentHostile) {
    monster.intent = { type: 'attack', targetTile: { x: adjacentHostile.x, y: adjacentHostile.y }, turnsRemaining: 0 };
    return new MeleeAttackAction(actor, adjacentHostile);
  }

  // A stance that waits for foes still steps in to strike one that is at the hero. A foe it has
  // no way to reach doesn't hold it: it goes for another, or keeps with the hero.
  const seek = seekRadius > 0 ? nearestFoeInReach(engine, actor, seekRadius) : foeAtHeroInReach(engine, actor);
  const chebyshevToPlayer = Math.max(Math.abs(actor.x - player.x), Math.abs(actor.y - player.y));
  if (seek) {
    const { foe, step } = seek;
    const tile = engine.map.getTile(step.x, step.y);
    if (tile && isOpenableDoor(tile)) {
      return new OpenDoorAction(actor, step.x, step.y);
    }
    monster.intent = { type: 'attack', targetTile: { x: foe.x, y: foe.y }, turnsRemaining: 0 };
    return new MovementAction(actor, step.x - actor.x, step.y - actor.y);
  }

  // Close on the hero the way a hostile monster closes on its goal: a bounded path of its own
  // when near, the floor's shared distance field when far.
  const follow = chebyshevToPlayer > followDistance ? stepTowardAction(engine, monster, player.position) : null;
  if (follow) {
    monster.intent = { type: 'idle', turnsRemaining: 0 };
    return follow;
  }

  monster.intent = { type: 'idle', turnsRemaining: 0 };
  return new WaitAction(actor);
}

/**
 * Companions & Pet Progression (docs/architecture/content-companions.md): follow the player within
 * 2 tiles and auto-attack an adjacent hostile. Generic over any `faction: 'player'` actor with
 * this aiRoutineId — not aware of the `Companion` class specifically. This is the default
 * 'balanced' archetype (`Companion.setArchetype`); 'bodyguard' and 'skirmisher' below are
 * trainer-taught (Phase 2) variants. A hostile monster goes for the companion when it sees it
 * nearer than the hero (`ai/targetSelection.ts`).
 */
export class CompanionFollowStrategy implements AIStrategy {
  public readonly id = 'companion_follow';
  public readonly name = 'Companion Follow & Assist';

  public decideAction(actor: Actor, engine: GameEngine): Action {
    return guardHeroAction(actor, engine, 2, 0);
  }
}

/**
 * Bodyguard archetype (docs/architecture/content-companions.md Phase 2): hugs the player at
 * 1 tile instead of 2. No mechanic here forces monsters to attack it — staying adjacent to the
 * player simply makes the companion likelier to be the nearest of the hero's side a monster sees.
 */
export class CompanionBodyguardStrategy implements AIStrategy {
  public readonly id = 'companion_bodyguard';
  public readonly name = 'Companion Bodyguard';

  public decideAction(actor: Actor, engine: GameEngine): Action {
    return guardHeroAction(actor, engine, 1, 0);
  }
}

/**
 * Skirmisher archetype (docs/architecture/content-companions.md Phase 2): a much looser leash
 * (5 tiles) and, unlike the other two archetypes, will proactively path toward a hostile within
 * 6 tiles even before it's adjacent, rather than waiting for one to come to it. Deals more
 * independent damage but spends more time away from the player than the bodyguard archetype does.
 */
export class CompanionSkirmisherStrategy implements AIStrategy {
  public readonly id = 'companion_skirmisher';
  public readonly name = 'Companion Skirmisher';

  public decideAction(actor: Actor, engine: GameEngine): Action {
    return guardHeroAction(actor, engine, 5, 6);
  }
}

/**
 * Every other creature on the hero's side (a friendly summon, a raised foe): goes for the
 * nearest foe within 6 tiles and otherwise keeps within 2 of the hero. MonsterAI.decideAction
 * runs it for any `faction: 'player'` monster that is not the companion, whatever its own
 * routine, so a pack monster summoned as a friend never turns its own attacks on the hero.
 */
export class AllyStrategy implements AIStrategy {
  public readonly id = 'ally';
  public readonly name = 'Ally';

  public decideAction(actor: Actor, engine: GameEngine): Action {
    return guardHeroAction(actor, engine, 2, 6);
  }
}

export function registerDefaultAIStrategies(): void {
  AIRegistry.register(new AggressiveMeleeStrategy());
  AIRegistry.register(new KitingRangedStrategy());
  AIRegistry.register(new ImmobileTurretStrategy());
  AIRegistry.register(new FleeingCowardStrategy());
  AIRegistry.register(new CompanionFollowStrategy());
  AIRegistry.register(new CompanionBodyguardStrategy());
  AIRegistry.register(new CompanionSkirmisherStrategy());
  AIRegistry.register(new AllyStrategy());
}

registerDefaultAIStrategies();
