import type { GameEngine } from '../engine';
import { formatCurrency } from '../economy/currency';
import { LoreService } from '../economy/lore';
import type { Merchant } from '../economy/merchant';
import { BankService, SageService, TempleService, TrainerService } from '../economy/services';
import { SmithService } from '../economy/smith';
import { Container } from '../items/container';
import type { Item } from '../items/item';
import { recordMilestone } from '../renown/renownLedger';
import type { GameCommandResult } from './commandBus';
import { itemOf, logged, refused, type CommandContext, type CommandHandler, type CommandPayload, type CommandTable } from './commandContext';

const merchantOf = (engine: GameEngine, p: CommandPayload): Merchant | undefined =>
  (p.merchant as Merchant | undefined) ?? engine.merchants.get(p.merchantId as string);

/** The item a service works on: the one the command carries, or one the hero carries or wears. */
const carriedItem = (engine: GameEngine, p: CommandPayload): Item | null | undefined =>
  (p.item as Item | undefined) ?? engine.player.inventory.findItemById(p.itemId as string);

const sageNameOf = (engine: GameEngine): string => engine.manifest?.town?.services?.sageName ?? 'The Sage';

function buyItem(ctx: CommandContext, p: CommandPayload): GameCommandResult {
  const { engine } = ctx;
  const merchant = merchantOf(engine, p);
  const itemIndex = p.itemIndex as number | string;
  if (!merchant || itemIndex === undefined) return refused('Invalid buy request');
  return logged(ctx, merchant.buyItem(engine.player, itemIndex, engine.worldState, engine.manifest.merchantPricing));
}

function sellItem(ctx: CommandContext, p: CommandPayload): GameCommandResult {
  const merchant = merchantOf(ctx.engine, p);
  const item = itemOf(ctx, p);
  if (!merchant || !item) return refused('Invalid sell request');
  return logged(ctx, merchant.sellItem(ctx.engine.player, item));
}

/** Sells everything in the pack marked as junk, one sale at a time. */
function sellJunk({ engine }: CommandContext, p: CommandPayload): GameCommandResult {
  const merchant = merchantOf(engine, p);
  if (!merchant) return refused('Invalid sell request');
  const marked = engine.player.inventory.primaryPack.getItems().filter((i) => i.junk && merchant.buysItem(i));
  // A container filled since it was marked stays, with what it holds (R-econ-19).
  const kept = marked.filter((i) => i instanceof Container && i.itemCount > 0);
  const junk = marked.filter((i) => !kept.includes(i));
  const keptNote = kept.map((i) => ` The ${i.displayName} is not empty: it stays.`).join('');
  if (junk.length === 0) {
    const message = kept.length ? keptNote.trim() : 'Nothing in your pack is marked as junk.';
    if (kept.length) engine.log(message);
    return refused(message);
  }
  let sold = 0;
  let paid = 0;
  for (const item of junk) {
    const price = merchant.sellPrice(item);
    if (merchant.sellItem(engine.player, item).success) {
      sold += 1;
      paid += price;
    }
  }
  const message = `Sold ${sold} junk item${sold === 1 ? '' : 's'} for ${formatCurrency(paid)}.${keptNote}`;
  engine.log(message);
  return { success: sold > 0, message };
}

function cleanse(ctx: CommandContext): GameCommandResult {
  const { engine } = ctx;
  const res = logged(ctx, TempleService.cleanseCurses(engine.player, undefined, undefined, engine));
  // The temple's cleanse; in the dungeon a pack's `uncurse` spell effect (breakCurses) breaks them.
  if (res.success) recordMilestone(engine, 'item_uncursed');
  return res;
}

function bless(ctx: CommandContext, p: CommandPayload): GameCommandResult {
  // A blessing may be asked for with no item at all.
  const item = p.item || p.itemId ? carriedItem(ctx.engine, p) : undefined;
  return logged(ctx, TempleService.receiveBlessing(ctx.engine, p.blessingId as string, item ?? undefined));
}

/** The smith's forge (tracker 2.7): a step up, or the one-time masterwork. */
const forge = (work: typeof SmithService.upgrade): CommandHandler => (ctx, p) => {
  const item = carriedItem(ctx.engine, p);
  const npcId = p.npcId as string;
  if (!item || !npcId) return refused('Nothing chosen for the forge.');
  return logged(ctx, work.call(SmithService, ctx.engine, npcId, item));
};

/** The first thing the hero carries that is unidentified, the pack before what it wears. */
function firstUnidentified({ player }: GameEngine): Item | undefined {
  return (
    player.inventory.primaryPack.getItems().find((i) => !i.identified) ??
    player.inventory.paperdoll.getAllEquipped().find((e) => !e.item.identified)?.item
  );
}

function identify(ctx: CommandContext, p: CommandPayload): GameCommandResult {
  const { engine } = ctx;
  const item = (p.item as Item | undefined) || firstUnidentified(engine);
  if (!item) return refused(`${sageNameOf(engine)} senses no unidentified items in your possession.`);
  return logged(ctx, SageService.identifyItem(engine.player, item, undefined, engine.manifest.town?.services));
}

/** The sage's monster lore (tracker 4.1): one bestiary rank, or an unmet creature revealed. */
const lore = (ask: typeof LoreService.study): CommandHandler => (ctx, p) => {
  const id = p.definitionId as string;
  return id ? logged(ctx, ask.call(LoreService, ctx.engine, id)) : refused('No creature chosen.');
};

/** One grimoire's stats chosen afresh: payload `{ grimoireId, x, y }`, a stat id per axis. */
function restat(ctx: CommandContext, p: CommandPayload): GameCommandResult {
  const grimoireId = p.grimoireId as string;
  if (!grimoireId) return refused('No grimoire chosen.');
  const stats = { x: p.x as string | undefined, y: p.y as string | undefined };
  return logged(ctx, SageService.restatGrimoire(ctx.engine, { grimoireId, stats }));
}

function advise({ engine }: CommandContext): GameCommandResult {
  const rep = SageService.getRunAdvisory(engine);
  const sageName = sageNameOf(engine);
  const [worst] = rep.warnings;
  const message = worst ? `${sageName} warns (${worst.title}): ${worst.recommendation}` : `${sageName}: "${rep.summary}" ${rep.sageQuote}`;
  engine.log(`*** SAGE RUN ADVISORY: ${rep.summary} ***`);
  for (const w of rep.warnings) {
    engine.log(`[Advisory ${w.severity.toUpperCase()}] ${w.title}: ${w.message} -> ${w.recommendation}`);
  }
  return { success: true, message, data: rep };
}

function togglePact({ engine }: CommandContext, p: CommandPayload): GameCommandResult {
  const pactId = p.pactId as string;
  const pact = engine.pacts.getPact(pactId);
  if (!pact) return refused('There is no such pact.');
  engine.pacts.togglePact(pactId);
  const sealed = engine.pacts.isPactActive(pactId);
  return { success: true, message: sealed ? `Sealed: ${pact.name}.` : `Renounced: ${pact.name}.` };
}

/** Trade and the town's services, all outside the turn order: no turn passes, and a checkpoint follows. */
export const TOWN_COMMANDS: CommandTable = {
  buy_item: buyItem,
  sell_item: sellItem,
  sell_junk: sellJunk,
  temple_cleanse: cleanse,
  // Offerings and blessings (tracker 2.6).
  temple_offer: (ctx, p) => {
    const item = carriedItem(ctx.engine, p);
    return item ? logged(ctx, TempleService.makeOffering(ctx.engine, item)) : refused('Nothing chosen to offer.');
  },
  temple_bless: bless,
  temple_heal: (ctx) => logged(ctx, TempleService.healAndRestore(ctx.engine.player, undefined, undefined, ctx.engine)),
  smith_upgrade: forge(SmithService.upgrade),
  smith_masterwork: forge(SmithService.masterwork),
  sage_identify: identify,
  sage_study: lore(LoreService.study),
  sage_rumor: lore(LoreService.rumor),
  sage_restat: restat,
  sage_advisory: advise,
  pact_toggle: togglePact,
  bank_compact: (ctx) => logged(ctx, BankService.compactCurrency(ctx.engine.player, ctx.engine.manifest.town?.services)),
  // The bank's stash.
  bank_stash: (ctx, p) => logged(ctx, BankService.stashItem(ctx.engine, p.itemId as string)),
  bank_withdraw: (ctx, p) => logged(ctx, BankService.withdrawItem(ctx.engine, p.itemId as string)),
  trainer_revive_companion: (ctx) => logged(ctx, TrainerService.reviveCompanion(ctx.engine)),
  trainer_teach_skill: (ctx, p) => logged(ctx, TrainerService.teachSkill(ctx.engine, p.skillId as string, p.skillName as string | undefined)),
};
