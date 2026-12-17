import type { GameEngine } from '../engine';
import type { Entity } from '../entities/entity';
import { Monster } from '../entities/monster';
import { Player } from '../entities/player';
import { getMonsterCategory, hasMasteryPerk } from '../compendium/compendiumManager';
import { productAgainst, shrugsAffliction, sumAgainst } from '../compendium/familyPerks';
import { ANATOMIST_CRIT_CHANCE } from '../compendium/types';
import { HookDispatcher } from '../hooks/hookDispatcher';
import type { ItemModifier } from '../items/modifiers';
import { afflictionDuration, highestWorn, productWorn, sumWorn } from '../items/wornModifiers';
import { calculateElementalDamage } from '../magic/elements';
import { deliverSummonLends } from '../magic/summonLends';
import { attributeScalingOf, dexterityEvasion, intelligenceEvasion, meleeHitPercent, strengthMeleeBonus } from './attributeScaling';
import { harm } from './deathResolver';
import { applyImpulse } from './impulse';
import { resolveCombatMitigation } from './mitigationPipeline';

/**
 * The steps of one melee blow, in the order `MeleeAttackAction.perform` takes them: the rolls to
 * land it, its damage, then what it leaves behind. Each step draws from `engine.rng` only when
 * its chance is above nothing, so a pack without a mechanic keeps its stream of rolls.
 */

const DEFAULT_MIN_DAMAGE = 1;
const DEFAULT_CRIT_MULTIPLIER = 1.5;

/** Who strikes whom. */
export interface Strike {
  engine: GameEngine;
  attacker: Entity;
  defender: Entity;
}

/** A blow that has landed: what it dealt, and whether that was mortal. */
export interface LandedBlow extends Strike {
  damageDealt: number;
  killed: boolean;
}

/**
 * The attacker's hit roll: the pack's base chance, moved by Dexterity and by what it wears and
 * holds (Sure Shot); 100 means no roll.
 */
export function rollsMiss({ engine, attacker }: Strike): boolean {
  const hitPercent = Math.min(100, meleeHitPercent(attacker, attributeScalingOf(engine.manifest)) + sumWorn(attacker, 'meleeHitBonus'));
  return hitPercent < 100 && engine.rng() * 100 >= hitPercent;
}

/**
 * The line of a blow the defender evades, or nothing when it lands: by its Dexterity, the Survivor
 * perk (+10% for the player against a mastered species) and what it wears (Trickster's Step).
 */
export function rollEvasion({ engine, attacker, defender }: Strike): string | undefined {
  const scaling = attributeScalingOf(engine.manifest);
  const perkEvasion =
    attacker instanceof Monster && defender instanceof Player && engine.compendium
      ? engine.compendium.getMasteryEvasionBonus(attacker.definitionId, getMonsterCategory(engine, attacker.definitionId)?.id)
      : 0;
  const evasion =
    sumWorn(defender, 'evasionBonus') + perkEvasion + dexterityEvasion(defender, scaling) + intelligenceEvasion(defender, scaling, sumWorn(defender, 'evasionPerIntelligence'));
  if (evasion <= 0 || engine.rng() >= evasion) return undefined;
  return perkEvasion > 0
    ? `${defender.name} anticipates ${attacker.name}'s attack and evades cleanly! (Survivor Perk)`
    : `${defender.name} evades ${attacker.name}'s attack!`;
}

/** Slayer's Compendium Offensive Mastery (Anatomist: ignore 50% defense, +25% crit dmg). */
export function isAnatomistBlow({ engine, attacker, defender }: Strike): boolean {
  return attacker instanceof Player && defender instanceof Monster && hasMasteryPerk(engine, defender.definitionId, 'anatomist');
}

/** The blow's own damage, before what the attacker wears scales it: the pack's formula, or the default one. */
export function rollDamage(strike: Strike, isAnatomist: boolean): { damage: number; isCrit: boolean } {
  const { engine, attacker, defender } = strike;
  const combatConfig = engine.manifest?.combatConfig;
  const minDamage = combatConfig?.minDamage ?? DEFAULT_MIN_DAMAGE;
  if (combatConfig?.calculateDamage) {
    const custom = combatConfig.calculateDamage(attacker, defender, engine);
    return { damage: Math.max(minDamage, custom.damage), isCrit: custom.isCrit ?? false };
  }

  // Strength adds to the blow before the foe's defense is taken off (tracker 3.2).
  const strength = strengthMeleeBonus(attacker, attributeScalingOf(engine.manifest));
  let damage = Math.max(minDamage, attacker.attack + strength - defenseLeft(strike, isAnatomist));

  const isCrit = rollsCrit(strike, isAnatomist);
  if (isCrit) {
    const mult = Math.max(combatConfig?.critMultiplier ?? DEFAULT_CRIT_MULTIPLIER, highestWorn(attacker, 'critMultiplier') ?? 0) + (isAnatomist ? 0.25 : 0);
    damage = Math.max(minDamage, Math.round(damage * mult));
  }

  const variance = combatConfig?.damageVariance ?? 0;
  if (variance > 0) {
    const factor = 1 + (engine.rng() * 2 * variance - variance);
    damage = Math.max(minDamage, Math.round(damage * factor));
  }
  return { damage, isCrit };
}

/**
 * Critical strike: the pack's chance, or Anatomist's own against a mastered family (a pack with no
 * base crit, cotw, would otherwise give the perk nothing to raise), plus what the attacker wears
 * and holds (Thor's Wrath).
 */
function rollsCrit({ engine, attacker }: Strike, isAnatomist: boolean): boolean {
  const own = engine.manifest?.combatConfig?.critChance || (isAnatomist ? ANATOMIST_CRIT_CHANCE : 0);
  const chance = own + sumWorn(attacker, 'critChanceBonus');
  return chance > 0 && engine.rng() < chance;
}

/** The defender's defense after penetration: Anatomist ignores half of it; what the attacker wears and holds, more (Sunder). */
function defenseLeft({ engine, attacker, defender }: Strike, isAnatomist: boolean): number {
  const penetration = Math.min(
    1,
    (isAnatomist ? 0.5 : 0) + sumWorn(attacker, 'defensePenetration') + sumAgainst(engine, attacker, defender, 'defensePenetration')
  );
  return penetration > 0 ? Math.floor(defender.defense * (1 - penetration)) : defender.defense;
}

/**
 * Melee scaling, by data: any modifier that carries it (Blessed and Chaotic do). A modifier with a
 * below-half-health multiplier (Berserkergang) uses that one instead while the attacker is at or below half.
 */
export function scaleByModifiers({ engine, attacker }: Strike, modifiers: ItemModifier[], damage: number): number {
  const belowHalf = attacker.hp * 2 <= attacker.maxHp;
  let scaled = damage;
  for (const mod of modifiers) {
    const multiplier = belowHalf && mod.belowHalfHpMeleeMultiplier ? mod.belowHalfHpMeleeMultiplier : mod.meleeDamageMultiplier;
    if (multiplier) scaled = Math.round(scaled * multiplier);
    if (mod.meleeDamageFlatBonus) scaled += mod.meleeDamageFlatBonus;
    if (mod.meleeDamageRoll) {
      const [lo, hi] = mod.meleeDamageRoll;
      scaled = Math.round(scaled * (lo + engine.rng() * (hi - lo)));
    }
  }
  return scaled;
}

type TagBonus = NonNullable<ItemModifier['tagBonuses']>[number];

/**
 * Tag-based bonuses, by data: Holy against the undead, Hel-touched against the living, one per
 * modifier. A bonus may also heal the attacker a share of the blow (applied once it has landed).
 */
export function addTagBonuses({ engine, defender }: Strike, modifiers: ItemModifier[], damage: number): { damage: number; lifestealPercent: number } {
  let raised = damage;
  let lifestealPercent = 0;
  for (const mod of modifiers) {
    const bonus = mod.tagBonuses?.find((b) => defender.hasTag(b.tag));
    if (!bonus) continue;
    raised = Math.round(raised * bonus.multiplier) + bonus.flatBonus;
    lifestealPercent += bonus.healPercentOfDamage ?? 0;
    engine.log(bonus.message || tagBonusLine(mod, bonus, defender));
  }
  return { damage: raised, lifestealPercent };
}

function tagBonusLine(mod: ItemModifier, bonus: TagBonus, defender: Entity): string {
  const percent = Math.round((bonus.multiplier - 1) * 100);
  if (mod.category === 'holy') return `Holy radiance blazes against ${defender.name}! (+${percent}% / +${bonus.flatBonus} Holy damage)`;
  const flat = bonus.flatBonus ? ` / +${bonus.flatBonus}` : '';
  return `${mod.name} bites deep into ${defender.name}! (+${percent}%${flat})`;
}

/**
 * The blow after the defender's side of it: the mitigation pipeline (aspect alignment), what it
 * wears against melee in particular (Shield-Wall) and its family perk against the attacker's
 * family (Grave-Warden). The general `damageTakenMultiplier` (Hexed, Glass Fury) applies inside
 * `Actor.takeDamage`.
 */
export function mitigate({ engine, attacker, defender }: Strike, rawDamage: number): number {
  const { finalDamage } = resolveCombatMitigation(attacker, defender, rawDamage, engine);
  const meleeTaken = productWorn(defender, 'meleeDamageTakenMultiplier') * productAgainst(engine, defender, attacker, 'damageTakenMultiplier');
  if (meleeTaken === 1) return finalDamage;
  return Math.max(finalDamage > 0 ? 1 : 0, Math.round(finalDamage * meleeTaken));
}

/** Mirror Hide: a share of the blow comes back at the attacker. Says whether that killed it. */
export function reflectKills({ engine, attacker, defender, damageDealt }: LandedBlow): boolean {
  const reflectPercent = sumWorn(defender, 'reflectMeleePercent');
  if (reflectPercent <= 0 || damageDealt <= 0) return false;
  harm(engine, attacker, Math.round(damageDealt * reflectPercent), undefined, {
    by: defender,
    landed: ({ damageDealt: back }) => {
      if (back > 0) engine.log(`${defender.name}'s hide turns ${back} of the blow back on ${attacker.name}!`);
    },
  });
  return !attacker.isAlive();
}

/** The hooks a landed blow fires: onBlock (a defender whose defense stops some of it), onHit, onDamageTaken. */
export function dispatchBlowHooks({ engine, attacker, defender, damageDealt }: LandedBlow): void {
  const blow = { engine, attacker, defender, damage: damageDealt };
  if (defender.defense > 0) HookDispatcher.dispatch('onBlock', { ...blow });
  HookDispatcher.dispatch('onHit', { ...blow });
  if (damageDealt > 0) HookDispatcher.dispatch('onDamageTaken', { ...blow });
}

/** What a blow that did not kill leaves on the defender, in order: afflictions, statuses, a throw, a summon's lends. */
export function leaveBehind(blow: LandedBlow, modifiers: ItemModifier[]): void {
  if (blow.killed) return;
  afflictByBite(blow);
  if (blow.damageDealt <= 0) return;
  applyOnHitStatuses(blow, modifiers);
  knockBack(blow);
  // A summon's blow carries what its summoning cast borrowed (P-31); a lent hit that kills resolves its own death.
  const { engine, attacker, defender } = blow;
  if (attacker instanceof Monster && attacker.lentHits && defender.isAlive()) deliverSummonLends(engine, attacker, defender);
}

/** On-hit status affliction (e.g. Giant Rat venomous bite). */
function afflictByBite({ engine, attacker, defender }: LandedBlow): void {
  if (!(attacker instanceof Monster) || !attacker.onHitAffliction) return;
  const aff = attacker.onHitAffliction;
  const isSurvivor = defender instanceof Player && hasMasteryPerk(engine, attacker.definitionId, 'survivor');

  // Survivor: 25% chance to shrug off affliction entirely; a family perk may add its own (Spirit-Ward).
  if (isSurvivor && engine.rng() < 0.25) {
    engine.log(`${defender.name}'s Survivor instincts shrug off ${attacker.name}'s ${aff.type}!`);
    return;
  }
  if (shrugsAffliction(engine, defender, attacker, aff.type) || engine.rng() >= aff.chance) return;

  // Survivor: halve the duration of debuffs; what the defender wears may shorten it too (Iron Stomach).
  const duration = afflictionDuration(defender, aff.type, isSurvivor ? Math.max(1, Math.floor(aff.duration * 0.5)) : aff.duration);
  const applied = defender.statusManager.applyStatus(
    { type: aff.type, duration, potency: aff.potency, sourceEntityId: attacker.id },
    defender.statusImmunities,
    defender,
    engine
  );
  if (!applied) return;
  const survivorNote = isSurvivor ? ' (Duration halved by Survivor)' : '';
  engine.log(`${attacker.name}'s bite infects ${defender.name} with ${aff.type}!${survivorNote}`);
}

/** A status the attacker's blows leave behind (Bone-Breaker's slow), by what it wears. */
function applyOnHitStatuses({ engine, attacker, defender }: LandedBlow, modifiers: ItemModifier[]): void {
  for (const mod of modifiers) {
    const on = mod.onHitStatus;
    if (!on || engine.rng() >= on.chance) continue;
    const applied = defender.statusManager.applyStatus(
      { type: on.status, duration: afflictionDuration(defender, on.status, on.duration), potency: on.potency, sourceEntityId: attacker.id },
      defender.statusImmunities,
      defender,
      engine
    );
    if (applied) engine.log(`${attacker.name}'s blow leaves ${defender.name} ${on.status}!`);
  }
}

/**
 * A blow that knocks the foe back, by what the attacker wears and holds, and its family perk
 * against the foe's family (Giant-Bane). A perk that throws a share of blows (Landslide) rolls
 * only for a blow that landed and left the foe standing.
 */
function knockBack({ engine, attacker, defender }: LandedBlow): void {
  if (!defender.isAlive()) return;
  let knockback = sumWorn(attacker, 'meleeKnockback') + sumAgainst(engine, attacker, defender, 'meleeKnockback');
  const throwChance = sumWorn(attacker, 'meleeKnockbackChance');
  if (throwChance > 0 && engine.rng() < throwChance) knockback += 1;
  if (knockback > 0) {
    applyImpulse(engine, attacker, defender, Math.sign(defender.x - attacker.x), Math.sign(defender.y - attacker.y), knockback);
  }
}

/** What the hero's weapon adds by its element ("of Fire", "of Cold", "of Lightning"), or nothing. */
export function strikeWithAffix({ engine, attacker, defender }: Strike): { damageDealt: number; killed: boolean; element: string; line: string } | undefined {
  if (!(attacker instanceof Player)) return undefined;
  const weapon = attacker.inventory.paperdoll.getItem('mainHand');
  const affix = weapon?.elementalAffix;
  if (!weapon || !affix) return undefined;
  const terrain = engine.surfaces?.terrainAt(engine, defender.x, defender.y);
  const { finalDamage } = calculateElementalDamage(affix.bonusDamage, affix.element, defender.affinityTo(affix.element), undefined, terrain);
  if (finalDamage <= 0) return undefined;
  const { damageDealt, killed } = harm(engine, defender, finalDamage, undefined, { unsettled: true });
  const line = `${attacker.name}'s ${weapon.name} bursts with ${affix.element} for ${damageDealt} bonus damage!`;
  engine.log(line);
  engine.surfaces?.triggerElementalReaction(defender.x, defender.y, affix.element, affix.bonusDamage, engine, defender);
  return { damageDealt, killed, element: affix.element, line };
}
