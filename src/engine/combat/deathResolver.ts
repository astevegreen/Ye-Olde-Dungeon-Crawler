import { resolveManaTerms } from '../types/manifest';
import type { Entity } from '../entities/entity';
import { Player } from '../entities/player';
import { Monster } from '../entities/monster';
import { Actor } from '../entities/actor';
// Type-only: erased at compile time, so this does not create a runtime import edge.
// entities/companion.ts's `class Companion extends Monster` sits in a load-order
// cycle reachable from entities/monster.ts (which imports this very file) — a
// *value* import of Companion here would reintroduce that crash. `isCompanion()`
// below duck-types on `companionDefinitionId` instead, so this module never needs
// the runtime class at all.
import type { Companion } from '../entities/companion';
import type { GameEngine } from '../engine';
import { getTileDefinition } from '../grid/tile';
import { HookDispatcher } from '../hooks/hookDispatcher';
import { BASE_ACTION_COST, type TileType } from '../types';
import { createMonsterTrophy } from '../compendium/trophies';
import { hasMasteryPerk, recordMasteryKill } from '../compendium/compendiumManager';
import { DeathEnvelopeTracker } from '../analytics/deathEnvelope';
import { KillRiteManager, type KillContext } from '../magic/killRites';
import { CoinItem } from '../economy/currency';
import type { Item } from '../items/item';
import { sumWorn } from '../items/wornModifiers';
import { growCompanion, refusesDeath } from './lastStand';
import { productAgainst } from '../compendium/familyPerks';
import { dropTile } from '../dungeon/itemPlacement';
import { setOffEndings } from '../status/endings';
import { raiseSlain } from '../magic/raise';
import type { ElementType, ElementalAffinity } from '../magic/elements';
import { livingFloorMonsters } from '../world/floorPopulation';

/** Pact and Plunderer gold multipliers: a coin pile's worth is its count. */
function applyGoldMultiplier(item: Item, goldMult: number): void {
  if (item instanceof CoinItem && goldMult !== 1.0) {
    item.setCount(Math.round(item.count * goldMult));
  }
}

/** Duck-typed check avoiding a value import of Companion (see import comment above). */
function isCompanion(entity: Entity): entity is Companion {
  return entity instanceof Monster && 'companionDefinitionId' in entity && typeof entity.companionDefinitionId === 'string';
}

/**
 * A death resolves once. The hero's run has already ended, or a creature is already off the map
 * (resolved, or never placed): nothing left to award, drop or record.
 */
function alreadyResolved(engine: GameEngine, victim: Entity): boolean {
  if (!(victim instanceof Player)) return engine.map.getEntityById(victim.id) !== victim;
  const status = engine.gameState?.runStatus;
  return Boolean(status && status !== 'active');
}

export class DeathResolver {
  public static resolveDeath(
    engine: GameEngine,
    killer: Entity | undefined,
    victim: Entity,
    context?: KillContext
  ): void {
    if (alreadyResolved(engine, victim)) return;
    // Read once, here: a refused death or a creature's blow must not leave it for a later one.
    // A victim of its own blast (a Fireball cast point-blank) is named by the cause, the
    // spell, not as its own killer (owner Q1: classic CotW, your blast hurts you too).
    const selfKill = killer === victim;
    const cause = killer && !selfKill ? undefined : (context?.cause ?? victim.pendingDeathCause);
    victim.pendingDeathCause = undefined;
    // A last stand (Einherjar) or a companion's bond (Beast-Friend) may refuse this death.
    if (refusesDeath(engine, victim)) return;
    victim.hp = 0;
    // A summon that shatters as it falls, while it still stands on its tile (P-31).
    setOffEndings(engine, victim, 'slain');

    if (killer && killer.isAlive()) {
      HookDispatcher.dispatch('onKill', {
        engine,
        attacker: killer,
        defender: victim,
        position: { x: victim.x, y: victim.y },
      });
    }

    if (victim instanceof Actor && victim.onDestroyed) {
      victim.onDestroyed(engine, killer);
    }

    if (isCompanion(victim)) return resolveCompanionDeath(engine, victim);
    if (victim instanceof Monster) resolveMonsterDeath(engine, killer, victim, context);
    else if (victim instanceof Player) resolveHeroDeath(engine, selfKill ? undefined : killer, cause);

    // Remove entity from map and scheduler
    engine.removeEntity(victim);
    if (victim instanceof Monster) markFloorCleared(engine);

    // A foe under a death-curse rises on the hero's side, its death already counted.
    raiseSlain(engine, victim);
  }
}

/**
 * Companions & Pet Progression, Phase 2 (docs/architecture/content-companions.md): a dying
 * companion skips the generic Monster death pipeline entirely (no XP award, no loot, no
 * compendium kill-tracking) and is kept, not discarded, as `engine.deadCompanionRecord` so a
 * trainer can revive it (heal + reattach the same instance, pack contents intact) rather than
 * replace it.
 */
function resolveCompanionDeath(engine: GameEngine, victim: Companion): void {
  engine.log(`${victim.name} falls in battle and can no longer fight by your side!`);
  if (engine.companion === victim) {
    engine.companion = null;
  }
  engine.deadCompanionRecord = victim;
  engine.removeEntity(victim);
}

/** The hero's death ends the run: recorded, then named on the death screen by `killer`, else by `cause`. */
function resolveHeroDeath(engine: GameEngine, killer: Entity | undefined, cause: string | undefined): void {
  DeathEnvelopeTracker.recordPlayerDeath(engine, killer);
  engine.gameState?.triggerDeath(engine, killer, undefined, cause);
}

/** A creature's death: who is credited, what the killer gains by it, then what the dead leave behind. */
function resolveMonsterDeath(engine: GameEngine, killer: Entity | undefined, victim: Monster, context?: KillContext): void {
  // One of the hero's own (a summon, a risen foe) is never the hero's kill, whoever struck it:
  // no XP, compendium kill, rite or kill perk (as spellPipeline's borrowed allies).
  const allyDeath = victim.faction === 'player';
  creditKill(engine, killer, victim, !allyDeath && (!killer || killer instanceof Player || killer.faction === 'player'));

  // Kill rites: a death that meets the victim's rite yields its magic
  KillRiteManager.evaluate(engine, killer, victim, context);

  if (killer instanceof Actor && killer.isAlive() && !(allyDeath && killer.faction === 'player')) feedKiller(engine, killer);
  if (killer instanceof Player && !allyDeath && engine.compendium) applySlayPerks(engine, killer, victim);

  announceBossDeath(engine, victim);
  dropLoot(engine, killer, victim);
  dropCarried(engine, victim);
}

/** XP, the kill's line and event, and the compendium: for `isPlayerKill`, a kill by the hero's side. */
function creditKill(engine: GameEngine, killer: Entity | undefined, victim: Monster, isPlayerKill: boolean): void {
  if (isPlayerKill && engine.player.isAlive()) {
    const xpBase = victim.xpValue ?? 15;
    const rewards = engine.pacts?.getAggregatedRewards(engine.currentFloor);
    // The hero's family perk against the victim's family may pay more (Iron Will).
    const xp = Math.round(xpBase * (rewards?.xpMultiplier ?? 1.0) * productAgainst(engine, engine.player, victim, 'xpMultiplier'));
    engine.log(`${victim.name} is slain! (+${xp} ${engine.manifest?.branding?.xpName ?? 'XP'})`);
    awardPlayerXp(engine, xp);
  } else {
    engine.log(`${victim.name} is slain!`);
  }
  engine.emitGameEvent({
    type: 'entity_killed',
    turn: engine.turnCount,
    actorId: killer?.id,
    targetId: victim.id,
    data: { victimName: victim.name },
  });

  // Record kill in Slayer's Compendium (species and category mastery): the hero's side's
  // kills, as for XP. A monster an ending or a story choice waits on counts whoever killed
  // it, since those read its compendium entry and would otherwise never open (R-econ-20).
  const storyNeedsKill =
    Object.values(engine.manifest?.quest?.endings ?? {}).some((ending) => ending.requiredMonsterKillId === victim.definitionId) ||
    (engine.manifest?.storyChoiceTriggers ?? []).some((trigger) => trigger.monsterDefinitionId === victim.definitionId);
  if (isPlayerKill || storyNeedsKill) recordMasteryKill(engine, victim.definitionId, victim.name);
}

/**
 * Bloodthirst and Blood-Drinker: each kill heals the killer a share of max HP; Spell-Thief: a
 * share of max mana.
 */
function feedKiller(engine: GameEngine, killer: Actor): void {
  const share = sumWorn(killer, 'killHealPercent');
  if (share > 0) {
    const drawn = killer.heal(Math.round(killer.maxHp * share));
    if (drawn > 0) engine.log(`${killer.name} drinks the kill: +${drawn} HP.`);
  }
  const manaShare = sumWorn(killer, 'killManaPercent');
  if (manaShare > 0 && killer instanceof Player) {
    const restored = killer.restoreMana(Math.round(killer.maxMana * manaShare));
    if (restored > 0) engine.log(`${killer.name} steals the dying breath: +${restored} ${resolveManaTerms(engine.manifest).name}.`);
  }
}

/** Slayer's Compendium Slay Perks (Essence Siphon & Trophy Hunter), from species or category mastery. */
function applySlayPerks(engine: GameEngine, killer: Player, victim: Monster): void {
  // 1. Essence Siphon: Restores 10% Max HP, 10% Max Mana, and refunds 50% energy
  if (hasMasteryPerk(engine, victim.definitionId, 'essence_siphon')) {
    const hpGain = Math.max(2, Math.round(killer.maxHp * 0.10));
    const manaGain = Math.max(2, Math.round((killer.maxMana ?? 20) * 0.10));
    // The line tells what was really restored, so nothing at full HP or mana.
    const healed = killer.heal(hpGain);
    const restored = killer.restoreMana(manaGain);
    const gains = [
      healed > 0 ? `+${healed} HP` : '',
      restored > 0 ? `+${restored} ${resolveManaTerms(engine.manifest).name}` : '',
      '+Energy refund',
    ].filter(Boolean);
    killer.gainEnergy(Math.round(BASE_ACTION_COST * 0.5));
    engine.recordVisualEffects([
      {
        type: 'screen_flash',
        color: '#38bdf8',
        durationMs: 150,
      },
    ]);
    engine.log(`*** ESSENCE SIPHON! You draw in ${victim.name}'s vitality (${gains.join(', ')})! ***`);
  }

  // 2. Trophy Hunter: 35% chance to harvest rare anatomical trophy/reagent
  if (hasMasteryPerk(engine, victim.definitionId, 'trophy_hunter') && engine.rng() < 0.35) {
    const trophy = createMonsterTrophy(victim, engine);
    dropAt(engine, victim, trophy);
    engine.log(`*** TROPHY HARVEST! You carefully salvage a ${trophy.name} from ${victim.name}! ***`);
  }
}

/** The quest's boss ends its arc where it fell; any other champion is only announced. */
function announceBossDeath(engine: GameEngine, victim: Monster): void {
  const bossId = engine.manifest?.quest?.bossMonsterId;
  if (bossId && victim.definitionId === bossId) {
    resolveQuestBossDeath(engine, victim);
  } else if (victim.definitionId.includes('boss') || victim.definitionId.includes('champion') || victim.maxHp >= 100) {
    engine.emitDiscovery({
      type: 'boss_slain',
      text: `Defeated the formidable ${victim.name}!`,
      icon: '⚔️',
    });
  }
}

function resolveQuestBossDeath(engine: GameEngine, victim: Monster): void {
  const quest = engine.manifest.quest;
  const fallen = `*** ${victim.name.toUpperCase()} HAS FALLEN!`;
  engine.log(quest?.bossEntryMessage ? `${fallen} ***` : `${fallen} The mighty foe collapses! ***`);
  if (quest?.bossSlainFlag) engine.setWorldFlag(quest.bossSlainFlag, true);
  if (quest?.relicDropMessage) engine.log(quest.relicDropMessage);

  // Spawn victory portal at boss death coordinate
  const portalDef = quest?.victoryPortalTileId ? getTileDefinition(quest.victoryPortalTileId) : undefined;
  if (portalDef) {
    engine.map.setTile(victim.x, victim.y, portalDef);
    engine.log(
      quest?.victoryPortalMessage ??
        '*** A shimmering VICTORY PORTAL opens where the boss fell! Step through to claim victory! ***'
    );
  }

  engine.emitDiscovery({
    type: 'boss_slain',
    text: `${victim.name} has fallen in battle!`,
    icon: '⚔️',
  });
}

/** Rolls the victim's loot table onto its tile, with the pacts' and the Plunderer perk's bonuses. */
function dropLoot(engine: GameEngine, killer: Entity | undefined, victim: Monster): void {
  if (!victim.lootTable || victim.lootTable.length === 0) return;
  const isPlunderer = killer instanceof Player && hasMasteryPerk(engine, victim.definitionId, 'plunderer');
  const rewards = engine.pacts?.getAggregatedRewards(engine.currentFloor);
  const mf = rewards?.magicFindBonus ?? 0;
  const goldMult = (rewards?.goldMultiplier ?? 1.0) * (isPlunderer ? 2.0 : 1.0) * (killer instanceof Player ? productAgainst(engine, killer, victim, 'coinMultiplier') : 1);
  let dropCount = 0;
  for (const rule of victim.lootTable) {
    const effectiveChance = Math.min(1.0, rule.chance + (rule.chance * mf));
    if (engine.rng() >= effectiveChance) continue;
    const item = dropFromRule(engine, victim, rule, 'drop', goldMult);
    if (!item) continue;
    engine.log(`${victim.name} dropped ${item.displayName}!`);
    dropCount += 1;
  }
  if (!isPlunderer) return;

  if (dropCount > 0) {
    engine.log(`*** PLUNDERER'S BOUNTY! Gold and spoils from ${victim.name} were doubled! ***`);
    return;
  }
  // Plunderer guarantee: if no loot dropped from table, guarantee an item drop
  const pickRule = victim.lootTable[engine.prng.nextInt(0, victim.lootTable.length - 1)];
  const item = dropFromRule(engine, victim, pickRule, 'plunder', goldMult);
  if (item) engine.log(`*** PLUNDERER'S LUCK! You uncover hidden spoils: ${victim.name} dropped ${item.displayName}! ***`);
}

/** Makes one loot rule's item and drops it; nothing when the rule yields none. */
function dropFromRule(
  engine: GameEngine,
  victim: Monster,
  rule: NonNullable<Monster['lootTable']>[number],
  idPrefix: 'drop' | 'plunder',
  goldMult: number
): Item | undefined {
  const randSuffix = engine.prng.nextInt(1000, 9999).toString();
  const item = rule.generate(`${idPrefix}-${engine.turnCount}-${randSuffix}`, engine.rng, engine.currentFloor);
  if (!item) return undefined;
  applyGoldMultiplier(item, goldMult);
  dropAt(engine, victim, item);
  return item;
}

/** Drops what the victim carried onto the ground. */
function dropCarried(engine: GameEngine, victim: Monster): void {
  if (!victim.inventory) return;
  for (const item of victim.getItems()) {
    dropAt(engine, victim, item);
    engine.log(`${victim.name} dropped ${item.displayName}!`);
  }
}

/** Marks the floor cleared once its last monster is gone. */
function markFloorCleared(engine: GameEngine): void {
  if (engine.currentFloor < 1 || engine.map.isCleared || livingFloorMonsters(engine.map).length > 0) return;
  engine.map.isCleared = true;
  engine.map.lastRespawnTurn = engine.map.floorTurnCount;
  engine.log('The floor is clear of monsters... for now.');
}

/**
 * What every wound comes to, whatever dealt it, once its damage is taken and its line logged: a
 * mortal one resolves the death, and one the creature survives (a death it refused included)
 * sets off its `struck` endings. Damage of 0 is no wound.
 */
export function settleWound(
  engine: GameEngine,
  victim: Entity,
  wound: { damageDealt: number; killed: boolean },
  killer?: Entity,
  context?: KillContext
): void {
  if (wound.killed) DeathResolver.resolveDeath(engine, killer, victim, context);
  if (wound.damageDealt > 0 && victim.isAlive()) setOffEndings(engine, victim, 'struck');
}

/** What one harm came to: `finalDamage` is its size before the victim's remaining HP capped it. */
interface Hurt {
  damageDealt: number;
  finalDamage: number;
  isHeal: boolean;
  healed: number;
  killed: boolean;
  /** How the victim took its element; absent for harm with none. */
  affinity?: ElementalAffinity;
}

/** Where one source of harm differs from a plain, nameless one (`harm`). */
interface HarmOptions {
  /** The creature behind it, credited with a kill. */
  by?: Entity;
  /** Its element: it goes through the victim's affinity, as a spell of it would, and a kill reports it. */
  element?: ElementType;
  /** With `element`: the ground the victim stands on, which can strengthen or weaken it (a bolt into water). */
  terrain?: TileType;
  /** With `element`: it lands on a resistance as neutral (a spell's `pierce`). */
  pierce?: boolean;
  /** Further elements it carries, which a kill also reports (a rite that wants one of them). */
  damageElements?: ElementType[];
  /** Its line in the log. */
  line?: (dealt: number, hurt: Hurt) => string;
  /** What comes after the line and before the wound is settled: the source's own records, effects and hooks. */
  landed?: (hurt: Hurt) => void;
  /** A kill reports the size of the blow, so an overkill rite can count it. */
  reportsSize?: boolean;
  /** It takes the victim whatever damage it dealt (a fall into a chasm). */
  fatal?: boolean;
  /** Part of something longer (a melee blow, a choice's list): the caller settles the wound (`settleWound`) when that is done. */
  unsettled?: boolean;
}

/**
 * The one path for harm: takes the damage, logs `line` (given what was dealt), and settles the
 * wound (`settleWound`). With no creature behind it, `cause` names it on the death screen
 * ("Slain by a pit trap"). Status ticks pair the two by hand, since they settle one wound a turn.
 */
export function harm(engine: GameEngine, victim: Entity, amount: number, cause: string | undefined, opts: HarmOptions = {}): Hurt {
  const { by, element } = opts;
  const hpBefore = victim.hp;
  const hurt: Hurt = element
    ? victim.takeElementalDamage(amount, element, engine.affinityMatrix, opts.terrain, { pierce: opts.pierce })
    : { ...victim.takeDamage(amount), finalDamage: amount, isHeal: false, healed: 0 };
  if (opts.line) engine.log(opts.line(hurt.damageDealt, hurt));
  opts.landed?.(hurt);
  if (opts.unsettled) return hurt;
  const size = opts.reportsSize ? { damageDealt: hurt.finalDamage, remainingHpBeforeBlow: hpBefore } : {};
  const { damageDealt } = hurt;
  settleWound(engine, victim, { damageDealt, killed: hurt.killed || opts.fatal === true }, by, {
    cause,
    damageElement: element,
    damageElements: opts.damageElements,
    ...size,
  });
  return hurt;
}

/**
 * Grants the player XP and, on a level-up, logs it and emits `player_leveled_up` — the
 * event the level-up UI listens for. Every XP award that can level the player goes through here.
 */
export function awardPlayerXp(engine: GameEngine, xp: number): void {
  const levelUpRes = engine.player.gainXp(xp, engine.manifest?.progressionConfig);
  if (!levelUpRes.leveledUp) return;
  engine.log(`*** LEVEL UP! Welcome to Level ${levelUpRes.newLevel}! ***`);
  const mana = resolveManaTerms(engine.manifest).name;
  const g = levelUpRes.statGains ?? { maxHp: 5, maxMana: 4, baseAttack: 1, baseDefense: 1 };
  // Only what the pack's level actually gives: no "+0 Attack".
  const given = (parts: Array<[number | undefined, string]>) => parts.filter(([n]) => n).map(([n, what]) => `${n} ${what}`);
  const gains = given([
    [g.maxHp, 'Max HP'],
    [g.maxMana, `Max ${mana}`],
    [g.strength, 'Strength'],
    [g.dexterity, 'Dexterity'],
    [g.constitution, 'Constitution'],
    [g.intelligence, 'Intelligence'],
    [g.baseAttack, 'Attack'],
    [g.baseDefense, 'Defense'],
  ]).map((gain) => `+${gain}`);
  const restored = given([
    [levelUpRes.healed, 'HP'],
    [levelUpRes.manaRestored, mana],
  ]);
  const recovery = restored.length > 0 ? `; you recover ${restored.join(' and ')}` : '';
  engine.log(`Vitality surge: ${gains.join(', ')}${recovery}!`);
  const points = levelUpRes.statPointsAwarded ?? 0;
  if (points > 0) {
    engine.log(`You have gained ${points} attribute point${points > 1 ? 's' : ''}! (${engine.player.unspentStatPoints} total unspent)`);
  }
  // The companion grows with its hero (`CompanionDefinition.growthPerLevel`).
  growCompanion(engine);
  engine.emitGameEvent({
    type: 'player_leveled_up',
    turn: engine.turnCount,
    actorId: engine.player.id,
    level: levelUpRes.newLevel,
    newLevel: levelUpRes.newLevel,
    statPointsAwarded: levelUpRes.statPointsAwarded ?? 3,
    unspentStatPoints: engine.player.unspentStatPoints,
    statGains: levelUpRes.statGains,
  });
}

/** Puts a dead monster's drop where it fell, or beside it off a door, stairs or water (N22). */
function dropAt(engine: GameEngine, victim: Entity, item: Item): void {
  const at = dropTile(engine.map, victim.x, victim.y);
  engine.map.addItemAt(at.x, at.y, item);
}
