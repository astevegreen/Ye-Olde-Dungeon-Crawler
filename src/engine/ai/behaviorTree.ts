import type { Action } from '../actions/action';
import { MeleeAttackAction, WindUpExecuteAction } from '../actions/combat';
import { WaitAction } from '../actions/wait';
import { DrinkPotionAction, ZapWandAction } from '../actions/spell-actions';
import { PotionItem, WandItem } from '../items/consumables';
import type { GameEngine } from '../engine';
import type { Monster } from '../entities/monster';
import { AiBehaviorRegistry, type AiBehaviorStrategy } from './aiBehaviorRegistry';
import { AIRegistry, type AIStrategy } from './aiRegistry';
import { BUILTIN_AI_TYPES } from '../bestiary/monsterDefinitions';
import { selectAttackTarget } from './targetSelection';
import { bondCompanion, growCompanion } from '../combat/lastStand';
import { flightRecorder } from '../debug/flightRecorder';
import { huntUnseenAction, rememberTarget } from './pursuit';
import { callForHelp, fleeAction } from './flight';
import { hasLineOfSight, perceives } from './perception';

/**
 * A legacy behavior id (`BUILTIN_AI_TYPES`): it names a current strategy (`LEGACY_AI_ALIASES`), and
 * runs it. A monster whose `aiRoutineId` matches nothing falls back on its `aiType` through here, so a
 * typo'd routine plays as the routine its type names rather than an older copy of it.
 */
class LegacyAliasBehavior implements AiBehaviorStrategy {
  public constructor(
    public readonly id: string,
    public readonly name: string
  ) {}

  public decideAction(monster: Monster, engine: GameEngine): Action {
    // With its strategy unregistered the registry hands back this behavior itself: the default runs.
    const named: unknown = AIRegistry.get(this.id);
    const strategy = named && !(named instanceof LegacyAliasBehavior) ? (named as AIStrategy) : AIRegistry.getDefault();
    const res = strategy.decideAction(monster, engine);
    return 'action' in res ? res.action : res;
  }
}

export function registerDefaultAiBehaviors(): void {
  AiBehaviorRegistry.register(new LegacyAliasBehavior(BUILTIN_AI_TYPES.MELEE, 'Melee'));
  AiBehaviorRegistry.register(new LegacyAliasBehavior(BUILTIN_AI_TYPES.CASTER, 'Tactical Caster'));
  AiBehaviorRegistry.register(new LegacyAliasBehavior(BUILTIN_AI_TYPES.BRUTE, 'Brute'));
  AiBehaviorRegistry.register(new LegacyAliasBehavior(BUILTIN_AI_TYPES.COWARD, 'Coward'));
}

registerDefaultAiBehaviors();
AiBehaviorRegistry.setDefaultRegistrar(registerDefaultAiBehaviors);

export class MonsterAI {
  public static decideAction(monster: Monster, engine: GameEngine): Action {
    // A neutral monster (Entity.setFaction) holds its place: the default target is the
    // player whatever the faction, so without this it would still close in.
    if (!monster.isAlive() || monster.faction === 'neutral') {
      return new WaitAction(monster);
    }
    // A pacified one has laid down its arms: no blow, and no wind-up left to land.
    if (monster.statusManager.hasStatus('pacified')) {
      monster.interruptWindUp();
      return new WaitAction(monster);
    }

    // Any other creature on the hero's side (a friendly summon, a raised foe) runs the ally
    // routine whatever its own: the steps below aim at the player when they find no foe.
    if (monster.faction === 'player' && monster !== engine.companion) {
      const ally = AIRegistry.get('ally');
      if (ally) {
        const res = ally.decideAction(monster, engine);
        return 'action' in res ? res.action : res;
      }
    }

    // The hero's bond with its companion (Beast-Friend) takes hold on the companion's turn.
    // So does its growth with the hero's level (a summon, a revival or a level it missed).
    if (monster === engine.companion) {
      bondCompanion(engine, monster);
      growCompanion(engine, monster);
    }

    const player = selectAttackTarget(engine, monster);
    if (!player.isAlive()) {
      return new WaitAction(monster);
    }

    // 0. Active Wind-Up Attack resolution
    if (monster.intent?.type === 'windup' && monster.intent.targetTile) {
      if (monster.intent.turnsRemaining > 0) {
        monster.intent.turnsRemaining -= 1;
      }

      // A fast monster may act twice before the hero does: the strike waits until the hero
      // has had a turn since the warning (an intent saved without the field strikes as before).
      const declaredOnTurn = monster.intent.declaredOnTurn;
      const heroHasActed = declaredOnTurn === undefined || engine.turnCount !== declaredOnTurn;
      if (monster.intent.turnsRemaining === 0 && heroHasActed) {
        const targetTile = { ...monster.intent.targetTile };
        const ability = monster.intent.abilityName ?? 'Power Slam';
        const mult = monster.intent.multiplier ?? (monster.aiType === BUILTIN_AI_TYPES.BRUTE ? 2.5 : 2.0);
        return new WindUpExecuteAction(monster, targetTile, ability, mult, {
          targetTiles: monster.intent.targetTiles,
          pattern: monster.intent.pattern,
          multiplier: mult,
          element: monster.intent.element,
          spawnSurface: monster.intent.spawnSurface,
          pushImpulse: monster.intent.pushImpulse,
        });
      } else {
        // Still winding up
        return new WaitAction(monster);
      }
    }

    // Decrement spell cooldown if active
    if (monster.spellCooldown > 0) {
      monster.spellCooldown -= 1;
    }

    const chebyshevDist = Math.max(Math.abs(monster.x - player.x), Math.abs(monster.y - player.y));
    const dist = Math.hypot(monster.x - player.x, monster.y - player.y);
    const hasLos = dist <= 8 && hasLineOfSight(engine, monster.position, player.position);

    // 1. Sleeping state check. A sleeper the hero sees within the hero's own radius was
    // already woken by `updateFov`; here it wakes only by its own sight of the target. (Being
    // in the hero's view woke it from anywhere on a lit map, past that radius: R-ai-10, §6.)
    if (monster.aiState === 'sleeping') {
      // The hero's wake radius may keep it asleep though it sees (Shadow-Walker, Reaver; ADR-0014).
      if (hasLos && monster.wakesOnSight(engine)) {
        monster.aiState = 'hunting';
      } else {
        monster.intent = { type: 'idle', turnsRemaining: 0 };
        return new WaitAction(monster);
      }
    }

    // 1.5. Symmetrical Item & Consumable Evaluation
    const carriedItems = monster.getItems();
    if (carriedItems.length > 0) {
      // Low HP Healing Consumable (< 30% HP)
      if (monster.hp <= Math.floor(monster.maxHp * 0.3)) {
        const healPotion = carriedItems.find(
          (i): i is PotionItem => i instanceof PotionItem && i.effects.some((e) => e.type === 'restore_hp')
        );
        if (healPotion) {
          return new DrinkPotionAction(monster, healPotion);
        }
      }

      // Offensive Wand usage in range and line-of-sight, at a target it is hostile to and
      // perceives: a companion carrying the hero's wand never aims it at the hero, and a
      // blinded wielder doesn't zap at what it cannot see.
      if (hasLos && monster.isHostileTo(player) && perceives(engine, monster, player)) {
        const wand = carriedItems.find(
          (i): i is WandItem => i instanceof WandItem && i.canZap()
        );
        if (wand) {
          return new ZapWandAction(monster, wand, player.x, player.y);
        }
      }
    }

    const requestedRoutineId = monster.aiRoutineId ?? monster.aiType;
    const routine = AIRegistry.get(requestedRoutineId);

    // 1.75. Memory (Q14): a hostile monster knows where its target is only while it perceives
    // it; otherwise it hunts where it last did (step 3.5). A companion always knows its hero.
    const sensed = monster.isHostileTo(player) ? rememberTarget(engine, monster, player) : true;

    // 2. Fleeing / Morale check. A monster whose routine never moves (a turret) never flees.
    if (
      !routine?.holdsGround &&
      monster.fleeHealthPercent > 0 &&
      monster.hp <= Math.floor(monster.maxHp * monster.fleeHealthPercent)
    ) {
      if (monster.aiState !== 'fleeing') callForHelp(engine, monster);
      monster.aiState = 'fleeing';
    } else if (
      monster.aiState === 'fleeing' &&
      monster.hp > Math.floor(monster.maxHp * monster.fleeHealthPercent)
    ) {
      monster.aiState = 'hunting';
    }

    // 3. Fleeing behavior
    if (monster.aiState === 'fleeing') {
      monster.intent = { type: 'fleeing', targetTile: { x: player.x, y: player.y }, turnsRemaining: 0 };
      const flight = fleeAction(engine, monster, player.position);
      if (flight) return flight;
      // If cornered with nowhere to run, turn and fight
      if (chebyshevDist <= 1) {
        return new MeleeAttackAction(monster, player);
      }
      // Cornered at a distance: stand at bay. Handing over to the routine stepped it toward
      // the hero, where a flee step opened again, so it jittered back and forth.
      return new WaitAction(monster);
    }

    // 3.5. Out of its senses: go where it last perceived its target and search there. A routine
    // that never moves (a turret) just keeps its post.
    if (!sensed && !routine?.holdsGround) {
      return huntUnseenAction(engine, monster);
    }

    // Check if monster has an aiRoutineId registered in AIRegistry
    if (routine) {
      const res = routine.decideAction(monster, engine);
      return 'action' in res ? res.action : res;
    }

    // Delegate to legacy strategy. Reaching here means requestedRoutineId matched no
    // AIRegistry entry, alias, or legacy AiBehaviorRegistry strategy — a content bug
    // (typo'd aiRoutineId/aiType). Warn once per monster instance rather than every
    // turn, since this runs on the monster-turn path (isolated per-turn by
    // GameEngine.processMonsterAction) and would otherwise spam a flight-recorder
    // entry for the monster's whole life. A warning is only recorded: it throws nothing,
    // counts as no caught exception and raises no pipelineError banner.
    const strategy = AiBehaviorRegistry.get(monster.aiType) ?? AiBehaviorRegistry.getDefault();
    if (!warnedFallbackMonsterIds.has(monster.id)) {
      warnedFallbackMonsterIds.add(monster.id);
      flightRecorder.recordWarning(
        `Monster '${monster.id}' has no registered AI routine for '${requestedRoutineId}'; using fallback strategy '${strategy.id}' instead.`,
        {
          source: 'MonsterAI.decideAction',
          entityId: monster.id,
          definitionId: monster.definitionId,
          requestedRoutineId,
          aiType: monster.aiType,
          fallbackStrategyId: strategy.id,
        }
      );
    }
    return strategy.decideAction(monster, engine);
  }
}

/**
 * Tracks monster IDs that have already logged a fallback-strategy warning so a
 * misconfigured monster's every turn doesn't spam the flight recorder for its whole
 * lifetime. The warning never reaches the player: only a caught exception sets
 * `pipelineError`, which `src/main.ts` shows through `DiagnosticModal.showError`.
 * Exported for test teardown; safe to clear freely since it's advisory-only.
 */
const warnedFallbackMonsterIds = new Set<string>();
export function resetAiFallbackWarnings(): void {
  warnedFallbackMonsterIds.clear();
}
