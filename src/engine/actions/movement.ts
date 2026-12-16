import type { ActionResult } from '../types';
import { BASE_ACTION_COST } from '../types';
import type { Entity } from '../entities/entity';
import type { GameEngine } from '../engine';
import type { Action } from './action';
import { MeleeAttackAction } from './combat';
import { OpenDoorAction } from './door';
import { NPC } from '../entities/npc';
import { ExecuteChoiceAction } from './choiceAction';
import { evaluatePredicate } from '../predicates/predicateEvaluator';
import type { Player } from '../entities/player';
import { Monster } from '../entities/monster';
import { HookDispatcher } from '../hooks/hookDispatcher';
import { revealSecretDoor } from './search';
import { meetTile, meetTileAfterHold, openChoice } from './tileMeeting';
import { isPrologueHoldingChoices } from '../quest/prologue';
import { burnOnSacredGround } from '../combat/sacredGround';
import { productWorn, wornModifiers } from '../items/wornModifiers';
import { strikeTempWall } from '../surfaces/tempWalls';
import { StairsReach } from '../dungeon/spawnSites';

/** Tile type identifier for shallow water terrain that imposes a movement energy penalty. */
const SHALLOW_WATER_TILE = 'shallow_water';

/**
 * The burden (carried weight / carrying Strength) a pinned hero was last told about, for a
 * change that takes no action and logs nothing. Log text only, never simulation state, so it
 * is not saved: a reload tells the hero once more.
 */
const pinnedBurdenTold = new WeakMap<Entity, string>();

export class MovementAction implements Action {
  public readonly entity: Entity;
  public readonly dx: number;
  public readonly dy: number;

  constructor(entity: Entity, dx: number, dy: number) {
    this.entity = entity;
    this.dx = dx;
    this.dy = dy;
  }

  public perform(engine: GameEngine): ActionResult {
    if (!this.entity.isAlive()) {
      return {
        success: false,
        cost: 0,
        message: `${this.entity.name} cannot move while defeated.`,
      };
    }

    if (!this.entity.canMove()) {
      // Only the hero carries a burden: a monster that cannot move is dead, held or stunned,
      // and says nothing here (the status that holds it has its own line).
      if (this.entity.type !== 'player') return { success: false, cost: 0 };
      const message = `${this.entity.name} is overburdened and cannot move!`;
      // The hero hears it once, with the way out, not on every key: a press straight after
      // the last one (no other action, no other log line, the same burden) stays quiet.
      const player = this.entity as Player;
      const burden = `${player.inventory.totalWeight()}/${player.carryStrength}`;
      const hinted = `${message} Drop something to move again.`;
      const pressedAgain =
        pinnedBurdenTold.get(player) === burden &&
        engine.lastActionResult?.message === hinted &&
        engine.messages.at(-1) === hinted;
      if (!pressedAgain) {
        pinnedBurdenTold.set(player, burden);
        engine.log(hinted);
      }
      return { success: false, cost: 0, message: hinted };
    }

    if (this.dx === 0 && this.dy === 0) {
      return {
        success: false,
        cost: 0,
        message: `${this.entity.name} stays in place.`,
      };
    }

    const targetX = this.entity.x + this.dx;
    const targetY = this.entity.y + this.dy;

    // 1. Map Boundary Collision Check
    if (!engine.map.inBounds(targetX, targetY)) {
      const message = `${this.entity.name} cannot move beyond the edge of the world.`;
      engine.log(message);
      return {
        success: false,
        cost: 0,
        message,
      };
    }

    // A monster on the hero's side (the companion) or a neutral one (Entity.setFaction)
    // that the hero walks into is lifted off the map for the step and put back where the
    // hero stood, so the two trade places and neither walls off a one-tile corridor. Every
    // exit below puts it back.
    const fromX = this.entity.x;
    const fromY = this.entity.y;
    let steppedAside: Monster | null = null;
    const putBack = (x: number, y: number): void => {
      if (!steppedAside) return;
      steppedAside.setPosition(x, y);
      engine.map.addEntity(steppedAside);
      steppedAside = null;
    };

    // 2. Entity Collision Check (Bump-Attack vs Hostile, or Talk to NPC)
    const targetEntity = engine.map.getEntityAt(targetX, targetY, this.entity.planeId);
    if (targetEntity) {
      if (this.entity.isHostileTo(targetEntity)) {
        // Automatically trigger bump-attack
        const attackAction = new MeleeAttackAction(this.entity, targetEntity);
        return attackAction.perform(engine);
      } else if (
        this.entity.type === 'player' &&
        targetEntity instanceof Monster &&
        (targetEntity.faction === 'neutral' || targetEntity.faction === 'player')
      ) {
        steppedAside = targetEntity;
        engine.map.removeEntity(targetEntity);
      } else {
        if (this.entity.type === 'player' && targetEntity instanceof NPC) {
          // An NPC with a choice opens it (NpcConfig.choiceId); it never resolves.
          const npcChoice = targetEntity.choiceId ? engine.manifest?.choices?.[targetEntity.choiceId] : undefined;
          if (npcChoice && engine.onChoiceInteract) {
            openChoice(engine, npcChoice, (optionId: string) => {
              engine.handlePlayerAction(new ExecuteChoiceAction(this.entity as Player, npcChoice, optionId));
            });
          } else {
            engine.interactWithNpc(targetEntity);
          }
          return {
            success: true,
            cost: 0,
            message: `Spoke with ${targetEntity.name}.`,
          };
        }
        const message = `${this.entity.name} cannot move onto friendly ${targetEntity.name}.`;
        engine.log(message);
        return {
          success: false,
          cost: 0,
          message,
        };
      }
    }

    // 3. Tile Passability Collision Check
    const tile = engine.map.getTile(targetX, targetY);
    const isWalkable = tile ? (tile.walkable ?? tile.passable) : false;
    if (!tile || !isWalkable) {
      // Auto-resolve OpenDoorAction on bump into closed doors (orthogonal & diagonal)
      putBack(targetX, targetY);
      // A bump at a temporary wall is a blow at it (P-35).
      if (engine.map.tempWalls.has(targetX, targetY)) return strikeTempWall(engine, this.entity, targetX, targetY);
      if (tile && (tile.isClosedDoor || tile.type === 'door_closed')) {
        const openAction = new OpenDoorAction(this.entity, targetX, targetY);
        return openAction.perform(engine);
      }

      let desc = 'obstacle';
      if (tile) {
        if (tile.type === 'wall' || tile.name.toLowerCase().includes('wall')) {
          desc = 'wall';
        } else {
          desc = tile.name.toLowerCase();
        }
      }
      const message = `${this.entity.name} bumps into a ${desc}.`;
      engine.log(message);
      return {
        success: false,
        cost: 0,
        message,
      };
    }

    // 4. Valid Movement
    const moved = engine.map.moveEntity(this.entity, targetX, targetY);
    if (!moved) {
      putBack(targetX, targetY);
      return {
        success: false,
        cost: 0,
        message: `Failed to move ${this.entity.name}.`,
      };
    }

    if (steppedAside) {
      const passed = steppedAside as Monster;
      engine.log(passed.faction === 'player' ? `You trade places with ${passed.name}.` : `${passed.name} stands aside and lets you pass.`);
      putBack(fromX, fromY);
    }

    const destTile = engine.map.getTile(targetX, targetY);
    const baseCost = destTile?.type === SHALLOW_WATER_TILE ? BASE_ACTION_COST + 50 : BASE_ACTION_COST;
    const cost = this.entity.getActionCost(baseCost);
    this.entity.consumeEnergy(cost);
    if (destTile?.type === SHALLOW_WATER_TILE && this.entity.type === 'player') {
      engine.log('You wade through the cold shallow water (+50 move energy cost).');
    }

    // 5. Active Trap Check. A trap that kills the mover or carries it off (a teleport rune)
    // ends the step: what follows (the tile's surface, perception round it, its stairs or
    // altar) belongs to a tile the mover has left.
    const trap = engine.map.getTrapAt(targetX, targetY);
    if (trap && !trap.disarmed) {
      const trapMessage = trap.trigger(this.entity, engine);
      if (!this.entity.isAlive() || this.entity.x !== targetX || this.entity.y !== targetY) {
        return { success: true, cost, message: trapMessage };
      }
    }

    // 5b. Surface Grid Step Effects (Ice Slide, Acid Burn, etc.)
    if (engine.surfaces) {
      const { energyPenalty } = engine.surfaces.handleEntityStep(
        this.entity,
        targetX,
        targetY,
        this.dx,
        this.dy,
        engine
      );
      if (energyPenalty > 0) {
        this.entity.consumeEnergy(energyPenalty);
      }
    }

    // 5b2. Holy ground burns a bearer of a `sacredGroundBurn` item (Hel-touched) on arrival.
    if (burnOnSacredGround(engine, this.entity).killed && !this.entity.isAlive()) {
      return { success: true, cost, message: `${this.entity.name} was consumed by holy ground!` };
    }

    // 5b3. Trickster's Step: every Nth step blinks the bearer 2–4 tiles. The count lives in a
    // world counter keyed by the modifier, so it survives a save. Several pieces count each
    // step once, the most frequent piece's count (owner, P-36: two pieces flung twice as often).
    const blinker = wornModifiers(this.entity)
      .filter((mod) => mod.blinkEverySteps && mod.blinkRange)
      .sort((a, b) => a.blinkEverySteps! - b.blinkEverySteps!)[0];
    for (const mod of blinker ? [blinker] : []) {
      const key = `steps:${mod.id}`;
      if (engine.modifyWorldCounter(key, 1) < mod.blinkEverySteps!) continue;
      engine.modifyWorldCounter(key, -engine.getWorldCounter(key));
      const [lo, hi] = mod.blinkRange!;
      const spots: Array<{ x: number; y: number }> = [];
      for (let dy = -hi; dy <= hi; dy++) {
        for (let dx = -hi; dx <= hi; dx++) {
          const d = Math.max(Math.abs(dx), Math.abs(dy));
          const bx = this.entity.x + dx;
          const by = this.entity.y + dy;
          if (d < lo || d > hi || !engine.map.inBounds(bx, by) || !engine.map.isPassable(bx, by) || engine.map.getEntityAt(bx, by)) continue;
          spots.push({ x: bx, y: by });
        }
      }
      // The hero is never flung where no staircase can be walked to (a barred cage).
      const landings = this.entity.type === 'player' ? new StairsReach(engine.map).landingsWithWayOut(this.entity, spots) : spots;
      if (landings.length === 0) continue;
      const dest = landings[Math.floor(engine.rng() * landings.length)];
      engine.map.moveEntity(this.entity, dest.x, dest.y);
      engine.log(`${mod.name} flings ${this.entity.name} across the floor!`);
      engine.emitGameEvent({ type: 'chaotic_proc', turn: engine.turnCount, actorId: this.entity.id, procType: 'trickster_step', description: mod.name, teleportDestination: dest });
      engine.recordVisualEffects([{ type: 'screen_flash', color: '#c084fc', durationMs: 150 }]);
      // The fling sets the bearer down on its landing tile, which it meets as if it stepped there.
      engine.surfaces?.landOn(engine, this.entity);
      if (!this.entity.isAlive()) return { success: true, cost };
    }

    // 5c. Dispatch onMove Hook Event
    HookDispatcher.dispatch('onMove', {
      engine,
      attacker: this.entity,
      position: { x: targetX, y: targetY },
    });

    // 5d. Passive secret-door check for the player (traps are spotted per turn: dungeon/trapSense.ts)
    if (this.entity.type === 'player') {
      const player = this.entity as Player;
      const passivePerception = 10 + Math.floor((player.intelligence + player.dexterity + player.level) / 4);
      // The tiles beside the step, farther for a Wayfarer (`perceptionRadiusMultiplier`).
      const reach = Math.max(1, Math.round(productWorn(player, 'perceptionRadiusMultiplier')));
      for (let pdy = -reach; pdy <= reach; pdy++) {
        for (let pdx = -reach; pdx <= reach; pdx++) {
          if (pdx === 0 && pdy === 0) continue;
          const nx = targetX + pdx;
          const ny = targetY + pdy;
          if (!engine.map.inBounds(nx, ny)) continue;

          // Check secret door
          const t = engine.map.getTile(nx, ny);
          if (t && (t.type === 'secret_door' || t.hidden)) {
            if (passivePerception >= 15) {
              revealSecretDoor(engine, nx, ny, 'Your keen senses detect a secret door hidden in the wall!');
            }
          }
        }
      }
    }

    // 6. Stairs and Altar Check for Player, on the tile the step ends on: an ice slide (5b) or
    // a Trickster's fling (5b3) may have carried the mover past the tile it stepped onto.
    if (this.entity.type === 'player') {
      let choiceTriggered = false;
      // A hero the step left held (a slide into a wall) is asked nothing: see `meetTileAfterHold`.
      const held = this.entity.statusManager.isHeld();
      const destTile = engine.map.getTile(this.entity.x, this.entity.y);
      const handlerId = destTile?.interactionHandlerId ?? destTile?.type;
      if (handlerId === 'stairs_down' || destTile?.isStairsDown) {
        engine.log("You stand upon stairs leading down. Press '>' or [Enter] to descend.");
      } else if (handlerId === 'stairs_up' || destTile?.isStairsUp) {
        engine.log("You stand upon stairs leading up. Press '<' or [Enter] to ascend.");
      } else if (handlerId === 'quest_victory_portal') {
        engine.log('*** You step into the shimmering victory portal! ***');
        // The portal ends the run the way the fight did: whichever ending is eligible here.
        const endingId = engine.gameState?.checkVictoryEligible(engine);
        engine.gameState?.triggerVictory(engine, undefined, endingId === 'default' ? undefined : endingId);
        const returnPos =
          engine.manifest?.quest?.townReturnPosition ??
          engine.manifest?.town?.playerSpawn ??
          { x: 5, y: 5 };
        engine.changeFloor(0, returnPos);
      } else if (held) {
        meetTileAfterHold(engine.player);
      } else {
        choiceTriggered = meetTile(engine, engine.player);
      }

      // A run that just ended (the victory portal) offers no more choices; a prologue's scene
      // and its aftermath hold progress choices until they are over, so a milestone never breaks into them.
      // A held hero is offered theirs on the next step.
      const runOver = !!engine.gameState && engine.gameState.runStatus !== 'active';
      const progressChoicesHeld = runOver || held || isPrologueHoldingChoices(engine.worldState, engine.manifest?.prologue, engine.currentFloor);

      // Kill-count-gated choice unlocks (ARCHITECTURE.md §3, StoryChoiceTrigger):
      // checked every player move rather than only on a specific tile, since the
      // trigger condition is progress (kills), not location.
      for (const trigger of progressChoicesHeld ? [] : engine.manifest?.storyChoiceTriggers ?? []) {
        const kills = trigger.monsterDefinitionId ? engine.compendium.getEntry(trigger.monsterDefinitionId).kills : 0;
        if (trigger.progressStartFlag && kills >= 1 && !engine.getWorldFlag(trigger.progressStartFlag)) {
          engine.setWorldFlag(trigger.progressStartFlag, true);
          if (trigger.progressStartMessage) engine.log(trigger.progressStartMessage);
        }
        if (kills < (trigger.killsRequired ?? 0)) continue;
        if (trigger.when && !evaluatePredicate(trigger.when, engine.worldState)) continue;
        const offeredFlag = `${trigger.id}_offered`;
        if (engine.getWorldFlag(offeredFlag)) continue;
        const choiceDef = engine.manifest?.choices?.[trigger.choiceId];
        if (!choiceDef) continue;
        engine.setWorldFlag(offeredFlag, true);
        if (engine.onChoiceInteract) {
          choiceTriggered = true;
          openChoice(engine, choiceDef, (optionId: string) => {
            engine.handlePlayerAction(new ExecuteChoiceAction(this.entity as Player, choiceDef, optionId));
          });
          break;
        } else {
          engine.log(`You stand before ${choiceDef.title}. It awaits your decision.`);
          break;
        }
      }

      // Attribute-threshold-gated choice unlocks (ARCHITECTURE.md §3, AttributeMilestoneTrigger):
      // checked every player move rather than inside Player.allocateAttribute for three reasons:
      // (1) matches StoryChoiceTrigger: the condition is progress (attributes), not location;
      // (2) allocateAttribute is a pure mutator with no engine handle and must not gain one;
      // (3) avoids opening a choice modal on top of the still-open level-up modal.
      // Level-gated choices (`LevelMilestoneTrigger`, cotw's Saga perks) first, then attributes.
      if (!choiceTriggered && !progressChoicesHeld) {
        for (const milestone of engine.manifest?.levelMilestones ?? []) {
          if ((this.entity as Player).level < milestone.level) continue;
          if (milestone.when && !evaluatePredicate(milestone.when, engine.worldState)) continue;
          const offeredFlag = `${milestone.id}_offered`;
          if (engine.getWorldFlag(offeredFlag)) continue;
          const choiceDef = engine.manifest?.choices?.[milestone.choiceId];
          if (!choiceDef) continue;
          engine.setWorldFlag(offeredFlag, true);
          if (engine.onChoiceInteract) {
            choiceTriggered = true;
            openChoice(engine, choiceDef, (optionId: string) => {
              engine.handlePlayerAction(new ExecuteChoiceAction(this.entity as Player, choiceDef, optionId));
            });
            break;
          } else {
            engine.log(`You stand before ${choiceDef.title}. It awaits your decision.`);
            break;
          }
        }
      }
      if (!choiceTriggered && !progressChoicesHeld) {
        for (const milestone of engine.manifest?.attributeMilestones ?? []) {
          const playerAttr = (this.entity as Player)[milestone.attribute];
          if (typeof playerAttr !== 'number' || playerAttr < milestone.threshold) continue;
          const offeredFlag = `${milestone.id}_offered`;
          if (engine.getWorldFlag(offeredFlag)) continue;
          const choiceDef = engine.manifest?.choices?.[milestone.choiceId];
          if (!choiceDef) continue;
          engine.setWorldFlag(offeredFlag, true);
          if (engine.onChoiceInteract) {
            choiceTriggered = true;
            openChoice(engine, choiceDef, (optionId: string) => {
              engine.handlePlayerAction(new ExecuteChoiceAction(this.entity as Player, choiceDef, optionId));
            });
            break;
          } else {
            engine.log(`You stand before ${choiceDef.title}. It awaits your decision.`);
            break;
          }
        }
      }
    }

    return {
      success: true,
      cost,
    };
  }
}
