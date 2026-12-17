import type { ActionResult, Position, TileDefinition } from '../types';
import { BASE_ACTION_COST } from '../types';
import type { Entity } from '../entities/entity';
import type { GameEngine } from '../engine';
import type { Action } from './action';
import { MeleeAttackAction } from './combat';
import { OpenDoorAction } from './door';
import { NPC } from '../entities/npc';
import { ExecuteChoiceAction } from './choiceAction';
import type { Player } from '../entities/player';
import { Monster } from '../entities/monster';
import { HookDispatcher } from '../hooks/hookDispatcher';
import { revealSecretDoor } from './search';
import { offerProgressChoices } from './progressOffer';
import { meetTile, meetTileAfterHold, openChoice } from './tileMeeting';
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

/** The hero's press while overburdened: told once, with the way out, not on every key. */
function pinnedByBurden(engine: GameEngine, player: Player): ActionResult {
  const burden = `${player.inventory.totalWeight()}/${player.carryStrength}`;
  const hinted = `${player.name} is overburdened and cannot move! Drop something to move again.`;
  // A press straight after the last one (no other action, no other log line, the same burden) stays quiet.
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

/** Talking to an NPC: one with a choice opens it (NpcConfig.choiceId); it never resolves. */
function talkTo(engine: GameEngine, hero: Player, npc: NPC): ActionResult {
  const choice = npc.choiceId ? engine.manifest?.choices?.[npc.choiceId] : undefined;
  if (choice && engine.onChoiceInteract) {
    openChoice(engine, choice, (optionId: string) => {
      engine.handlePlayerAction(new ExecuteChoiceAction(hero, choice, optionId));
    });
  } else {
    engine.interactWithNpc(npc);
  }
  return { success: true, cost: 0, message: `Spoke with ${npc.name}.` };
}

/** What the log calls a tile that stops a step. */
function obstacleName(tile: TileDefinition | null): string {
  if (!tile) return 'obstacle';
  const name = tile.name.toLowerCase();
  return tile.type === 'wall' || name.includes('wall') ? 'wall' : name;
}

/** The free tiles a fling of `lo` to `hi` tiles may set the bearer down on. */
function flingLandings(engine: GameEngine, bearer: Entity, [lo, hi]: readonly [number, number]): Position[] {
  const spots: Position[] = [];
  for (let dy = -hi; dy <= hi; dy++) {
    for (let dx = -hi; dx <= hi; dx++) {
      const x = bearer.x + dx;
      const y = bearer.y + dy;
      if (Math.max(Math.abs(dx), Math.abs(dy)) < lo) continue;
      if (engine.map.inBounds(x, y) && engine.map.isPassable(x, y) && !engine.map.getEntityAt(x, y)) spots.push({ x, y });
    }
  }
  // The hero is never flung where no staircase can be walked to (a barred cage).
  return bearer.type === 'player' ? new StairsReach(engine.map).landingsWithWayOut(bearer, spots) : spots;
}

/**
 * Trickster's Step: every Nth step blinks the bearer 2–4 tiles. The count lives in a world
 * counter keyed by the modifier, so it survives a save. Several pieces count each step once,
 * the most frequent piece's count (owner, P-36: two pieces flung twice as often). True when it flung.
 */
function flingIfDue(engine: GameEngine, bearer: Entity): boolean {
  const mod = wornModifiers(bearer)
    .filter((m) => m.blinkEverySteps && m.blinkRange)
    .sort((a, b) => a.blinkEverySteps! - b.blinkEverySteps!)[0];
  if (!mod) return false;
  const key = `steps:${mod.id}`;
  if (engine.modifyWorldCounter(key, 1) < mod.blinkEverySteps!) return false;
  engine.modifyWorldCounter(key, -engine.getWorldCounter(key));
  const landings = flingLandings(engine, bearer, mod.blinkRange!);
  if (landings.length === 0) return false;
  const dest = landings[Math.floor(engine.rng() * landings.length)];
  engine.map.moveEntity(bearer, dest.x, dest.y);
  engine.log(`${mod.name} flings ${bearer.name} across the floor!`);
  engine.emitGameEvent({ type: 'chaotic_proc', turn: engine.turnCount, actorId: bearer.id, procType: 'trickster_step', description: mod.name, teleportDestination: dest });
  engine.recordVisualEffects([{ type: 'screen_flash', color: '#c084fc', durationMs: 150 }]);
  // The fling sets the bearer down on its landing tile, which it meets as if it stepped there.
  engine.surfaces.landOn(engine, bearer);
  return true;
}

/** Passive secret-door check round a tile (traps are spotted per turn: dungeon/trapSense.ts). */
function senseSecretDoors(engine: GameEngine, hero: Player, at: Position): void {
  const passivePerception = 10 + Math.floor((hero.intelligence + hero.dexterity + hero.level) / 4);
  if (passivePerception < 15) return;
  // The tiles beside the step, farther for a Wayfarer (`perceptionRadiusMultiplier`).
  const reach = Math.max(1, Math.round(productWorn(hero, 'perceptionRadiusMultiplier')));
  for (let y = at.y - reach; y <= at.y + reach; y++) {
    for (let x = at.x - reach; x <= at.x + reach; x++) {
      if (x === at.x && y === at.y) continue;
      const tile = engine.map.getTile(x, y);
      if (tile?.type === 'secret_door' || tile?.hidden) {
        revealSecretDoor(engine, x, y, 'Your keen senses detect a secret door hidden in the wall!');
      }
    }
  }
}

/** The portal ends the run the way the fight did: whichever ending is eligible here. */
function enterVictoryPortal(engine: GameEngine): void {
  engine.log('*** You step into the shimmering victory portal! ***');
  const endingId = engine.gameState?.checkVictoryEligible(engine);
  engine.gameState?.triggerVictory(engine, undefined, endingId === 'default' ? undefined : endingId);
  const returnPos = engine.manifest?.quest?.townReturnPosition ?? engine.manifest?.town?.playerSpawn ?? { x: 5, y: 5 };
  engine.changeFloor(0, returnPos);
}

/**
 * What the tile under the hero offers: stairs, the victory portal, else a stone, an altar or a
 * choice. True when it opened a choice. A held hero is asked nothing: see `meetTileAfterHold`.
 */
function meetTileUnder(engine: GameEngine, hero: Player, held: boolean): boolean {
  const tile = engine.map.getTile(hero.x, hero.y);
  const handlerId = tile?.interactionHandlerId ?? tile?.type;
  if (handlerId === 'stairs_down' || tile?.isStairsDown) {
    engine.log("You stand upon stairs leading down. Press '>' or [Enter] to descend.");
  } else if (handlerId === 'stairs_up' || tile?.isStairsUp) {
    engine.log("You stand upon stairs leading up. Press '>' or [Enter] to ascend.");
  } else if (handlerId === 'quest_victory_portal') {
    enterVictoryPortal(engine);
  } else if (held) {
    meetTileAfterHold(hero);
  } else {
    return meetTile(engine, hero);
  }
  return false;
}

/**
 * The hero's move is over, however it ended: on the tile it stepped onto, or past it by an ice
 * slide or a Trickster's fling. Reads where the hero stands now, never where the step aimed.
 */
function arrive(engine: GameEngine, hero: Player): void {
  const held = hero.statusManager.isHeld();
  const choiceOpened = meetTileUnder(engine, hero, held);
  // A held hero is offered progress choices on the next step.
  if (!held) offerProgressChoices(engine, hero, choiceOpened);
}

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
    const { entity } = this;
    const from: Position = { x: entity.x, y: entity.y };
    const to: Position = { x: from.x + this.dx, y: from.y + this.dy };
    const refused = this.refuse(engine, to);
    if (refused) return refused;

    const occupant = engine.map.getEntityAt(to.x, to.y, entity.planeId);
    const partner = occupant && this.tradesPlacesWith(occupant) ? occupant : null;
    if (occupant && !partner) return this.bumpCreature(engine, occupant);

    // The partner is lifted off the map for the step and put back where the hero stood, so the
    // two trade places and neither walls off a one-tile corridor. Every exit below puts it back.
    if (partner) engine.map.removeEntity(partner);
    const putBack = (at: Position): void => {
      if (!partner) return;
      partner.setPosition(at.x, at.y);
      engine.map.addEntity(partner);
    };

    const tile = engine.map.getTile(to.x, to.y);
    if (!(tile?.walkable ?? tile?.passable)) {
      putBack(to);
      return this.bumpTile(engine, tile, to);
    }
    if (!engine.map.moveEntity(entity, to.x, to.y)) {
      putBack(to);
      return { success: false, cost: 0, message: `Failed to move ${entity.name}.` };
    }
    if (partner) {
      engine.log(partner.faction === 'player' ? `You trade places with ${partner.name}.` : `${partner.name} stands aside and lets you pass.`);
      putBack(from);
    }
    return this.finishStep(engine, to, this.payForStep(engine));
  }

  /** The moves that never start: a mover that can't, no direction, the edge of the map. */
  private refuse(engine: GameEngine, to: Position): ActionResult | null {
    const { entity } = this;
    if (!entity.isAlive()) return { success: false, cost: 0, message: `${entity.name} cannot move while defeated.` };
    if (!entity.canMove()) {
      // Only the hero carries a burden: a monster that cannot move is dead, held or stunned,
      // and says nothing here (the status that holds it has its own line).
      return entity.type === 'player' ? pinnedByBurden(engine, entity as Player) : { success: false, cost: 0 };
    }
    if (this.dx === 0 && this.dy === 0) return { success: false, cost: 0, message: `${entity.name} stays in place.` };
    if (!engine.map.inBounds(to.x, to.y)) {
      const message = `${entity.name} cannot move beyond the edge of the world.`;
      engine.log(message);
      return { success: false, cost: 0, message };
    }
    return null;
  }

  /** The hero walks through a monster on its side (the companion) or a neutral one (Entity.setFaction). */
  private tradesPlacesWith(occupant: Entity): occupant is Monster {
    return (
      this.entity.type === 'player' &&
      occupant instanceof Monster &&
      !this.entity.isHostileTo(occupant) &&
      (occupant.faction === 'neutral' || occupant.faction === 'player')
    );
  }

  /** A bump into a creature that keeps its place: a blow at a foe, a word with an NPC. */
  private bumpCreature(engine: GameEngine, occupant: Entity): ActionResult {
    const { entity } = this;
    if (entity.isHostileTo(occupant)) return new MeleeAttackAction(entity, occupant).perform(engine);
    if (entity.type === 'player' && occupant instanceof NPC) return talkTo(engine, entity as Player, occupant);
    const message = `${entity.name} cannot move onto friendly ${occupant.name}.`;
    engine.log(message);
    return { success: false, cost: 0, message };
  }

  /** A bump into a tile nothing walks on: a blow at a temporary wall (P-35), a closed door opened. */
  private bumpTile(engine: GameEngine, tile: TileDefinition | null, at: Position): ActionResult {
    if (engine.map.tempWalls.has(at.x, at.y)) return strikeTempWall(engine, this.entity, at.x, at.y);
    if (tile?.isClosedDoor || tile?.type === 'door_closed') return new OpenDoorAction(this.entity, at.x, at.y).perform(engine);
    const message = `${this.entity.name} bumps into a ${obstacleName(tile)}.`;
    engine.log(message);
    return { success: false, cost: 0, message };
  }

  /** The step's energy, more in shallow water; returns what it cost. */
  private payForStep(engine: GameEngine): number {
    const { entity } = this;
    const wading = engine.map.getTile(entity.x, entity.y)?.type === SHALLOW_WATER_TILE;
    const cost = entity.getActionCost(wading ? BASE_ACTION_COST + 50 : BASE_ACTION_COST);
    entity.consumeEnergy(cost);
    if (wading && entity.type === 'player') engine.log('You wade through the cold shallow water (+50 move energy cost).');
    return cost;
  }

  /** All that a step onto `to` sets off, in order: the tile's own effects, a fling, then the arrival. */
  private finishStep(engine: GameEngine, to: Position, cost: number): ActionResult {
    const { entity } = this;
    // A trap that kills the mover or carries it off (a teleport rune) ends the step: what
    // follows (the tile's surface, perception round it, its stairs or altar) belongs to a tile
    // the mover has left.
    const trap = engine.map.getTrapAt(to.x, to.y);
    if (trap && !trap.disarmed) {
      const message = trap.trigger(entity, engine);
      if (!entity.isAlive() || entity.x !== to.x || entity.y !== to.y) return { success: true, cost, message };
    }

    // The surface and gas underfoot (an ice slide, an acid burn).
    const { energyPenalty } = engine.surfaces.handleEntityStep(entity, to.x, to.y, this.dx, this.dy, engine);
    if (energyPenalty > 0) entity.consumeEnergy(energyPenalty);
    // Dead of it, or of where an ice slide ended: like a fatal trap, that ends the step.
    if (!entity.isAlive()) return { success: true, cost };

    // Holy ground burns a bearer of a `sacredGroundBurn` item (Hel-touched) on arrival.
    if (burnOnSacredGround(engine, entity).killed && !entity.isAlive()) {
      return { success: true, cost, message: `${entity.name} was consumed by holy ground!` };
    }

    if (flingIfDue(engine, entity) && !entity.isAlive()) return { success: true, cost };

    // What a mover leaves behind, and what the hero senses, are round the tile stepped onto,
    // even when a slide or a fling has carried it on.
    HookDispatcher.dispatch('onMove', { engine, attacker: entity, position: to });
    if (entity.type === 'player') {
      senseSecretDoors(engine, entity as Player, to);
      arrive(engine, entity as Player);
    }
    return { success: true, cost };
  }
}
