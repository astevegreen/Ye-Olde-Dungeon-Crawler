import { resolveManaTerms } from '../types/manifest';
import type { Action } from './action';
import type { ActionResult } from '../types';
import { BASE_ACTION_COST } from '../types';
import type { GameEngine } from '../engine';
import { Entity } from '../entities/entity';
import { Actor } from '../entities/actor';
import { Player } from '../entities/player';
import { getSpell } from '../magic/spellRegistry';
import { SpellPipeline } from '../magic/spellPipeline';
import { layDelayedBlast } from '../magic/delayedBlast';
import { startSpellChannel } from '../magic/spellChannel';
import { WandItem, ScrollItem, PotionItem } from '../items/consumables';
import { flightRecorder } from '../debug/flightRecorder';
import { awardPlayerXp } from '../combat/deathResolver';
import { findTaggedEntitiesInRadius } from '../combat/radialAuraFilter';
import { castGeometry } from '../magic/castTrace';
import { ManaOverflowManager, canOvercast } from '../magic/manaOverflow';
import { lowestWorn, sumWorn, wearsFlag } from '../items/wornModifiers';
import {
  castSlotStats,
  effectiveHpCost as effectiveHpCostOf,
  effectiveManaCost as effectiveManaCostOf,
  castShaping,
  resolveCastSpell,
  withElement,
} from '../magic/castNumbers';
import type { GrimoireAxis } from '../magic/magicConfig';
import { forgedTitle, type StatPickOutcome } from '../magic/grimoires';
import { forgeOfferElements, forgeRefusal } from '../magic/altars';
import { outOfReach, useUp } from './useUp';
import type { SpellDefinition } from '../magic/types';

/**
 * A ray or cone aimed at the caster's own tile has no direction: with nothing in sight the
 * aim cursor starts on the hero, and Enter spent the Seiðr and the turn on a "wall" there.
 */
function aimedAtSelf(spell: SpellDefinition, caster: { x: number; y: number }, x: number, y: number): boolean {
  const directional = spell.targetingMode === 'ray' || spell.targetingMode === 'bounce_ray' || spell.targetingMode === 'cone' || spell.targetType === 'ray';
  return directional && x === caster.x && y === caster.y;
}

/** Refused, free, for where it was aimed: the aim stays open for another try. */
function refuseAim(message: string): ActionResult {
  return { success: false, cost: 0, message, aimAgain: true };
}

export class CastSpellAction implements Action {
  public readonly caster: Entity;
  public readonly spellId: string;
  public readonly targetX: number;
  public readonly targetY: number;
  public readonly itemTargetId?: string;
  public readonly freeCast: boolean;

  /** The acting entity, as the pipeline resolves it for hooks (§4). */
  get actor(): Entity {
    return this.caster;
  }

  constructor(
    caster: Entity,
    spellId: string,
    targetX: number,
    targetY: number,
    itemTargetId?: string,
    freeCast = false
  ) {
    this.caster = caster;
    this.spellId = spellId;
    this.targetX = targetX;
    this.targetY = targetY;
    this.itemTargetId = itemTargetId;
    this.freeCast = freeCast;
  }

  public perform(engine: GameEngine): ActionResult {
    const isPlayer = this.caster instanceof Player;
    const player = isPlayer ? (this.caster as Player) : null;

    // The three grimoires (P-29, P-30): a hero casts a spell from its slot, whose stats shape
    // the spell's own effect while its neighbours lend theirs. Hook-driven free casts, scrolls
    // and wands stay unmodified.
    const cast = resolveCastSpell(engine, this.caster, this.spellId, this.freeCast);
    let spell = cast.spell;
    const resolved = cast.resolved;
    if (!spell) {
      return { success: false, cost: 0, message: `Unknown spell: ${this.spellId}` };
    }
    if (cast.unslotted) {
      return { success: false, cost: 0, message: `${spell.name} is in no grimoire slot. Place it in the spellbook to cast it.` };
    }

    // What the caster wears, and a hero's perks (`effectiveManaCost`, which the HUD reads too).
    const effectiveManaCost = player ? effectiveManaCostOf(player, spell) : spell.manaCost;

    // Validate every cost (Seiðr, HP) before paying any of them,
    // so a cast rejected on its second cost never leaves the first one spent. Before the aim is
    // judged, too: no other target would help a hero who can't pay.
    const paysCosts = player !== null && !this.freeCast;
    const hpCost = player && paysCosts ? effectiveHpCostOf(player, spell, resolved?.lentHpCost) : 0;
    let manaDeficit = 0;
    if (player && paysCosts) {
      if (effectiveManaCost > 0 && player.mana < effectiveManaCost) {
        if (!canOvercast(engine)) {
          return {
            success: false,
            cost: 0,
            message: `Not enough ${resolveManaTerms(engine.manifest).name} to cast ${spell.name}! (Requires ${effectiveManaCost} ${resolveManaTerms(engine.manifest).unit}, have ${player.mana})`,
          };
        }
        manaDeficit = effectiveManaCost - player.mana;
      }
      // A blood price is paid from current HP, and never with the last of it.
      if (hpCost > 0 && player.hp <= hpCost) {
        return {
          success: false,
          cost: 0,
          message: `Not enough life to cast ${spell.name}! (Requires ${hpCost} HP, have ${player.hp})`,
        };
      }
    }

    if (aimedAtSelf(spell, this.caster, this.targetX, this.targetY)) {
      return refuseAim(`${spell.name} needs a direction: aim it away from yourself.`);
    }

    // A hostile cast at the hero, landing or not: it ends a rest as a hit does (owner, P-36).
    const hero = engine.player;
    if (!isPlayer && this.targetX === hero.x && this.targetY === hero.y && hero.isHostileTo(this.caster)) {
      engine.emitGameEvent({ type: 'spell_aimed', turn: engine.turnCount, actorId: this.caster.id, targetId: hero.id, spellId: spell.id });
    }

    // The creature the cast lands on: for a ray, whoever its trace strikes first, as the
    // pipeline resolves it (a Blood Reap aimed past a healthy foe judged the one behind).
    let targetEntity = engine.map.getEntityAt(this.targetX, this.targetY);
    if (spell.targetingMode === 'ray' || spell.targetingMode === 'bounce_ray' || spell.targetType === 'ray') {
      const hitId = castGeometry(engine, spell, this.caster, { x: this.targetX, y: this.targetY }).ray?.hitEntityId;
      targetEntity = hitId ? engine.map.getEntityById(hitId) : null;
    }

    // Check near-death condition if required by spell (e.g. execution spells like Blood Reap)
    if (spell.maxTargetHpPercent !== undefined) {
      if (!targetEntity || !targetEntity.isAlive()) {
        return refuseAim('No living target found to reap!');
      }
      const maxHp = targetEntity.maxHp;
      const threshold = Math.max(10, Math.floor(maxHp * spell.maxTargetHpPercent));
      if (targetEntity.hp > threshold) {
        return refuseAim(
          `${targetEntity.name} is too healthy to reap! The victim must be near death (<= ${Math.round(spell.maxTargetHpPercent * 100)}% HP).`
        );
      }
    }

    // An inventory spell with nothing to work on is refused before any cost is paid (§4).
    const mode = spell.targetingMode ?? spell.targetType;
    if (player && mode === 'inventory_item' && !SpellPipeline.inventoryTargetOf(player, this.itemTargetId)) {
      engine.log(SpellPipeline.NO_INVENTORY_TARGET);
      return { success: false, cost: 0, message: SpellPipeline.NO_INVENTORY_TARGET };
    }

    // As is a hero's blink, swap or ray aimed where it can't work, or a blink that would maroon them.
    const refusal = player && SpellPipeline.aimRefusal(engine, player, spell, { x: this.targetX, y: this.targetY });
    if (refusal) return refuseAim(refusal);

    // Nor does healing at full health cost anything. Logged here, since a self cast's key drops the result.
    const healRefusal = player && paysCosts ? SpellPipeline.healRefusal(engine, player, spell, resolved?.lends ?? []) : null;
    if (healRefusal) {
      engine.log(healRefusal);
      return { success: false, cost: 0, message: healRefusal };
    }

    // Wildfire: a damaging spell takes a random element of the pack's, once nothing refuses the cast.
    if (wearsFlag(this.caster, 'randomSpellElement') && spell.element && spell.effects?.some((e) => e.type === 'damage')) {
      const elements = engine.affinityMatrix
        .getAllElements()
        .filter((e) => !e.excludeFromRandom)
        .map((e) => e.id)
        .filter((e) => e !== 'healing' && e !== 'physical');
      if (elements.length > 0) {
        spell = withElement(spell, elements[Math.floor(engine.rng() * elements.length)]);
        engine.log(`Wildfire turns ${spell.name} to ${spell.element}!`);
      }
    }

    if (player && paysCosts) {
      if (effectiveManaCost > 0) {
        if (manaDeficit > 0) {
          player.consumeMana(player.mana);
        } else {
          player.consumeMana(effectiveManaCost);
        }
      }

      if (hpCost > 0) {
        player.hp -= hpCost;
        engine.log(`You pay ${hpCost} HP in blood to cast ${spell.name}. (HP: ${player.hp}/${player.maxHp})`);
      }
    }

    // Swift: a hero's cast from a slot with it takes a share of a turn. Statuses still tick
    // once per action, as under haste.
    const castTime = player && !this.freeCast ? castSlotStats(player, spell.id).castTimeFraction : 1;
    const actionCost = Math.max(1, Math.round(this.caster.getActionCost(100) * castTime));
    this.caster.consumeEnergy(actionCost);

    flightRecorder.recordSpell(
      this.caster.name,
      spell.name,
      { x: this.targetX, y: this.targetY },
      spell.element
    );

    // A delayed spell marks where it will land; it resolves when its countdown runs out (`delayedBlast.ts`).
    const result = spell.channel && player && !this.freeCast
      ? startSpellChannel(engine, spell, this.caster, this.freeCast, actionCost)
      : spell.delay
      ? layDelayedBlast(engine, spell, this.caster, { x: this.targetX, y: this.targetY }, this.freeCast, actionCost)
      : SpellPipeline.executeSpell(
          engine,
          spell,
          this.caster,
          { x: this.targetX, y: this.targetY },
          this.itemTargetId,
          actionCost,
          resolved ? castShaping(engine, resolved) : undefined
        );

    // A cast paid partly from debt rolls a surge from the pack's overflow table, unless it
    // killed its caster (a blink onto a trap).
    if (player && paysCosts && manaDeficit > 0 && player.isAlive()) {
      const overflowRes = ManaOverflowManager.evaluateOverflow(engine, this.caster, manaDeficit, {
        accrueDebt: !wearsFlag(player, 'overflowNoDebt'),
        tierShift: sumWorn(player, 'overflowTierShift'),
        tierShiftCap: lowestWorn(player, 'overflowTierShiftCap'),
      });
      if (overflowRes.effects.length > 0) {
        result.effects = [...(result.effects ?? []), ...overflowRes.effects];
      }
    }

    return result;
  }
}

export class ZapWandAction implements Action {
  public readonly user: Actor;
  public readonly wand: WandItem;
  public readonly targetX: number;
  public readonly targetY: number;

  /** The acting entity, as the pipeline resolves it for hooks (§4). */
  get actor(): Actor {
    return this.user;
  }

  constructor(user: Actor, wand: WandItem, targetX: number, targetY: number) {
    this.user = user;
    this.wand = wand;
    this.targetX = targetX;
    this.targetY = targetY;
  }

  public perform(engine: GameEngine): ActionResult {
    if (!this.wand.canZap()) {
      const name = this.wand.identified ? this.wand.name : this.wand.unidentifiedName;
      const msg = `The ${name} is depleted of charges and produces only a faint fizzle.`;
      engine.log(msg);
      return { success: false, cost: 0, message: msg };
    }

    // Refused before the zap, so the wand spends no charge and an unknown wand names nothing.
    const { spell } = resolveCastSpell(engine, this.user, this.wand.spellId, true);
    if (spell && aimedAtSelf(spell, this.user, this.targetX, this.targetY)) {
      return refuseAim(`The ${this.wand.displayName} needs a direction: aim it away from yourself.`);
    }

    this.wand.useCharge();
    if (this.user instanceof Player) {
      engine.log(`You zap the ${this.wand.displayName}!`);
    } else {
      engine.log(`${this.user.name} zaps the ${this.wand.displayName}!`);
    }

    // Known while it casts, so a wand of an inventory spell never picks itself as the unknown item.
    const wasIdentified = this.wand.identified;
    this.wand.identified = true;

    // Cast wand's spell directly with 0 mana cost
    const castAction = new CastSpellAction(
      this.user,
      this.wand.spellId,
      this.targetX,
      this.targetY,
      undefined,
      true
    );
    const result = castAction.perform(engine);
    // Any other cast refused before it began spends no turn, so it spends no charge either,
    // as a refused scroll stays in the pack.
    // Nor does it tell what an unknown wand is.
    if (!result.success && result.cost === 0) {
      this.wand.charges += 1;
      this.wand.identified = wasIdentified;
    } else if (!wasIdentified) {
      engine.log(`It proves to be the ${this.wand.displayName}.`);
    }
    return result;
  }
}

export class ReadScrollAction implements Action {
  public readonly user: Actor;
  public readonly scroll: ScrollItem;
  public readonly targetX: number;
  public readonly targetY: number;
  public readonly itemTargetId?: string;

  /** The acting entity, as the pipeline resolves it for hooks (§4). */
  get actor(): Actor {
    return this.user;
  }

  constructor(
    user: Actor,
    scroll: ScrollItem,
    targetX = 0,
    targetY = 0,
    itemTargetId?: string
  ) {
    this.user = user;
    this.scroll = scroll;
    this.targetX = targetX;
    this.targetY = targetY;
    this.itemTargetId = itemTargetId;
  }

  public perform(engine: GameEngine): ActionResult {
    // Off the hero's hands, tile or companion before the cast, which may take the hero elsewhere.
    const putBack = useUp(engine, this.user, this.scroll);
    if (!putBack) return outOfReach(engine, this.scroll);

    this.scroll.identified = true;
    const name = this.scroll.unitDisplayName;
    const isPlayer = this.user instanceof Player;
    engine.log(isPlayer ? `You read the ${name}.` : `${this.user.name} reads the ${name}.`);

    const castAction = new CastSpellAction(
      this.user,
      this.scroll.spellId,
      this.targetX,
      this.targetY,
      this.itemTargetId,
      true
    );
    let result: ActionResult;
    try {
      result = castAction.perform(engine);
    } catch (error) {
      // The pipeline isolates a broken cast and charges no turn for it, so it takes no scroll either.
      putBack();
      throw error;
    }
    // Only a cast that takes spends the scroll, and only one of a stack.
    if (result.success) {
      engine.log(isPlayer ? `The ${name} crumbles to dust in your hands!` : `The ${name} crumbles to dust!`);
    } else {
      putBack();
    }
    return result;
  }
}

export class DrinkPotionAction implements Action {
  public readonly user: Actor;
  public readonly potion: PotionItem;

  /** The acting entity, as the pipeline resolves it for hooks (§4). */
  get actor(): Actor {
    return this.user;
  }

  constructor(user: Actor, potion: PotionItem) {
    this.user = user;
    this.potion = potion;
  }

  public perform(engine: GameEngine): ActionResult {
    // A draught that can only grant levels is refused, and kept, once there are none to grant.
    if (
      this.user instanceof Player &&
      this.user.isAtLevelCap &&
      this.potion.effects.length > 0 &&
      this.potion.effects.every((effect) => effect.type === 'gain_level')
    ) {
      return { success: false, cost: 0, message: `${this.user.name} is already at the height of their power; the draught would be wasted.` };
    }

    // One draught of a stack; a single bottle is gone, wherever it stood.
    if (!useUp(engine, this.user, this.potion)) return outOfReach(engine, this.potion);
    this.potion.identified = true;

    const actionCost = this.user.getActionCost(100);
    this.user.consumeEnergy(actionCost);

    const messages: string[] = [];

    // Sequentially resolve all declarative consumable effects
    for (const effect of this.potion.effects) {
      switch (effect.type) {
        case 'restore_hp': {
          const amount = typeof effect.amount === 'number' ? effect.amount : parseInt(effect.amount, 10) || 20;
          const healed = this.user.heal(amount);
          messages.push(`recovering ${healed} HP (${this.user.hp}/${this.user.maxHp})`);
          break;
        }
        case 'restore_mana': {
          const amount = typeof effect.amount === 'number' ? effect.amount : parseInt(effect.amount, 10) || 15;
          if (this.user instanceof Player) {
            const restored = this.user.restoreMana(amount);
            messages.push(`restoring ${restored} ${resolveManaTerms(engine.manifest).name} (${this.user.mana}/${this.user.maxMana})`);
          }
          break;
        }
        case 'cure_status': {
          if (effect.status === 'all') {
            // Every affliction (`StatusHandler.affliction`), not a status named "all".
            const afflictions = this.user.statusManager.getAfflictions();
            for (const s of afflictions) this.user.statusManager.removeStatus(s.type);
            messages.push(afflictions.length ? `purging ${afflictions.map((s) => s.type).join(', ')}` : 'finding nothing to purge');
          } else {
            const purged = this.user.statusManager.removeStatus(effect.status);
            messages.push(purged ? `purging ${effect.status}` : `finding no ${effect.status} to purge`);
          }
          break;
        }
        case 'apply_status': {
          // Through the drinker, as every other path applies a status: its immunities (worn
          // ones too) refuse it, and the handler's `onApply` runs.
          const applied = this.user.statusManager.applyStatus(
            { type: effect.status, duration: effect.duration, potency: effect.potency ?? 1 },
            [],
            this.user,
            engine
          );
          messages.push(applied ? `gaining ${effect.status} for ${effect.duration} turns` : `shrugging off ${effect.status}`);
          break;
        }
        case 'gain_xp': {
          if (this.user instanceof Player) {
            // Through the one award path, so a level-up logs, toasts and emits like a kill's.
            awardPlayerXp(engine, effect.amount);
            messages.push(`gaining ${effect.amount} ${engine.manifest?.branding?.xpName ?? 'XP'}`);
          }
          break;
        }
        case 'gain_level': {
          if (this.user instanceof Player) {
            const from = this.user.level;
            for (let i = 0; i < (effect.levels ?? 1) && !this.user.isAtLevelCap; i++) {
              awardPlayerXp(engine, Math.max(1, this.user.xpToNextLevel - this.user.xp));
            }
            const gained = this.user.level - from;
            messages.push(gained > 0 ? `rising to level ${this.user.level}` : 'finding nothing left to rise to');
          }
          break;
        }
        case 'gain_stat': {
          // Through the one permanent-gift path, so Constitution raises max HP and
          // Intelligence max mana with it. Applies to the player's core attributes.
          if (this.user instanceof Player) {
            this.user.modifyAttribute(effect.stat, effect.amount);
            messages.push(`increasing ${effect.stat} by ${effect.amount}`);
          }
          break;
        }
        case 'teleport': {
          SpellPipeline.teleportEntity(engine, this.user, effect.range ?? 6, effect.random ?? true);
          messages.push(`teleporting through space`);
          break;
        }
        case 'radial_status': {
          const targets = findTaggedEntitiesInRadius(
            engine,
            { x: this.user.x, y: this.user.y },
            effect.radius,
            effect.tags
          );
          let affected = 0;
          for (const target of targets) {
            // Everyone in range but the user, allies included (the hero's companion), as a
            // spell burst's friendly fire.
            if (target.id === this.user.id) continue;
            const applied = target.statusManager.applyStatus(
              { type: effect.status, duration: effect.duration, potency: effect.potency },
              target.statusImmunities,
              target,
              engine
            );
            if (applied) affected++;
          }
          if (affected > 0) {
            messages.push(`afflicting ${affected} nearby ${effect.tags.join('/')} creature(s) with ${effect.status}`);
          }
          break;
        }
        case 'release_gas': {
          const r = effect.radius;
          for (let y = this.user.y - r; y <= this.user.y + r; y++) {
            for (let x = this.user.x - r; x <= this.user.x + r; x++) {
              if (Math.hypot(x - this.user.x, y - this.user.y) > r + 0.5 || !engine.map.isPassable(x, y)) continue;
              engine.surfaces.layGas(engine, x, y, effect.gas, effect.duration);
            }
          }
          messages.push(`releasing a cloud of ${effect.gas.replace(/_/g, ' ')}`);
          break;
        }
      }
    }

    const detailMsg = messages.length > 0 ? `: ${messages.join(', ')}.` : '.';
    const isPlayer = this.user instanceof Player;
    const finalMsg = isPlayer
      ? `You drink the ${this.potion.unitDisplayName}${detailMsg}`
      : `${this.user.name} drinks the ${this.potion.unitDisplayName}${detailMsg}`;
    engine.log(finalMsg);
    return { success: true, cost: actionCost, message: finalMsg };
  }
}

/** Whether the hero can rearrange the grimoires without spending a turn: in town, or with no foe in view. */
function canEditGrimoireFreely(engine: GameEngine, player: Player): boolean {
  if (engine.currentFloor === 0) return true;
  return !engine.map.getAllEntities().some((e) => e.isAlive() && e.isHostileTo(player) && engine.fov.isVisible(e.x, e.y));
}

/** A grimoire edit is free in town or with no foe in view, and takes a turn otherwise. */
function grimoireEditCost(engine: GameEngine, player: Player, inFightMessage: string): ActionResult {
  if (canEditGrimoireFreely(engine, player)) return { success: true, cost: 0 };
  const cost = player.getActionCost(BASE_ACTION_COST);
  player.consumeEnergy(cost);
  engine.log(inFightMessage);
  return { success: true, cost, message: inFightMessage };
}

/**
 * Places a known spell in a slot of an open grimoire, under the three-grimoire model
 * (`Player.placeGrimoireSpell`): placing it again moves it, and a spell already in the
 * slot swaps into its old one.
 */
export class PlaceGrimoireSpellAction implements Action {
  public readonly player: Player;
  public readonly spellId: string;
  public readonly grimoireId: string;
  public readonly x: number;
  public readonly y: number;

  get actor(): Entity {
    return this.player;
  }

  constructor(player: Player, spellId: string, grimoireId: string, x: number, y: number) {
    this.player = player;
    this.spellId = spellId;
    this.grimoireId = grimoireId;
    this.x = x;
    this.y = y;
  }

  public perform(engine: GameEngine): ActionResult {
    if (!this.player.isAlive()) return { success: false, cost: 0, message: 'The dead write nothing in their grimoire.' };
    if (!this.player.placeGrimoireSpell(this.spellId, { grimoireId: this.grimoireId, x: this.x, y: this.y })) {
      return { success: false, cost: 0, message: 'That slot cannot take that spell.' };
    }
    return grimoireEditCost(engine, this.player, 'With foes in sight, rewriting your grimoire takes a turn.');
  }
}

/** Forgets a known spell for the rest of the run (`Player.forgetSpell`). */
export class ForgetSpellAction implements Action {
  public readonly player: Player;
  public readonly spellId: string;

  get actor(): Entity {
    return this.player;
  }

  constructor(player: Player, spellId: string) {
    this.player = player;
    this.spellId = spellId;
  }

  public perform(engine: GameEngine): ActionResult {
    if (!this.player.isAlive()) return { success: false, cost: 0, message: 'The dead forget nothing more.' };
    if (!this.player.spellsKnown.includes(this.spellId)) return { success: false, cost: 0, message: 'You do not know that spell.' };
    this.player.forgetSpell(this.spellId);
    return grimoireEditCost(engine, this.player, 'With foes in sight, letting a spell go takes a turn.');
  }
}

/**
 * Learns a spell the hero was offered while every slot was full, once one is free (the
 * placement card: forget one, then accept). Not now is simply not calling this.
 */
export class AcceptSpellOfferAction implements Action {
  public readonly player: Player;
  public readonly spellId: string;

  get actor(): Entity {
    return this.player;
  }

  constructor(player: Player, spellId: string) {
    this.player = player;
    this.spellId = spellId;
  }

  public perform(engine: GameEngine): ActionResult {
    if (!this.player.isAlive()) return { success: false, cost: 0, message: 'The dead learn nothing more.' };
    if (!this.player.pendingSpellOffers.includes(this.spellId)) return { success: false, cost: 0, message: 'No one is offering you that spell.' };
    const result = this.player.learnSpellResult(this.spellId);
    if (result.outcome !== 'learned') return { success: false, cost: 0, message: 'Every slot is still full. Forget a spell to make room.' };
    const name = engine.manifest?.spells?.find((s) => s.id === this.spellId)?.name ?? this.spellId;
    engine.log(`You have learned ${name}!`);
    return grimoireEditCost(engine, this.player, 'With foes in sight, learning a spell takes a turn.');
  }
}

/**
 * Claims a free forge a choice offered (Ivalda's, Skuld's): `element` onto a known spell,
 * the offer's own element when it fixes one. Not now is simply not calling this.
 */
export class ClaimForgeOfferAction implements Action {
  public readonly player: Player;
  /** The offer's place in `Player.pendingForgeOffers`. */
  public readonly offerIndex: number;
  public readonly spellId: string;
  public readonly element: string;

  get actor(): Entity {
    return this.player;
  }

  constructor(player: Player, offerIndex: number, spellId: string, element: string) {
    this.player = player;
    this.offerIndex = offerIndex;
    this.spellId = spellId;
    this.element = element;
  }

  public perform(engine: GameEngine): ActionResult {
    if (!this.player.isAlive()) return { success: false, cost: 0, message: 'The dead forge nothing more.' };
    const offer = this.player.pendingForgeOffers[this.offerIndex];
    if (!offer) return { success: false, cost: 0, message: 'No one is offering you a forge.' };
    if (!forgeOfferElements(engine, offer).includes(this.element)) return { success: false, cost: 0, message: `This forge cannot add ${this.element}.` };
    const refusal = forgeRefusal(engine, this.player, this.spellId, this.element);
    if (refusal) return { success: false, cost: 0, message: refusal };
    this.player.takeForgeOffer(this.offerIndex);
    this.player.forgeSpell(this.spellId, this.element, offer.fated);
    const spell = engine.manifest?.spells?.find((s) => s.id === this.spellId) ?? getSpell(this.spellId);
    if (spell) engine.log(`${offer.source}: ${spell.name} is now ${forgedTitle(this.player.grimoireSystem!, this.player.grimoireState!, spell)}.`);
    return grimoireEditCost(engine, this.player, 'With foes in sight, forging a spell takes a turn.');
  }
}

/**
 * Picks the stat for a grimoire axis that has none yet: Máni's first at the start of the run,
 * each other grimoire's when it opens. Free; changing a picked stat is a service, not this.
 */
export class PickGrimoireStatAction implements Action {
  public readonly player: Player;
  public readonly grimoireId: string;
  public readonly axis: GrimoireAxis;
  public readonly statId: string;

  get actor(): Entity {
    return this.player;
  }

  constructor(player: Player, grimoireId: string, axis: GrimoireAxis, statId: string) {
    this.player = player;
    this.grimoireId = grimoireId;
    this.axis = axis;
    this.statId = statId;
  }

  public perform(): ActionResult {
    const outcome = this.player.assignGrimoireStat(this.grimoireId, this.axis, this.statId);
    return outcome === 'ok' ? { success: true, cost: 0 } : { success: false, cost: 0, message: STAT_PICK_REFUSALS[outcome] };
  }
}

const STAT_PICK_REFUSALS: Record<Exclude<StatPickOutcome, 'ok'>, string> = {
  'unknown-grimoire': 'There is no such grimoire.',
  closed: 'That grimoire has not opened yet.',
  'unknown-stat': 'There is no such stat.',
  'no-axis': 'No slot of that grimoire reaches along that axis.',
  'stat-in-use': 'That stat already sits on another axis.',
  'already-picked': 'That axis already has its stat.',
  'axis-unpicked': 'Choose a stat for every axis of that grimoire.',
};
