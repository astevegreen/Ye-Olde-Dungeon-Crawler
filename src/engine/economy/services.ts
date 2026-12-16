import type { Player } from '../entities/player';
import type { Item } from '../items/item';
import { resolveManaTerms, type TempleBlessingDefinition, type TownServicesDefinition } from '../types/manifest';
import {
  type ServiceResult,
} from './types';
import {
  formatCurrency,
  getPlayerTotalCp,
  deductCurrencyFromPlayer,
  addCurrencyToPlayer,
  getPlayerCoinItems,
  breakdownChange,
} from './currency';
import type { GameEngine } from '../engine';
import { depositToVault, getFaction, getFlag, getVaultItems, modifyFaction, removeFromVault, type WorldState } from '../state/worldState';
import { getRenownTotal, recordMilestone } from '../renown/renownLedger';
import { familyModifier } from '../items/modifierRoller';
import { RunAdvisor, type AdvisoryReport } from '../advisory/runAdvisor';
import { growCompanion } from '../combat/lastStand';
import { findSafeSpawnPosition } from '../spatial/collisionSolver';
import { StatusHandlerRegistry } from '../status/statusHandlers';
import { restatRefusal, type AltarRestat } from '../magic/altars';
import { grimoireAxes, statPickFor } from '../magic/grimoires';

/** What the temple asks this hero for a service, or, with a refusal, why it won't do it. */
interface TempleQuote {
  costCp: number;
  refusal?: string;
}

export class TempleService {
  // On the shop's copper scale (Q45, 2026-10-04): a floor-1 full clear pays about 400 CP.
  public static readonly CURSE_CLEANSE_COST_CP = 300;
  public static readonly HEAL_RESTORE_COST_CP = 100;

  /** Town services from the engine manifest, when the caller passed an engine. */
  private static manifestServices(engineOrWorldState?: GameEngine | WorldState): TownServicesDefinition | undefined {
    return engineOrWorldState && 'manifest' in engineOrWorldState
      ? engineOrWorldState.manifest.town?.services
      : undefined;
  }

  /**
   * The one price of a temple service, for the panel that shows it and the charge alike.
   * Favoured standing (>= 10) halves it. Negative standing and shunned gear (Hel-touched) refuse
   * the healing, but only double the cleanse, which is never refused (Q50); the two don't stack.
   * A `freeHealing` blessing makes the healing free.
   */
  public static quote(
    service: 'cleanse' | 'heal',
    player: Player,
    engineOrWorldState?: GameEngine | WorldState,
    baseCp: number = service === 'cleanse' ? TempleService.CURSE_CLEANSE_COST_CP : TempleService.HEAL_RESTORE_COST_CP,
    services: TownServicesDefinition | undefined = TempleService.manifestServices(engineOrWorldState)
  ): TempleQuote {
    const worldState = worldStateOf(engineOrWorldState);
    const standing = worldState?.factions[services?.templeStandingFaction ?? 'temple_standing'] ?? 0;
    const shunned = TempleService.wearsShunned(player);
    const costCp = standing >= 10 ? Math.floor(baseCp * 0.5) : baseCp;
    if (service === 'cleanse') return { costCp: standing < 0 || shunned ? costCp * 2 : costCp };

    const priest = services?.priestTitle ?? 'The priest';
    if (standing < 0) return { costCp, refusal: services?.templeRefusalMessage ?? `${priest} refuses to serve you.` };
    if (shunned) {
      return {
        costCp,
        refusal: services?.templeShunnedMessage ?? `${priest} will not lay hands on you while you wear that. Only a cleansing, at double the price.`,
      };
    }
    return { costCp: TempleService.healingIsFree(services, worldState) ? 0 : costCp };
  }

  /** True while the hero wears something the temple will not serve past a cleansing (`ItemModifier.templeShunned`). */
  private static wearsShunned(player: Player): boolean {
    return player.inventory.paperdoll.getEquippedItems().some((item) => item.modifiers.some((m) => m.templeShunned));
  }

  /**
   * Cleanses and unbinds all cursed items equipped on the player's paperdoll. A shunned
   * item (Hel-touched) is cleansed too, at double the price.
   */
  public static cleanseCurses(
    player: Player,
    customCostCpOrServices?: number | TownServicesDefinition,
    servicesDef?: TownServicesDefinition,
    engineOrWorldState?: GameEngine | WorldState
  ): ServiceResult {
    let costCp = TempleService.CURSE_CLEANSE_COST_CP;
    let services = servicesDef;

    if (typeof customCostCpOrServices === 'number') {
      costCp = customCostCpOrServices;
    } else if (typeof customCostCpOrServices === 'object') {
      services = customCostCpOrServices;
    }

    services ??= TempleService.manifestServices(engineOrWorldState);
    ({ costCp } = TempleService.quote('cleanse', player, engineOrWorldState, costCp, services));

    const equipped = player.inventory.paperdoll.getAllEquipped();
    const cursedItems = equipped.filter((e) => e.item.isBound());

    if (cursedItems.length === 0) {
      return {
        success: false,
        message:
          services?.noCursesMessage ??
          `${services?.priestTitle ?? 'The priest'} senses no foul curses binding your body.`,
        costInCp: 0,
      };
    }

    const playerFundsCp = getPlayerTotalCp(player);
    if (playerFundsCp < costCp) {
      const defaultDonation = `A donation of ${formatCurrency(costCp)} is required for ${services?.priestTitle ?? 'the priest'} to lift your curses. You have ${formatCurrency(playerFundsCp)}.`;
      const donationMsg = services?.donationRequiredTemplate
        ? services.donationRequiredTemplate
            .replace('{cost}', formatCurrency(costCp))
            .replace('{funds}', formatCurrency(playerFundsCp))
        : defaultDonation;
      return {
        success: false,
        message: donationMsg,
        costInCp: costCp,
      };
    }

    // Deduct donation fee
    const deduction = deductCurrencyFromPlayer(player, costCp);
    if (!deduction.success) {
      return deduction;
    }

    // Take the binding family off each item; it goes to the pack if it fits, else stays worn.
    const cleansedNames: string[] = [];
    const stillWorn: string[] = [];
    for (const entry of cursedItems) {
      entry.item.uncurse();
      entry.item.identified = true;
      cleansedNames.push(entry.item.name);
      if (player.inventory.primaryPack.canContain(entry.item).allowed) {
        player.inventory.paperdoll.unequip(entry.slot);
        player.inventory.primaryPack.addItem(entry.item);
      } else {
        stillWorn.push(entry.item.name);
      }
    }

    const placement =
      stillWorn.length === 0
        ? 'The items are now safely stored in your pack.'
        : `Your pack has no room, so you still wear ${stillWorn.join(', ')}, free of the curse.`;
    const message = services?.cleanseMessageTemplate
      ? `${services.cleanseMessageTemplate
          .replace('{items}', cleansedNames.join(', '))
          .replace('{item}', cleansedNames.join(', '))} ${placement}`
      : `Divine power shatters the foul bindings on: ${cleansedNames.join(', ')}! ${placement}`;

    return {
      success: true,
      message: `${message} ${paidNote(costCp)}`,
      costInCp: costCp,
    };
  }

  /**
   * Cures every affliction (`StatusHandler.affliction`) and fully restores Hit Points and Mana.
   * A good effect stays, and is no reason to charge a healthy hero.
   */
  public static healAndRestore(
    player: Player,
    customCostCpOrServices?: number | TownServicesDefinition,
    servicesDef?: TownServicesDefinition,
    engineOrWorldState?: GameEngine | WorldState
  ): ServiceResult {
    let costCp = TempleService.HEAL_RESTORE_COST_CP;
    let services = servicesDef;

    if (typeof customCostCpOrServices === 'number') {
      costCp = customCostCpOrServices;
    } else if (typeof customCostCpOrServices === 'object') {
      services = customCostCpOrServices;
    }

    services ??= TempleService.manifestServices(engineOrWorldState);
    const quote = TempleService.quote('heal', player, engineOrWorldState, costCp, services);
    if (quote.refusal) return { success: false, costInCp: 0, message: quote.refusal };
    costCp = quote.costCp;

    const isFullHp = player.hp >= player.maxHp;
    const isFullMana = player.mana >= player.maxMana;
    const afflictions = player.statusManager.getAll().filter((s) => StatusHandlerRegistry.get(s.type)?.affliction);

    if (isFullHp && isFullMana && afflictions.length === 0) {
      return {
        success: false,
        message: 'Your body and mind are already in peak vitality. No healing is needed.',
        costInCp: 0,
      };
    }

    const playerFundsCp = getPlayerTotalCp(player);
    if (playerFundsCp < costCp) {
      return {
        success: false,
        message: `A donation of ${formatCurrency(costCp)} is required for sacred restoration. You have ${formatCurrency(playerFundsCp)}.`,
        costInCp: costCp,
      };
    }

    // Deduct donation fee
    if (costCp > 0) {
      const deduction = deductCurrencyFromPlayer(player, costCp);
      if (!deduction.success) {
        return deduction;
      }
    }

    for (const affliction of afflictions) player.statusManager.removeEffect(affliction);
    player.hp = player.maxHp;
    player.mana = player.maxMana;

    const manaName = resolveManaTerms(
      engineOrWorldState && 'manifest' in engineOrWorldState ? engineOrWorldState.manifest : undefined,
    ).name;
    const defaultHealMsg =
      `The priest bathes you in healing light! All afflictions are cured, and your HP and ${manaName} are fully restored!`;
    const message = services?.healMessageTemplate ?? defaultHealMsg;

    return {
      success: true,
      message: `${message} ${paidNote(costCp)}`,
      costInCp: costCp,
    };
  }

  // ---- Offerings and blessings (tracker 2.6: Q9, Q34, Q49, Q50) ----------------------------

  /** The world flag a granted blessing leaves. */
  private static blessingFlag(id: string): string {
    return `temple_blessing:${id}`;
  }

  /** True once a `freeHealing` blessing has been granted. */
  private static healingIsFree(services: TownServicesDefinition | undefined, worldState: WorldState | undefined): boolean {
    if (!worldState) return false;
    return (services?.templeBlessings ?? []).some((b) => b.effect.type === 'freeHealing' && getFlag(worldState, TempleService.blessingFlag(b.id)));
  }

  private static standingOf(engine: GameEngine): number {
    return getFaction(engine.worldState, engine.manifest.town?.services?.templeStandingFaction ?? 'temple_standing');
  }

  /** The hero's piety: renown in the pack's piety category. */
  public static piety(engine: GameEngine): number {
    return getRenownTotal(engine, engine.manifest.town?.services?.pietyCategory ?? 'piety');
  }

  /** What the hero may offer: identified items in the pack carrying an accepted family. */
  public static offerableItems(engine: GameEngine): Item[] {
    const offerings = engine.manifest.town?.services?.templeOfferings;
    if (!offerings) return [];
    return engine.player.inventory.primaryPack
      .getItems()
      .filter((item) => item.identified && item.modifiers.some((m) => offerings.alignments.includes(m.alignment)));
  }

  /** Takes an item from the pack as an offering: no coin, piety (its milestone) and standing. */
  public static makeOffering(engine: GameEngine, item: Item): ServiceResult {
    const services = engine.manifest.town?.services;
    const offerings = services?.templeOfferings;
    const priest = services?.priestTitle ?? 'The priest';
    if (!offerings) return { success: false, costInCp: 0, message: `${priest} takes no offerings.` };
    if (TempleService.wearsShunned(engine.player)) {
      return { success: false, costInCp: 0, message: services?.templeShunnedMessage ?? `${priest} will take nothing from you while you wear that.` };
    }
    if (!TempleService.offerableItems(engine).includes(item)) {
      return { success: false, costInCp: 0, message: `${priest} takes only cursed things you know for what they are, from your pack.` };
    }
    engine.player.inventory.primaryPack.removeItem(item.id);
    recordMilestone(engine, offerings.milestoneId);
    if (offerings.standingDelta) {
      modifyFaction(engine.worldState, services?.templeStandingFaction ?? 'temple_standing', offerings.standingDelta);
    }
    const message = (offerings.messageTemplate ?? `${priest} takes {item} from you and gives it to the fire.`).replace('{item}', item.displayName);
    return { success: true, costInCp: 0, message };
  }

  /** Blessings the hero may receive now: not yet granted, and the piety reached. */
  public static availableBlessings(engine: GameEngine): TempleBlessingDefinition[] {
    const piety = TempleService.piety(engine);
    return (engine.manifest.town?.services?.templeBlessings ?? []).filter(
      (b) => piety >= b.minPiety && !engine.getWorldFlag(TempleService.blessingFlag(b.id))
    );
  }

  /** What a `hallowItem` blessing may take: carried or worn, identified, of its categories, with no family. */
  public static hallowableItems(engine: GameEngine, blessingId: string): Item[] {
    const blessing = engine.manifest.town?.services?.templeBlessings?.find((b) => b.id === blessingId);
    if (blessing?.effect.type !== 'hallowItem') return [];
    const { categories } = blessing.effect;
    const inventory = engine.player.inventory;
    return [...inventory.primaryPack.getItems(), ...inventory.paperdoll.getAllEquipped().map((e) => e.item)].filter(
      (item) => item.identified && item.quality !== 'artifact' && item.modifiers.length === 0 && categories.includes(item.category)
    );
  }

  /** Grants a blessing once, free; `item` is the one a `hallowItem` blessing acts on. */
  public static receiveBlessing(engine: GameEngine, blessingId: string, item?: Item): ServiceResult {
    const services = engine.manifest.town?.services;
    const priest = services?.priestTitle ?? 'The priest';
    const blessing = TempleService.availableBlessings(engine).find((b) => b.id === blessingId);
    if (!blessing) return { success: false, costInCp: 0, message: 'That blessing is not yours to receive.' };
    if (TempleService.standingOf(engine) < 0) {
      return { success: false, costInCp: 0, message: services?.templeRefusalMessage ?? `${priest} refuses to serve you.` };
    }
    if (TempleService.wearsShunned(engine.player)) {
      return { success: false, costInCp: 0, message: services?.templeShunnedMessage ?? `${priest} will not lay hands on you while you wear that.` };
    }

    const effect = blessing.effect;
    let itemName = '';
    if (effect.type === 'hallowItem') {
      const families = engine.manifest.itemFamilies;
      if (!item || !families || !TempleService.hallowableItems(engine, blessing.id).includes(item)) {
        return { success: false, costInCp: 0, message: `Choose a plain piece of gear for ${blessing.name}.` };
      }
      const counter = engine.manifest.deepestFloorCounter;
      const depth = Math.max(1, counter ? engine.getWorldCounter(counter) : engine.currentFloor);
      const modifier = familyModifier(families, effect.family, depth, item.id);
      if (!modifier) return { success: false, costInCp: 0, message: `${priest} cannot hallow that.` };
      item.addModifier(modifier);
      itemName = item.displayName;
    } else if (effect.type === 'maxHpPercent') {
      const before = engine.player.maxHp;
      engine.player.maxHpPercentBonus += effect.percent;
      engine.player.hp += engine.player.maxHp - before;
    }
    engine.setWorldFlag(TempleService.blessingFlag(blessing.id), true);
    const message = (blessing.message ?? `${priest} grants you ${blessing.name}.`).replace('{item}', itemName);
    return { success: true, costInCp: 0, message };
  }
}

/** The end of a temple message: the sum the hero paid. */
function paidNote(costCp: number): string {
  return costCp > 0 ? `You pay ${formatCurrency(costCp)}.` : 'The temple asks no coin.';
}

/** The world state behind a service call's engine-or-state argument. */
function worldStateOf(engineOrWorldState?: GameEngine | WorldState): WorldState | undefined {
  return engineOrWorldState && 'worldState' in engineOrWorldState ? engineOrWorldState.worldState : (engineOrWorldState as WorldState | undefined);
}

export class SageService {
  /** About an Identify scroll's price (40 CP) (Q45). */
  public static readonly IDENTIFY_FEE_CP = 50;

  /**
   * Identifies an unknown item, revealing its real name and stats.
   */
  public static identifyItem(
    player: Player,
    itemOrId: Item | string,
    customFeeCp?: number,
    services?: TownServicesDefinition
  ): ServiceResult {
    const feeCp = customFeeCp ?? SageService.IDENTIFY_FEE_CP;
    const sageName = services?.sageName ?? services?.sageTitle ?? 'The sage';

    let item: Item | null = null;
    if (typeof itemOrId === 'string') {
      item =
        player.inventory.primaryPack.getItem(itemOrId) ??
        player.inventory.belt?.getItem(itemOrId) ??
        player.inventory.paperdoll.getAllEquipped().find((e) => e.item.id === itemOrId)?.item ??
        null;
      if (!item) {
        return { success: false, message: 'Could not find that item in your inventory.', costInCp: 0 };
      }
    } else {
      item = itemOrId;
    }

    if (item.identified) {
      return {
        success: false,
        message: `${item.displayName} is already identified.`,
        costInCp: 0,
      };
    }

    const playerFundsCp = getPlayerTotalCp(player);
    if (playerFundsCp < feeCp) {
      return {
        success: false,
        message: `${sageName} requires ${formatCurrency(feeCp)} to consult the ancient tomes. You have ${formatCurrency(playerFundsCp)}.`,
        costInCp: feeCp,
      };
    }

    const deduction = deductCurrencyFromPlayer(player, feeCp);
    if (!deduction.success) {
      return deduction;
    }

    (item as { identified: boolean }).identified = true;

    return {
      success: true,
      message: `${sageName} traces the hidden runes: This is ${item.displayName}! (${item.description})`,
      costInCp: feeCp,
    };
  }

  /**
   * Evaluates the hero's readiness for the floor it faces (`RunAdvisor.evaluateRun`) and
   * returns strategic run advisory.
   */
  public static getRunAdvisory(engine: GameEngine): AdvisoryReport {
    return RunAdvisor.evaluateRun(engine);
  }

  /** Whether the sage chooses grimoire stats afresh: the pack prices it and the hero keeps grimoires. */
  public static restatOffered(engine: GameEngine): boolean {
    return !!engine.manifest.town?.services?.grimoireRestat && !!engine.player.grimoireSystem;
  }

  /** The price of a restat, by the deepest floor reached (floor 1 before any). */
  public static restatPrice(engine: GameEngine): number {
    const price = engine.manifest.town?.services?.grimoireRestat;
    return price ? price.baseCp + price.perFloorCp * Math.max(1, engine.gameState.deepestFloor) : 0;
  }

  /** Chooses one grimoire's stats afresh, for the restat price; a choice that changes nothing is refused unpaid. */
  public static restatGrimoire(engine: GameEngine, restat: AltarRestat): ServiceResult {
    const services = engine.manifest.town?.services;
    const sageName = services?.sageName ?? services?.sageTitle ?? 'The sage';
    const player = engine.player;
    if (!SageService.restatOffered(engine)) return { success: false, costInCp: 0, message: `${sageName} knows nothing of grimoires.` };
    const refusal = restatRefusal(player, restat);
    if (refusal) return { success: false, costInCp: 0, message: refusal };
    const system = player.grimoireSystem!;
    const state = player.grimoireState!;
    const book = system.layouts.find((l) => l.id === restat.grimoireId)?.name ?? restat.grimoireId;
    if (grimoireAxes(system, state, restat.grimoireId).every((axis) => statPickFor(state, restat.grimoireId, axis) === restat.stats[axis])) {
      return { success: false, costInCp: 0, message: `${book} keeps the stats it has.` };
    }
    const price = SageService.restatPrice(engine);
    const funds = getPlayerTotalCp(player);
    if (funds < price) {
      return { success: false, costInCp: price, message: `Rearranging ${book} costs ${formatCurrency(price)}. You have ${formatCurrency(funds)}.` };
    }
    const paid = deductCurrencyFromPlayer(player, price);
    if (!paid.success) return paid;
    player.restatGrimoire(restat.grimoireId, restat.stats);
    return { success: true, costInCp: price, message: `${sageName} speaks the runes of ${book} anew, and its slots grow by other stats now.` };
  }
}

export class BankService {
  /** The bank's stash: items the hero leaves in town between delves (`WorldState.remoteVaults`). */
  public static readonly STASH_VAULT_ID = 'bank_stash';
  public static readonly STASH_CAPACITY = 40;

  /** What the bank keeps for the hero, oldest first. */
  public static stashedItems(engine: GameEngine): Item[] {
    return getVaultItems(engine.worldState, BankService.STASH_VAULT_ID);
  }

  /** What the hero may leave: anything loose in the pack but coins (the exchange's business) and quest items. */
  public static stashableItems(engine: GameEngine): Item[] {
    return engine.player.inventory.primaryPack.getItems().filter((i) => i.category !== 'currency' && i.category !== 'quest');
  }

  /** Leaves one pack item, whole stack and contents, with the bank. Free, and no turn passes. */
  public static stashItem(engine: GameEngine, itemId: string): ServiceResult {
    const item = BankService.stashableItems(engine).find((i) => i.id === itemId);
    if (!item) return { success: false, message: 'Choose something from your pack to leave.', costInCp: 0 };
    if (BankService.stashedItems(engine).length >= BankService.STASH_CAPACITY) {
      return { success: false, message: `The bank keeps no more than ${BankService.STASH_CAPACITY} of your things. Take something back first.`, costInCp: 0 };
    }
    engine.player.inventory.primaryPack.removeItem(item.id);
    depositToVault(engine.worldState, BankService.STASH_VAULT_ID, item);
    return { success: true, message: `You leave ${item.displayName} with the bank.`, costInCp: 0 };
  }

  /** Takes a stashed item back into the pack, if the pack has room for it. */
  public static withdrawItem(engine: GameEngine, itemId: string): ServiceResult {
    const item = BankService.stashedItems(engine).find((i) => i.id === itemId);
    if (!item) return { success: false, message: 'The bank keeps nothing like that for you.', costInCp: 0 };
    if (!engine.player.inventory.primaryPack.addItem(item)) {
      return { success: false, message: `Your pack has no room for ${item.displayName}.`, costInCp: 0 };
    }
    removeFromVault(engine.worldState, BankService.STASH_VAULT_ID, item);
    return { success: true, message: `You take ${item.displayName} back from the bank.`, costInCp: 0 };
  }

  /**
   * Exchanges all the hero's coins for the fewest coins of the same value, free. Coins take
   * space, not weight, so this is how a hero fits more value in the purse.
   */
  public static compactCurrency(
    player: Player,
    services?: TownServicesDefinition
  ): ServiceResult {
    const totalCp = getPlayerTotalCp(player);
    if (totalCp <= 0) {
      return {
        success: false,
        message: 'You have no coins to exchange.',
        costInCp: 0,
      };
    }

    const coinsBefore = getPlayerCoinItems(player);
    const countBefore = coinsBefore.reduce((sum, c) => sum + c.parsed.count, 0);
    const compacted = breakdownChange(totalCp);
    const countAfter = compacted.gold + compacted.silver + compacted.copper;

    if (countAfter >= countBefore) {
      return {
        success: false,
        message: `Your coins are already the fewest that make ${formatCurrency(totalCp)}.`,
        costInCp: 0,
      };
    }

    for (const { container, item } of coinsBefore) {
      container.removeItem(item.id);
    }
    // The purse first, then the pack.
    addCurrencyToPlayer(player, compacted);

    const bankerTitle = services?.bankerTitle ?? 'The banker';
    const defaultMsg = `${bankerTitle} exchanged your ${countBefore} coins for ${countAfter} worth the same ${formatCurrency(totalCp)}.`;
    const message = services?.compactionMessageTemplate
      ? services.compactionMessageTemplate
          .replace('{coins}', formatCurrency(totalCp))
          .replace('{oldCount}', countBefore.toString())
          .replace('{newCount}', countAfter.toString())
      : defaultMsg;

    return {
      success: true,
      message,
      costInCp: 0,
      coinsSaved: countBefore - countAfter,
    };
  }
}

/**
 * Companions & Pet Progression, Phase 2 (docs/architecture/content-companions.md): trainer NPC
 * (`NpcRole: 'trainer'`) services — revival and skill teaching. The trainer never hands out
 * a companion: a pack grants one through its story (`grantCompanion`). Mirrors
 * `TempleService`/`SageService`'s cost-check-then-mutate pattern.
 */
export class TrainerService {
  // On the shop's copper scale (Q45, 2026-10-04).
  public static readonly REVIVE_COST_CP = 500;
  public static readonly TEACH_SKILL_COST_CP = 400;

  /** Heals and re-attaches a fallen companion (`engine.deadCompanionRecord`), pack contents intact. */
  public static reviveCompanion(engine: GameEngine, customCostCp?: number): ServiceResult {
    if (engine.companion) {
      return { success: false, message: `${engine.companion.name} is already at your side.`, costInCp: 0 };
    }
    const dead = engine.deadCompanionRecord;
    if (!dead) {
      return { success: false, message: 'You have no fallen companion to revive.', costInCp: 0 };
    }
    const costCp = customCostCp ?? TrainerService.REVIVE_COST_CP;
    const playerFundsCp = getPlayerTotalCp(engine.player);
    if (playerFundsCp < costCp) {
      return {
        success: false,
        message: `Reviving ${dead.name} requires ${formatCurrency(costCp)}. You have ${formatCurrency(playerFundsCp)}.`,
        costInCp: costCp,
      };
    }
    const deduction = deductCurrencyFromPlayer(engine.player, costCp);
    if (!deduction.success) return deduction;

    dead.hp = dead.maxHp;
    dead.statusManager.clear();
    dead.aiState = 'hunting';
    engine.deadCompanionRecord = null;
    // It fell on another floor: it comes back beside the hero, not at the tile it died on.
    const spawn = findSafeSpawnPosition(engine.map, { x: engine.player.x, y: engine.player.y }, 5);
    dead.x = spawn.x;
    dead.y = spawn.y;
    engine.attachCompanion(dead);
    growCompanion(engine, dead);
    return {
      success: true,
      message: `${dead.name} draws breath once more and returns to your side!`,
      costInCp: costCp,
    };
  }

  /** Unlocks an active companion skill by ID, if not already known. */
  public static teachSkill(
    engine: GameEngine,
    skillId: string,
    skillName?: string,
    customCostCp?: number
  ): ServiceResult {
    if (!engine.companion) {
      return { success: false, message: 'You have no companion here to train.', costInCp: 0 };
    }
    if (engine.companion.unlockedSkills.includes(skillId)) {
      return { success: false, message: `${engine.companion.name} already knows ${skillName ?? skillId}.`, costInCp: 0 };
    }
    const costCp = customCostCp ?? TrainerService.TEACH_SKILL_COST_CP;
    const playerFundsCp = getPlayerTotalCp(engine.player);
    if (playerFundsCp < costCp) {
      return {
        success: false,
        message: `Teaching ${skillName ?? skillId} requires ${formatCurrency(costCp)}. You have ${formatCurrency(playerFundsCp)}.`,
        costInCp: costCp,
      };
    }
    const deduction = deductCurrencyFromPlayer(engine.player, costCp);
    if (!deduction.success) return deduction;

    engine.companion.unlockSkill(skillId);
    return {
      success: true,
      message: `${engine.companion.name} learns ${skillName ?? skillId}!`,
      costInCp: costCp,
    };
  }
}
