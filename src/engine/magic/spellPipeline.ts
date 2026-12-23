import type { ActionResult, Position, VisualEffectDescriptor } from '../types';
import { lowestWorn, sumWorn } from '../items/wornModifiers';
import { spendOncePerFloor } from '../combat/lastStand';
import { productAgainst, shrugsAffliction } from '../compendium/familyPerks';
import type { GameEngine } from '../engine';
import type { Entity } from '../entities/entity';
import { Player } from '../entities/player';
import { Monster } from '../entities/monster';
import type {
  SpellDefinition,
  EffectPrimitive,
  DamageEffect,
  StatusEffectPrimitive,
  ChainEffect,
  TeleportEffect,
  PushEffect,
  PullEffect,
  SwapEffect,
  HealEffect,
  RevealEffect,
  IdentifyEffect,
  UncurseEffect,
  CleanseEffect,
  HandOverEffect,
  SummonEffect,
  LearnSpellEffect,
  LayEffect,
  RaiseWallEffect,
  TargetingMode,
} from './types';
import { harm } from '../combat/deathResolver';
import type { StatusType } from '../status/types';
import { findSafeSpawnPosition } from '../spatial/collisionSolver';
import { StairsReach } from '../dungeon/spawnSites';
import { setDown } from '../dungeon/landing';
import { EffectPrimitiveRegistry, type EffectContext } from './effectRegistry';
import { scaleByPower, scaleSpellDamage, scaleSpellHeal } from './castNumbers';
import { geometryOf, othersOn, rayRefusal, reachOf, spellColorOf, spellFxOf, type DelayedOrigin, type TargetedCast } from './castReach';
import type { LendDelivery } from './neighbourLending';
import { dispatchDamageHooks } from '../hooks/damageHooks';
import { breakCurses } from '../items/breakCurses';
import type { Item } from '../items/item';
import { applyImpulse } from '../combat/impulse';
import { executeReveal } from './reveal';
import { sensesThroughWalls } from '../fov/sensing';
import { hasLineOfSight } from '../ai/perception';
import { leastResistedElement, type ElementType } from './elements';
import { statusDisplayName } from '../status/statusName';

/**
 * Spell damage after the hero's ward (Warding Glyph, `firstSpellPerFloorMultiplier`): the
 * first spell another caster lands on the hero each floor visit is scaled.
 */
function wardFirstSpell(engine: GameEngine, caster: Entity, target: Entity, damage: number): number {
  if (target !== engine.player || caster === target || damage <= 0) return damage;
  const ward = lowestWorn(target, 'firstSpellPerFloorMultiplier');
  if (ward === undefined || !spendOncePerFloor(engine, 'spell_ward')) return damage;
  engine.log(`A glyph flares on ${target.name}'s skin and takes the edge off the spell!`);
  return Math.max(1, Math.round(damage * ward));
}

/** Tells presentation a spell took HP off `target` (`spell_hit`); nothing when it took none. */
function emitSpellHit(engine: GameEngine, caster: Entity, target: Entity, element: string, hurt: { damageDealt: number; killed: boolean }): void {
  if (hurt.damageDealt <= 0) return;
  engine.emitGameEvent({ type: 'spell_hit', turn: engine.turnCount, actorId: caster.id, targetId: target.id, amount: hurt.damageDealt, element, killed: hurt.killed });
}

/** What killed a caster caught in its own spell, for the death screen: "their own Fireball". */
function ownSpellCause(caster: Entity, target: Entity, spell: SpellDefinition): string | undefined {
  return caster === target ? `their own ${spell.name}` : undefined;
}

/** Spell damage scaled by the target's family perk against the caster's family (Grave-Warden). */
/** The element a damage effect's hit lands as on `target`: its own, or of several the one least resisted. */
function strikeElement(engine: GameEngine, target: Entity, effect: Pick<DamageEffect, 'element' | 'elements' | 'pierce'>): string {
  if (!effect.elements?.length) return effect.element;
  return leastResistedElement(engine.affinityMatrix, (e) => target.affinityTo(e), [effect.element, ...effect.elements], effect.pierce);
}

/** Every element a damage effect carries, for kill rites, or nothing when it has only its own. */
function carriedElements(effect: Pick<DamageEffect, 'element' | 'elements'>): string[] | undefined {
  return effect.elements?.length ? [effect.element, ...effect.elements] : undefined;
}

/** The damage effects a spell carries, in order. */
function damageEffectsOf(spell: SpellDefinition): DamageEffect[] {
  return spell.effects.filter((e): e is DamageEffect => e.type === 'damage');
}

/** The afflictions (`StatusHandler.affliction`) an entity bears, longest-lasting first. */
function afflictionsOf(entity: Entity): StatusType[] {
  return entity.statusManager
    .getAfflictions()
    .sort((a, b) => b.duration - a.duration)
    .map((s) => s.type);
}

function scaleByTargetFamily(engine: GameEngine, caster: Entity, target: Entity, damage: number): number {
  const taken = productAgainst(engine, target, caster, 'damageTakenMultiplier');
  return taken === 1 ? damage : Math.max(1, Math.round(damage * taken));
}

export function parseAndRollDice(amount: string | number, rng: () => number): number {
  if (typeof amount === 'number') return Math.max(0, Math.floor(amount));
  const str = amount.trim();
  const diceMatch = str.match(/^(\d+)d(\d+)(?:\s*([+-])\s*(\d+))?$/i);
  if (diceMatch) {
    const count = parseInt(diceMatch[1], 10);
    const sides = parseInt(diceMatch[2], 10);
    const sign = diceMatch[3] === '-' ? -1 : 1;
    const mod = diceMatch[4] ? parseInt(diceMatch[4], 10) * sign : 0;
    let sum = 0;
    for (let i = 0; i < count; i++) {
      const roll = rng();
      sum += Math.floor(roll * sides) + 1;
    }
    return Math.max(1, sum + mod);
  }
  const parsed = parseInt(str, 10);
  return isNaN(parsed) ? 0 : Math.max(0, parsed);
}

/** The caster's living foes on the tiles beside `at`. */
function foesBeside(engine: GameEngine, caster: Entity, at: Position): Entity[] {
  return engine.map
    .getAllEntities()
    .filter((e) => e !== caster && e.isAlive() && e.isHostileTo(caster) && Math.max(Math.abs(e.x - at.x), Math.abs(e.y - at.y)) === 1);
}

/** What borrowing hands a cast to deliver, and where its spell type delivers it. */
export interface CastLends {
  delivery: LendDelivery;
  effects: EffectPrimitive[];
}

/** How a hero's grimoire shapes one cast beyond its definition (P-30): own power, and what it borrowed. */
export interface CastShaping {
  powerMultiplier?: number;
  lends?: CastLends;
}

export class SpellPipeline {
  public static registerBuiltinEffects(): void {
    EffectPrimitiveRegistry.register<DamageEffect>('damage', (effect, ctx) => {
      ctx.lastDamageEffect = effect;
      for (const target of ctx.targets) {
        SpellPipeline.applyDamageEffect(ctx.engine, ctx.spell, ctx.caster, target, effect, ctx.powerMultiplier);
      }
    });

    EffectPrimitiveRegistry.register<StatusEffectPrimitive>('applyStatus', (effect, ctx) => {
      for (const target of ctx.targets) {
        SpellPipeline.applyStatusEffect(ctx.engine, ctx.caster, target, effect);
      }
    });

    EffectPrimitiveRegistry.register<HealEffect>('heal', (effect, ctx) => {
      if (effect.target === 'caster') {
        SpellPipeline.applyHealEffect(ctx.engine, ctx.caster, ctx.caster, effect, ctx.powerMultiplier);
      } else {
        for (const target of ctx.targets) {
          SpellPipeline.applyHealEffect(ctx.engine, ctx.caster, target, effect, ctx.powerMultiplier);
        }
      }
    });

    EffectPrimitiveRegistry.register<TeleportEffect>('teleport', (effect, ctx) => {
      if (effect.aimed) {
        SpellPipeline.teleportToAim(ctx.engine, ctx.caster, ctx.aim, effect.range);
        return;
      }
      for (const target of ctx.targets) {
        const from = { x: target.x, y: target.y };
        const moved = SpellPipeline.teleportEntity(ctx.engine, target, effect.range, effect.random);
        if (!moved || target !== ctx.engine.player) continue;
        const steps = Math.max(Math.abs(target.x - from.x), Math.abs(target.y - from.y));
        ctx.engine.log(`You vanish, and stand ${steps} ${steps === 1 ? 'step' : 'steps'} away.`);
      }
    });

    EffectPrimitiveRegistry.register<PushEffect>('push', (effect, ctx) => {
      // The farthest first, so a near foe isn't slammed into one about to be thrown clear.
      for (const target of SpellPipeline.othersByDistance(ctx).reverse()) {
        const { dx, dy } = SpellPipeline.offset(ctx.caster, target);
        applyImpulse(ctx.engine, ctx.caster, target, Math.sign(dx), Math.sign(dy), effect.distance);
      }
    });

    EffectPrimitiveRegistry.register<PullEffect>('pull', (effect, ctx) => {
      for (const target of SpellPipeline.othersByDistance(ctx)) {
        SpellPipeline.pullToward(ctx.engine, ctx.caster, target, effect.distance);
      }
    });

    EffectPrimitiveRegistry.register<SwapEffect>('swap', (effect, ctx) => {
      const target = ctx.targets.find((t) => t !== ctx.caster && t.isAlive());
      if (!target) return;
      if (!SpellPipeline.withinSwapRange(ctx.spell, ctx.caster, target)) {
        ctx.engine.log(`${target.name} is too far away to trade places with.`);
        return;
      }
      SpellPipeline.swapPlaces(ctx.engine, ctx.caster, target, effect.sensed === true);
    });

    EffectPrimitiveRegistry.register<RevealEffect>('reveal', (effect, ctx) => {
      executeReveal(ctx.engine, ctx.caster, effect, ctx.spell.areaOfEffect);
    });

    EffectPrimitiveRegistry.register<IdentifyEffect>('identify', (_effect, ctx) => {
      SpellPipeline.executeInventorySpell(ctx.engine, ctx.spell, ctx.caster, undefined, 100);
    });

    EffectPrimitiveRegistry.register<UncurseEffect>('uncurse', (_effect, ctx) => {
      breakCurses(ctx.engine, ctx.caster);
    });

    EffectPrimitiveRegistry.register<CleanseEffect>('cleanse', (effect, ctx) => {
      const targets = effect.target === 'caster' ? [ctx.caster] : ctx.targets;
      for (const target of targets) SpellPipeline.cleanse(ctx.engine, target, effect.all ?? false);
    });

    EffectPrimitiveRegistry.register<HandOverEffect>('handOver', (_effect, ctx) => {
      for (const target of ctx.targets) SpellPipeline.handOver(ctx.engine, ctx.caster, target);
    });

    EffectPrimitiveRegistry.register<ChainEffect>('chain', (effect, ctx) => {
      SpellPipeline.executeChainEffect(
        ctx.engine,
        ctx.spell,
        ctx.caster,
        ctx.targets,
        effect,
        ctx.lastDamageEffect as DamageEffect | undefined,
        ctx.effects,
        ctx.powerMultiplier
      );
    });

    EffectPrimitiveRegistry.register<LayEffect>('lay', (effect, ctx) => {
      for (const p of ctx.tiles ?? []) {
        if (!ctx.engine.map.isPassable(p.x, p.y)) continue;
        if (effect.layer === 'gas') ctx.engine.surfaces.layGas(ctx.engine, p.x, p.y, effect.kind, effect.duration, effect.potency);
        else ctx.engine.surfaces.laySurface(ctx.engine, p.x, p.y, effect.kind, effect.duration, effect.potency);
      }
    });

    EffectPrimitiveRegistry.register<RaiseWallEffect>('raise_wall', (effect, ctx) => {
      const { engine } = ctx;
      const { map } = engine;
      const { hp, turns, name, rubble } = effect;
      const movedAside = new Set<Entity>();
      for (const p of ctx.tiles ?? []) {
        const occupant = map.getEntityAt(p.x, p.y);
        if (map.tempWalls.raise(map, p.x, p.y, { hp, turns, name, rubble }) && occupant) movedAside.add(occupant);
      }
      // Once the whole wall stands: the next cell of it may move the same creature again.
      if (movedAside.has(engine.player)) engine.updateFov();
      for (const entity of movedAside) setDown(engine, entity);
    });

    EffectPrimitiveRegistry.register<SummonEffect>('summon', (effect, ctx) => {
      const summoned = SpellPipeline.executeSummonEffect(ctx.engine, ctx.caster, effect);
      if (summoned) (ctx.summoned ??= []).push(summoned);
    });

    EffectPrimitiveRegistry.register<LearnSpellEffect>('learn_spell', (effect, ctx) => {
      if (!(ctx.caster instanceof Player)) return;
      const spell = ctx.engine.manifest?.spells?.find((s) => s.id === effect.spellId);
      const name = spell?.name ?? effect.spellId;
      const outcome = ctx.caster.learnSpellResult(effect.spellId).outcome;
      if (outcome === 'learned') {
        ctx.engine.log(`You have learned ${name}!`);
      } else if (outcome === 'full') {
        ctx.engine.log(`Every slot in your grimoires is full. ${name} waits in your spellbook until you make room.`);
      } else {
        ctx.engine.log(`You already know ${name}; the runes teach you nothing new.`);
      }
    });
  }

  public static ensureBuiltinEffects(): void {
    if (!EffectPrimitiveRegistry.has('damage')) {
      SpellPipeline.registerBuiltinEffects();
    }
  }

  public static executeSpell(
    engine: GameEngine,
    spell: SpellDefinition,
    caster: Entity,
    targetPos: Position,
    itemTargetId?: string,
    actionCost = 100,
    shaping: CastShaping = {},
    delayed?: DelayedOrigin
  ): ActionResult {
    const mode: TargetingMode = spell.targetingMode ?? (spell.targetType as TargetingMode);

    if (mode === 'inventory_item') {
      return this.executeInventorySpell(engine, spell, caster, itemTargetId, actionCost);
    }

    // A nova is aimed at the caster, but covers tiles as any shaped spell does.
    if (mode === 'self' && !spell.shape && !delayed) {
      return this.executeSelfSpell(engine, spell, caster, actionCost, shaping);
    }

    // A delayed blast covers what it marked from where it was cast, wherever its caster went since.
    const { x, y } = delayed ?? caster;
    const targeted: TargetedCast = { engine, spell, caster, from: { x, y }, aim: targetPos, delayed: !!delayed };
    // Targeted / Ray / Area / Burst spells, their ground reactions as one cast's (`withReactionScope`)
    const cast = () => this.executeTargetedSpell(targeted, actionCost, shaping);
    return engine.surfaces ? engine.surfaces.withReactionScope(cast) : cast();
  }

  /**
   * What a cast borrowed from its neighbours (P-30), where its spell type delivers it: on what
   * it hit, its held target or the ground it laid; on the foes beside the caster (a heal); or
   * on those beside the tile it left (a movement); or on each hit of what it summoned (P-31).
   */
  private static deliverLends(ctx: EffectContext, lends: CastLends, hit: Entity[], departure: Position): void {
    const { engine, caster } = ctx;
    let targets: Entity[];
    switch (lends.delivery) {
      case 'adjacentFoes':
        targets = foesBeside(engine, caster, caster);
        break;
      case 'departure':
        targets = foesBeside(engine, caster, departure);
        break;
      case 'caster':
        targets = [caster];
        break;
      case 'summonHits':
        for (const summon of ctx.summoned ?? []) {
          if (summon instanceof Monster) summon.lentHits = { spellId: ctx.spell.id, color: ctx.color, effects: structuredClone(lends.effects) };
        }
        return;
      default:
        targets = hit.filter((t) => t !== caster && t.isAlive());
    }
    // Borrowed effects land at their own strength: neither the slot's Power nor what borrowing
    // adds to the cast's own effect reaches them (owner, Y33).
    const lent: EffectContext = { ...ctx, targets, powerMultiplier: 1 };
    for (const effect of lends.effects) EffectPrimitiveRegistry.dispatch(effect, lent);
  }

  public static readonly NO_INVENTORY_TARGET = 'You have no unidentified items to decipher.';

  /** The item an inventory spell works on: the one named, else the first unidentified one carried or worn. */
  public static inventoryTargetOf(player: Player, itemTargetId: string | undefined): Item | undefined {
    return itemTargetId
      ? player.inventory.findItemById(itemTargetId)
      : player.inventory.primaryPack.getItems().find((i) => !i.identified) ??
          player.inventory.paperdoll.getAllEquipped().map((e) => e.item).find((i) => !i.identified);
  }

  private static executeInventorySpell(
    engine: GameEngine,
    _spell: SpellDefinition | undefined,
    caster: Entity,
    itemTargetId: string | undefined,
    actionCost: number
  ): ActionResult {
    if (!(caster instanceof Player)) {
      return { success: false, cost: 0, message: 'Only players can manipulate inventory items.' };
    }

    const player = caster;
    const targetItem = SpellPipeline.inventoryTargetOf(player, itemTargetId);

    if (!targetItem) {
      const msg = SpellPipeline.NO_INVENTORY_TARGET;
      engine.log(msg);
      return { success: false, cost: 0, message: msg };
    }

    targetItem.identified = true;
    const msg = `Runic revelation: The item is identified as ${targetItem.displayName}!`;
    engine.log(msg);
    return { success: true, cost: actionCost, message: msg };
  }

  private static executeSelfSpell(
    engine: GameEngine,
    spell: SpellDefinition,
    caster: Entity,
    actionCost: number,
    shaping: CastShaping
  ): ActionResult {
    const effects: VisualEffectDescriptor[] = [];
    const color = spellColorOf(spell);
    const fx = spellFxOf(spell);
    const startPos = { x: caster.x, y: caster.y };

    if (spell.effects.length > 0) {
      SpellPipeline.ensureBuiltinEffects();
      const ctx: EffectContext = {
        engine,
        spell,
        caster,
        targets: [caster],
        tiles: [startPos],
        effects,
        color,
        powerMultiplier: shaping.powerMultiplier,
      };

      SpellPipeline.runEffects(ctx);
      if (shaping.lends && caster.isAlive()) SpellPipeline.deliverLends(ctx, shaping.lends, [], startPos);

      if (spell.effects.some((e) => e.type === 'heal')) {
        effects.push({
          type: 'burst',
          epicenter: { x: caster.x, y: caster.y },
          radius: 1,
          color,
          fx,
          durationMs: spell.visual?.durationMs ?? 200,
          style: 'aura',
        });
      } else if (spell.effects.some((e) => e.type === 'teleport')) {
        effects.push({
          type: 'burst',
          epicenter: startPos,
          radius: 1,
          color,
          fx,
          durationMs: 150,
          style: 'shockwave',
        }, {
          type: 'burst',
          epicenter: { x: caster.x, y: caster.y },
          radius: 1,
          color,
          fx,
          durationMs: 150,
          style: 'aura',
        });
      } else if (spell.effects.some((e) => e.type === 'reveal')) {
        effects.push({
          type: 'screen_flash',
          color,
          durationMs: spell.visual?.durationMs ?? 180,
        });
      } else {
        effects.push({
          type: 'burst',
          epicenter: { x: caster.x, y: caster.y },
          radius: 1,
          color,
          fx,
          durationMs: spell.visual?.durationMs ?? 180,
          style: 'aura',
        });
      }
      return {
        success: true,
        cost: actionCost,
        message: `${caster.name} casts ${spell.name}.`,
        effects,
      };
    }

    return { success: true, cost: actionCost, message: `${caster.name} casts ${spell.name}.`, effects };
  }

  private static executeTargetedSpell(cast: TargetedCast, actionCost: number, shaping: CastShaping): ActionResult {
    const { engine, spell, caster, from, aim } = cast;
    const geo = geometryOf(cast);
    const reach = reachOf(cast, geo);

    const stoodOn = new Set(reach.targets.map((t) => `${t.x},${t.y}`));
    SpellPipeline.ensureBuiltinEffects();
    // Walls standing before the effects run: a spell strikes those, never the walls it raises.
    const wallsBefore = reach.tiles.filter((t) => engine.map.tempWalls.has(t.x, t.y));
    const ctx: EffectContext = {
      engine,
      spell,
      caster,
      targets: reach.targets,
      aim: { x: aim.x, y: aim.y },
      tiles: reach.tiles,
      effects: reach.effects,
      color: spellColorOf(spell),
      powerMultiplier: shaping.powerMultiplier,
    };
    const casting = SpellPipeline.runEffects(ctx);
    // The return strikes whoever stands on its way back now, the far end's creature again included.
    if (geo.back && casting) SpellPipeline.runEffects({ ...ctx, targets: othersOn(cast, geo.back), tiles: geo.back });
    if (shaping.lends && casting) SpellPipeline.deliverLends(ctx, shaping.lends, reach.targets, from);

    if (!casting) return { success: true, cost: actionCost, message: reach.description || `${caster.name} casts ${spell.name}.`, effects: reach.effects };
    SpellPipeline.strikeTempWalls(ctx, geo.ray?.wallTile ? [...wallsBefore, geo.ray.wallTile] : wallsBefore);
    if (geo.burst || geo.area) {
      SpellPipeline.strikeGround(engine, spell, reach.tiles.filter((t) => !stoodOn.has(`${t.x},${t.y}`)));
    }

    return { success: true, cost: actionCost, message: reach.description || `${caster.name} casts ${spell.name}.`, effects: reach.effects };
  }

  /**
   * The spell's effect primitives, in order, on everything `ctx` reached. A caster that one of
   * them kills (its blink or swap set it down on a pit) casts nothing more: false then. A caster
   * dead before it began (a delayed blast's) still casts them all.
   */
  private static runEffects(ctx: EffectContext): boolean {
    const casting = ctx.caster.isAlive();
    for (const effect of ctx.spell.effects) {
      if (effect.type === 'damage') ctx.lastDamageEffect = effect;
      EffectPrimitiveRegistry.dispatch(effect, ctx);
      if (casting && !ctx.caster.isAlive()) return false;
    }
    return true;
  }

  /** A temporary wall in the spell's reach, or the one its ray struck, takes each damage roll (P-35). */
  private static strikeTempWalls({ engine, spell, caster, powerMultiplier }: EffectContext, walls: Position[]): void {
    const reached = new Map(walls.map((t) => [`${t.x},${t.y}`, t]));
    for (const effect of damageEffectsOf(spell)) {
      for (const cell of reached.values()) {
        if (!engine.map.tempWalls.has(cell.x, cell.y)) continue;
        const rolled = scaleByPower(parseAndRollDice(effect.amount, engine.rng), powerMultiplier ?? 1);
        engine.map.tempWalls.damage(engine, cell.x, cell.y, scaleSpellDamage(engine, caster, effect.element, rolled));
      }
    }
  }

  /** A burst's or shape's hits strike the ground where nobody stood to take them: oil ignites, water boils or freezes. */
  private static strikeGround(engine: GameEngine, spell: SpellDefinition, tiles: Position[]): void {
    if (!engine.surfaces) return;
    for (const effect of damageEffectsOf(spell)) {
      for (const tile of tiles) {
        engine.surfaces.triggerElementalReaction(tile.x, tile.y, effect.element, spell.basePower || 10, engine);
      }
    }
  }

  public static applyEffectToTarget(
    engine: GameEngine,
    spell: SpellDefinition,
    caster: Entity,
    target: Entity,
    effect: EffectPrimitive
  ): void {
    SpellPipeline.ensureBuiltinEffects();
    const ctx: EffectContext = {
      engine,
      spell,
      caster,
      targets: [target],
      effects: [],
      color: spellColorOf(spell),
    };
    if (effect.type === 'damage') {
      ctx.lastDamageEffect = effect;
    }
    EffectPrimitiveRegistry.dispatch(effect, ctx);
  }

  public static applyDamageEffect(
    engine: GameEngine,
    spell: SpellDefinition,
    caster: Entity,
    target: Entity,
    effect: DamageEffect,
    powerMultiplier = 1
  ): void {
    if (!target.isAlive()) return;
    const rolled = scaleByPower(parseAndRollDice(effect.amount, engine.rng), powerMultiplier);
    if (rolled <= 0) return;
    const element = strikeElement(engine, target, effect);
    let rawDamage = scaleSpellDamage(engine, caster, element, rolled);
    rawDamage = scaleByTargetFamily(engine, caster, target, rawDamage);
    rawDamage = wardFirstSpell(engine, caster, target, rawDamage);
    const result = harm(engine, target, rawDamage, ownSpellCause(caster, target, spell), {
      by: caster,
      element,
      terrain: engine.surfaces.terrainAt(engine, target.x, target.y),
      pierce: effect.pierce,
      damageElements: carriedElements(effect),
      reportsSize: true,
      line: (dealt, hurt) => SpellPipeline.damageLine(spell, caster, target, element, dealt, hurt),
      landed: (hurt) => {
        if (SpellPipeline.shrugsOff(hurt)) return;
        emitSpellHit(engine, caster, target, element, hurt);
        dispatchDamageHooks(engine, caster, target, hurt.damageDealt);
      },
    });
    if (SpellPipeline.shrugsOff(result)) return;

    if (engine.surfaces) {
      // The pool takes the spell's hit, not what this target's resistance or last HP let through.
      engine.surfaces.triggerElementalReaction(target.x, target.y, element, rawDamage, engine, target);
    }
  }

  /** A hit its target absorbs or is immune to: no hooks, and no pool takes it. */
  private static shrugsOff(hurt: { affinity?: string }): boolean {
    return hurt.affinity === 'absorbing' || hurt.affinity === 'immune';
  }

  /** The log line for a spell's hit on `target`, by how it took the element. */
  private static damageLine(
    spell: SpellDefinition,
    caster: Entity,
    target: Entity,
    element: ElementType,
    dealt: number,
    hurt: { affinity?: string; healed: number }
  ): string {
    if (hurt.affinity === 'absorbing') return `${target.name} absorbs the ${element} energy, healing ${hurt.healed} HP!`;
    if (hurt.affinity === 'immune') return `${target.name} is completely unharmed by the ${element}!`;
    let detail = '';
    if (hurt.affinity === 'weak') detail = ' (Vulnerable! 150% damage)';
    else if (hurt.affinity === 'resistant') detail = ' (Resistant! 50% damage)';
    if (spell.areaOfEffect > 0) return `${target.name} takes ${dealt} ${element} damage${detail}!`;
    return `${caster.name}'s ${spell.name} strikes ${target.name} for ${dealt} ${element} damage${detail}!`;
  }

  /**
   * Lifts `target`'s longest-lasting affliction, or with `all` every one. Silent when there is
   * none: a lend cleanses on every cast of its neighbour, and a line each time was noise.
   */
  public static cleanse(engine: GameEngine, target: Entity, all: boolean): void {
    if (!target.isAlive()) return;
    const lifted = afflictionsOf(target).slice(0, all ? undefined : 1);
    if (lifted.length === 0) return;
    for (const type of lifted) target.statusManager.removeStatus(type);
    engine.log(`${target.name} is cleansed of ${lifted.join(', ')}.`);
  }

  /** Moves the caster's afflictions to `target`; one it is immune to stays with the caster. */
  public static handOver(engine: GameEngine, caster: Entity, target: Entity): void {
    if (!target.isAlive() || target.id === caster.id) return;
    const afflictions = afflictionsOf(caster);
    if (afflictions.length === 0) return;
    const moved = caster.statusManager.transferTo(afflictions, target, caster.id, engine);
    engine.log(
      moved.length > 0
        ? `${caster.name} hands ${moved.join(', ')} over to ${target.name}!`
        : `${target.name} will not take what ${caster.name} bears.`
    );
  }

  public static applyStatusEffect(
    engine: GameEngine,
    caster: Entity,
    target: Entity,
    effect: StatusEffectPrimitive
  ): void {
    if (!target.isAlive()) return;
    // The target's family perk against the caster's family may shrug it off (Spirit-Ward).
    if (shrugsAffliction(engine, target, caster, effect.statusId)) return;
    const { applied, message } = target.statusManager.applyStatusDetailed(
      {
        type: effect.statusId as StatusType,
        duration: effect.duration,
        potency: effect.potency,
        sourceEntityId: caster.id,
      },
      target.statusImmunities,
      target,
      engine
    );
    if (applied) {
      // The status's own handler may already have said it took hold ("X bursts into flame!").
      if (!message) engine.log(`${target.name} is afflicted with ${statusDisplayName(engine.manifest, effect.statusId as StatusType)}!`);
    } else {
      engine.log(`${target.name} resists the affliction!`);
    }
  }

  public static applyHealEffect(
    engine: GameEngine,
    _caster: Entity,
    target: Entity,
    effect: HealEffect,
    powerMultiplier = 1
  ): void {
    if (!target.isAlive()) return;
    const amount = scaleSpellHeal(engine, _caster, scaleByPower(parseAndRollDice(effect.amount, engine.rng), powerMultiplier));
    const healed = target.heal(amount);
    engine.log(`${target.name} is healed for ${healed} HP! (HP: ${target.hp}/${target.maxHp})`);
  }

  /**
   * Executes a SummonEffect: spawns a monster near the caster from the manifest
   * bestiary. If `friendly` is true the summoned entity's faction is set to
   * 'player', so it runs the ally routine (MonsterAI.decideAction). Duration > 0
   * applies the `summoned` status, which sends it back when it runs out.
   */
  public static executeSummonEffect(
    engine: GameEngine,
    caster: Entity,
    effect: SummonEffect
  ): Monster | undefined {
    const range = effect.range ?? 2;
    const monsterId = effect.monsterId;

    // Find a passable, unoccupied tile within range of the caster
    const candidates: Array<{ x: number; y: number }> = [];
    for (let dy = -range; dy <= range; dy++) {
      for (let dx = -range; dx <= range; dx++) {
        if (dx === 0 && dy === 0) continue;
        const tx = caster.x + dx;
        const ty = caster.y + dy;
        if (
          engine.map.inBounds(tx, ty) &&
          engine.map.isPassable(tx, ty) &&
          !engine.map.getEntityAt(tx, ty)
        ) {
          candidates.push({ x: tx, y: ty });
        }
      }
    }

    if (candidates.length === 0) {
      engine.log(`The summoning flares but finds no space to manifest!`);
      return;
    }

    const spawnPos = engine.prng.choice(candidates);
    const randSuffix = engine.prng.nextInt(1000, 9999).toString();
    const entityId = `summon_${monsterId}_${engine.turnCount}_${randSuffix}`;

    let summoned: Monster;
    try {
      summoned = Monster.createFromDefinition(monsterId, entityId, spawnPos, engine.registries);
    } catch {
      engine.log(`Summoning failed — unknown creature definition: ${monsterId}`);
      return;
    }

    if (effect.friendly) {
      summoned.faction = 'player';
      summoned.aiState = 'hunting'; // will hunt hostiles
      // Borrowed, never the hero's kill: a slain ally pays nothing, as a raised foe (raise.ts).
      summoned.lootTable = [];
      summoned.xpValue = 0;
    }

    engine.map.addEntity(summoned);
    engine.scheduler?.addEntity(summoned);

    // A lease on the world: the built-in `summoned` status, which saves with the creature
    // and sends it back when it runs out (statusHandlers.ts).
    if (effect.duration && effect.duration > 0) {
      // Its own first, so they end (a shatter, a burst) while it still stands.
      for (const type of effect.bears ?? []) summoned.statusManager.applyStatus({ type, duration: effect.duration, sourceEntityId: caster.id });
      summoned.statusManager.applyStatus({ type: 'summoned', duration: effect.duration });
      if (effect.decoy && effect.friendly) summoned.statusManager.applyStatus({ type: 'decoy', duration: effect.duration });
    }

    const allegiance = effect.friendly ? 'friendly' : 'hostile';
    engine.log(`A ${summoned.name} materialises from the aether (${allegiance})!`);
    return summoned;
  }

  public static executeChainEffect(
    engine: GameEngine,
    spell: SpellDefinition,
    caster: Entity,
    initialTargets: Entity[],
    effect: ChainEffect,
    damageContext?: DamageEffect,
    effectsOut?: VisualEffectDescriptor[],
    powerMultiplier = 1
  ): void {
    if (initialTargets.length === 0) return;

    const visitedIds = new Set<string>([caster.id, ...initialTargets.map((t) => t.id)]);
    let current = initialTargets[0];
    const rolled = scaleByPower(damageContext ? parseAndRollDice(damageContext.amount, engine.rng) : (spell.basePower || 16), powerMultiplier);
    const element = damageContext?.element || spell.element || 'lightning';
    // The same caster scaling as the first hit (Intelligence, Enchanted, Elementalist, entropy).
    const baseDamage = scaleSpellDamage(engine, caster, element, rolled);

    // Chain-Weaver: the caster's chains reach further foes.
    const maxHops = effect.maxHops + sumWorn(caster, 'chainExtraHops');
    for (let hop = 1; hop <= maxHops; hop++) {
      // Find candidate living entities hostile to caster within hopRange of current
      const candidates = engine.map.getAllEntities().filter((e) => {
        if (!e.isAlive() || visitedIds.has(e.id)) return false;
        if (!e.isHostileTo(caster) && e.id !== caster.id) return false;
        const dist = Math.hypot(e.x - current.x, e.y - current.y);
        return dist <= effect.hopRange;
      });

      if (candidates.length === 0) break;

      // Pick closest candidate
      candidates.sort((a, b) => {
        const da = Math.hypot(a.x - current.x, a.y - current.y);
        const db = Math.hypot(b.x - current.x, b.y - current.y);
        return da - db;
      });

      const nextTarget = candidates[0];
      visitedIds.add(nextTarget.id);

      if (effectsOut) {
        effectsOut.push({
          type: 'chain_link',
          from: { x: current.x, y: current.y },
          to: { x: nextTarget.x, y: nextTarget.y },
          color: spellColorOf(spell, element),
          fx: spell.visual?.fx ?? element,
          durationMs: spell.visual?.durationMs ?? 150,
        });
      }

      const decayFactor = Math.max(0.1, 1 - hop * effect.damageDecay);
      const hopDamage = Math.max(1, Math.floor(baseDamage * decayFactor));

      engine.log(`The ${spell.name} arcs from ${current.name} to ${nextTarget.name} for hop ${hop}!`);

      const hopTaken = scaleByTargetFamily(engine, caster, nextTarget, hopDamage);
      const hopElement = damageContext ? strikeElement(engine, nextTarget, damageContext) : element;
      harm(engine, nextTarget, wardFirstSpell(engine, caster, nextTarget, hopTaken), undefined, {
        by: caster,
        element: hopElement,
        // Laid water counts as shallow water, as for the first hit (`applyDamageEffect`).
        terrain: engine.surfaces.terrainAt(engine, nextTarget.x, nextTarget.y),
        pierce: damageContext?.pierce,
        damageElements: damageContext ? carriedElements(damageContext) : undefined,
        reportsSize: true,
        landed: (hurt) => {
          emitSpellHit(engine, caster, nextTarget, hopElement, hurt);
          if (!hurt.isHeal && hurt.affinity !== 'immune') dispatchDamageHooks(engine, caster, nextTarget, hurt.damageDealt);
        },
      });

      current = nextTarget;
    }
  }

  private static offset(from: Position, to: Position): { dx: number; dy: number } {
    return { dx: to.x - from.x, dy: to.y - from.y };
  }

  /** The living targets other than the caster, nearest the caster first. */
  private static othersByDistance(ctx: EffectContext): Entity[] {
    const reach = (e: Entity) => Math.max(Math.abs(e.x - ctx.caster.x), Math.abs(e.y - ctx.caster.y));
    return ctx.targets.filter((t) => t !== ctx.caster && t.isAlive()).sort((a, b) => reach(a) - reach(b));
  }

  /**
   * Drags `target` toward `caster` one tile at a time, re-aimed each step, until it stands
   * beside the caster or has gone `distance` tiles. What blocks it on the way splats it, and a
   * teleport rune ends the pull (as a push); the caster itself never splats it.
   */
  private static pullToward(engine: GameEngine, caster: Entity, target: Entity, distance: number): void {
    for (let step = 0; step < distance; step++) {
      const { dx, dy } = SpellPipeline.offset(target, caster);
      if (Math.max(Math.abs(dx), Math.abs(dy)) <= 1) return;
      const moved = applyImpulse(engine, caster, target, Math.sign(dx), Math.sign(dy), 1, 1);
      if (!moved.pushed || moved.wallSplat || moved.fellInChasm || moved.carriedOff || moved.killed) return;
    }
  }

  public static readonly FULL_HEALTH = 'You are already at full health.';

  /**
   * Why the hero's healing would do nothing, or null when it would do something: a spell that only
   * heals its caster, at full health. One that lends (a strike at foes beside the hero, a cleansing)
   * still has a use. Asked before any cost is paid, as `aimRefusal` is.
   */
  public static healRefusal(engine: GameEngine, hero: Player, spell: SpellDefinition, lends: readonly { effects: readonly EffectPrimitive[] }[]): string | null {
    const mode = spell.targetingMode ?? spell.targetType;
    if (mode !== 'self' || hero.hp < hero.maxHp || spell.effects.length === 0 || spell.effects.some((e) => e.type !== 'heal')) return null;
    const lent = lends.flatMap((l) => l.effects).filter((e) => e.type !== 'heal');
    if (lent.some((e) => 'target' in e && e.target === 'caster')) return null;
    return lent.length > 0 && foesBeside(engine, hero, hero).length > 0 ? null : SpellPipeline.FULL_HEALTH;
  }

  /** No further than the spell reaches. */
  private static withinSwapRange(spell: SpellDefinition, caster: Entity, target: Position): boolean {
    return spell.range <= 0 || Math.max(Math.abs(target.x - caster.x), Math.abs(target.y - caster.y)) <= spell.range;
  }

  private static canSwapWith(engine: GameEngine, caster: Entity, target: Entity, sensed: boolean): boolean {
    return hasLineOfSight(engine, caster, target) || (sensed && caster === engine.player && sensesThroughWalls(engine, target));
  }

  /** Whether a blink aimed at `aim` finds it within `range`, in sight and standable. */
  private static canLandOn(engine: GameEngine, caster: Entity, aim: Position, range: number): boolean {
    const { dx, dy } = SpellPipeline.offset(caster, aim);
    return (
      engine.map.inBounds(aim.x, aim.y) &&
      Math.hypot(dx, dy) <= range &&
      engine.map.isPassable(aim.x, aim.y) &&
      hasLineOfSight(engine, caster, aim)
    );
  }

  public static readonly WOULD_STRAND = 'You would be stranded there: no way leads from it to the stairs.';
  public static readonly UNSEEN_LANDING = 'You cannot land where you cannot see.';
  public static readonly NO_FOOTING = 'There is nowhere to stand there.';
  public static readonly NO_CLEAR_WAY = 'There is no clear way there.';
  public static readonly STAYS_PUT = 'That would leave you where you stand.';
  public static readonly NO_ONE_TO_SWAP = 'You see no one there to trade places with.';
  public static readonly NO_GROUND = 'There is no open ground there for it to take hold on.';

  /**
   * Why the hero's aimed blink, swap or ray would come to nothing or maroon them, or null when it
   * would work. Asked before any cost is paid, so the answer is free: ground out of the hero's
   * sight (`fov`) gets the same one whatever is there, or aiming would feel out the dark. A
   * shaped spell is refused, too, where all it covers is ground the hero knows holds nothing (`coversNoGround`).
   */
  public static aimRefusal(engine: GameEngine, hero: Player, spell: SpellDefinition, aim: Position): string | null {
    if (SpellPipeline.coversNoGround(engine, hero, spell, aim)) return SpellPipeline.NO_GROUND;
    for (const effect of spell.effects) {
      let refusal: string | null = null;
      if (effect.type === 'teleport' && effect.aimed) refusal = SpellPipeline.blinkRefusal(engine, hero, spell, aim, effect.range);
      else if (effect.type === 'swap') refusal = SpellPipeline.swapRefusal(engine, hero, spell, aim, effect.sensed === true);
      else continue;
      if (refusal) return refusal;
      if (StairsReach.forHero(engine).strands(hero, aim)) return SpellPipeline.WOULD_STRAND;
    }
    return rayRefusal(engine, hero, spell, aim);
  }

  /**
   * Whether every tile the hero's shaped spell would cover is ground the hero has seen nothing could stand on (rock, a chasm), with no
   * temporary wall to strike nor a creature seen there. A tile never seen might be anything, so
   * it counts as ground: the answer depends only on what the hero knows.
   */
  private static coversNoGround(engine: GameEngine, hero: Player, spell: SpellDefinition, aim: Position): boolean {
    const { area } = geometryOf({ engine, spell, caster: hero, from: { x: hero.x, y: hero.y }, aim, delayed: false });
    if (!area) return false;
    const { map, fov } = engine;
    const holdsNothing = (t: Position) =>
      fov.isExplored(t.x, t.y) &&
      !map.isPassable(t.x, t.y) &&
      !map.tempWalls.has(t.x, t.y) &&
      !(fov.isVisible(t.x, t.y) && map.getEntityAt(t.x, t.y)?.isAlive());
    return area.every(holdsNothing);
  }

  private static blinkRefusal(engine: GameEngine, hero: Player, spell: SpellDefinition, aim: Position, range: number): string | null {
    const { dx, dy } = SpellPipeline.offset(hero, aim);
    if (Math.hypot(dx, dy) > range) return SpellPipeline.tooFar(spell, range);
    if (!engine.fov.isVisible(aim.x, aim.y)) return SpellPipeline.UNSEEN_LANDING;
    if (!engine.map.isPassable(aim.x, aim.y)) return SpellPipeline.NO_FOOTING;
    if (!SpellPipeline.canLandOn(engine, hero, aim, range)) return SpellPipeline.NO_CLEAR_WAY;
    const { x, y } = SpellPipeline.landingFor(engine, hero, aim);
    return x === hero.x && y === hero.y ? SpellPipeline.STAYS_PUT : null;
  }

  private static swapRefusal(engine: GameEngine, hero: Player, spell: SpellDefinition, aim: Position, sensed: boolean): string | null {
    if (!SpellPipeline.withinSwapRange(spell, hero, aim)) return SpellPipeline.tooFar(spell, spell.range);
    const target = engine.map.getEntityAt(aim.x, aim.y);
    const seen = engine.fov.isVisible(aim.x, aim.y);
    if (!target?.isAlive() || target === hero || !(seen || (sensed && sensesThroughWalls(engine, target)))) return SpellPipeline.NO_ONE_TO_SWAP;
    return SpellPipeline.canSwapWith(engine, hero, target, sensed) ? null : SpellPipeline.NO_CLEAR_WAY;
  }

  private static tooFar(spell: SpellDefinition, range: number): string {
    return `Too far: ${spell.name} reaches ${range} ${range === 1 ? 'tile' : 'tiles'}.`;
  }

  /** The caster and a creature it can see trade places; with `sensed`, also one the hero senses through walls. */
  public static swapPlaces(engine: GameEngine, caster: Entity, target: Entity, sensed = false): boolean {
    if (!SpellPipeline.canSwapWith(engine, caster, target, sensed)) {
      engine.log(`${caster.name} cannot see ${target.name} to trade places.`);
      return false;
    }
    const from = { x: caster.x, y: caster.y };
    engine.map.removeEntity(target);
    engine.map.moveEntity(caster, target.x, target.y);
    target.setPosition(from.x, from.y);
    engine.map.addEntity(target);
    engine.log(`${caster.name} and ${target.name} trade places!`);
    if (caster === engine.player || target === engine.player) engine.updateFov();
    setDown(engine, caster);
    setDown(engine, target);
    return true;
  }

  /**
   * Moves the caster to the tile it aimed at: within `range`, in sight and standable. A
   * creature on that tile puts the caster down on the nearest free tile beside it, one with a
   * way to the stairs for a hero who has one (`StairsReach`).
   */
  public static teleportToAim(engine: GameEngine, caster: Entity, aim: Position | undefined, range: number): boolean {
    if (!aim) return false;
    if (!SpellPipeline.canLandOn(engine, caster, aim, range)) {
      engine.log(`${caster.name} cannot land there.`);
      return false;
    }
    const dest = SpellPipeline.landingFor(engine, caster, aim);
    engine.map.moveEntity(caster, dest.x, dest.y);
    if (caster instanceof Player) engine.updateFov();
    setDown(engine, caster);
    return true;
  }

  /** The tile aimed at, or the nearest free one beside whoever stands on it. */
  private static landingFor(engine: GameEngine, caster: Entity, aim: Position): Position {
    if (!engine.map.getEntityAt(aim.x, aim.y)) return aim;
    const reach = caster instanceof Player ? StairsReach.forHero(engine) : null;
    const allows = reach?.reaches(caster.x, caster.y) ? (x: number, y: number) => reach.reaches(x, y) : undefined;
    return findSafeSpawnPosition(engine.map, aim, 3, caster, allows);
  }

  /**
   * Moves `entity` to a random free tile, within `range` when it has one. The hero only lands
   * where the stairs can be walked to; any other creature lands anywhere.
   */
  public static teleportEntity(
    engine: GameEngine,
    entity: Entity,
    range: number,
    _random = true
  ): boolean {
    const validTiles: Position[] = [];
    const minDistance = range > 0 ? 2 : 0;
    const maxDistance = range > 0 ? range : Math.max(engine.map.width, engine.map.height);

    if (range > 0) {
      for (let dy = -maxDistance; dy <= maxDistance; dy++) {
        for (let dx = -maxDistance; dx <= maxDistance; dx++) {
          const dist = Math.hypot(dx, dy);
          if (dist >= minDistance && dist <= maxDistance) {
            const tx = entity.x + dx;
            const ty = entity.y + dy;
            if (engine.map.isPassable(tx, ty) && !engine.map.getEntityAt(tx, ty)) {
              validTiles.push({ x: tx, y: ty });
            }
          }
        }
      }
    } else {
      // Any passable tile on the map
      for (let y = 0; y < engine.map.height; y++) {
        for (let x = 0; x < engine.map.width; x++) {
          if (engine.map.isPassable(x, y) && !engine.map.getEntityAt(x, y)) {
            validTiles.push({ x, y });
          }
        }
      }
    }

    const landings = entity instanceof Player ? StairsReach.forHero(engine).landingsWithWayOut(entity, validTiles) : validTiles;
    if (landings.length === 0) return false;

    const rawDest = engine.prng.choice(landings);
    const dest = findSafeSpawnPosition(engine.map, rawDest, 3, entity);
    engine.map.moveEntity(entity, dest.x, dest.y);
    if (entity instanceof Player) {
      engine.updateFov();
    }
    setDown(engine, entity);
    return true;
  }
}

// Automatically register built-in effect primitives
SpellPipeline.registerBuiltinEffects();
