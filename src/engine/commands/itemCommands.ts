import type { GameEngine } from '../engine';
import {
  DropAction,
  EquipAction,
  isLeftBehind,
  LEFT_BEHIND,
  LootAllFromContainerAction,
  LootFromContainerAction,
  notInPack,
  PickUpAction,
  QuickLootAction,
  StoreInContainerAction,
  UnequipAction,
} from '../actions/inventory-actions';
import { CastSpellAction, DrinkPotionAction, ReadScrollAction, ZapWandAction } from '../actions/spell-actions';
import { PotionItem, ScrollItem, WandItem } from '../items/consumables';
import { Container } from '../items/container';
import type { EquipmentSlot, Item } from '../items/item';
import { getItemById } from '../items/itemIndex';
import { splitItemStack } from '../items/stacking';
import { ChannelRuneOfReturnAction, RuneOfReturnItem, cancelChannel } from '../magic/runeOfReturn';
import { getSpell } from '../magic/spellRegistry';
import type { GameCommandResult } from './commandBus';
import { castResult, itemOf, refused, resolveItem, turnResult, type CommandContext, type CommandPayload, type CommandTable } from './commandContext';

/** Refuses a use: an item out of reach (in a chest) says so in the log; one of the wrong kind is a caller's mistake. */
function cannotUse(engine: GameEngine, itemId: unknown, wrongKind: string): GameCommandResult {
  const item = typeof itemId === 'string' ? getItemById(itemId) : undefined;
  if (!item || resolveItem(engine, item.id)) return refused(wrongKind);
  const { success, message } = notInPack(engine, item);
  return { success, message };
}

function drinkPotion({ engine, act }: CommandContext, p: CommandPayload): GameCommandResult {
  const item = resolveItem(engine, p.itemId as string);
  if (!(item instanceof PotionItem)) return cannotUse(engine, p.itemId, 'Not a potion');
  const res = act(new DrinkPotionAction(engine.player, item));
  // A draught refused at the level cap returns its reason without logging it.
  if (!res.success && !res.pipelineError && res.message && engine.messages.at(-1) !== res.message) engine.log(res.message);
  return turnResult(res);
}

function readScroll({ engine, act }: CommandContext, p: CommandPayload): GameCommandResult {
  const item = resolveItem(engine, p.itemId as string);
  if (!(item instanceof ScrollItem)) return cannotUse(engine, p.itemId, 'Not a scroll');
  const [targetX, targetY] = [p.targetX, p.targetY] as (number | undefined)[];
  return castResult(act(new ReadScrollAction(engine.player, item, targetX, targetY, p.itemTargetId as string | undefined)));
}

/** Whether a wand's spell is cast on the hero, and so needs no aim. */
function zapsSelf(engine: GameEngine, wand: WandItem): boolean {
  const spell = engine.manifest?.spells?.find((s) => s.id === wand.spellId) ?? getSpell(wand.spellId);
  return spell?.targetType === 'self' || spell?.targetingMode === 'self';
}

function zapWand({ engine, act }: CommandContext, p: CommandPayload): GameCommandResult {
  const item = resolveItem(engine, p.itemId as string);
  if (!(item instanceof WandItem)) return cannotUse(engine, p.itemId, 'Not a wand');
  const [targetX, targetY] = [p.targetX, p.targetY] as (number | undefined)[];
  // Only a wand of a self spell may go off untargeted, on the hero; any other waits for an aim.
  const unaimed = targetX === undefined || targetY === undefined;
  if (unaimed && item.canZap() && !zapsSelf(engine, item)) {
    const message = `Choose a target for the ${item.displayName}.`;
    engine.log(message);
    return refused(message);
  }
  return castResult(act(new ZapWandAction(engine.player, item, targetX ?? engine.player.x, targetY ?? engine.player.y)));
}

function castSpell({ engine, act }: CommandContext, p: CommandPayload): GameCommandResult {
  const spellId = p.spellId as string;
  const [targetX, targetY] = [p.targetX, p.targetY] as number[];
  if (!spellId || targetX === undefined || targetY === undefined) return refused('Incomplete spell target parameters');
  return castResult(act(new CastSpellAction(engine.player, spellId, targetX, targetY, p.itemTargetId as string | undefined)));
}

function dropItem(ctx: CommandContext, p: CommandPayload): GameCommandResult {
  const item = itemOf(ctx, p);
  if (!item) return refused('Item not found to drop');
  const source = (p.source as 'paperdoll' | 'pack') ?? 'pack';
  return turnResult(ctx.act(new DropAction(ctx.engine.player, item, source, p.slot as EquipmentSlot | undefined)));
}

/** Instant bookkeeping with no turn cost, preserving the behavior of the former direct sort calls. */
function sortPack({ engine }: CommandContext, p: CommandPayload): GameCommandResult {
  const mode = p.mode as Parameters<Container['sort']>[0];
  if (!mode) return refused('No sort mode specified');
  engine.player.inventory.primaryPack.sort(mode);
  const message = `Sorted backpack items by ${mode.toUpperCase()}.`;
  engine.log(message);
  return { success: true, message };
}

/**
 * Looking inside a container is free bookkeeping, like sort_pack: it only records
 * that the player has seen its contents (Container.wasOpened, flagged on the HUD).
 */
function openContainer({ engine }: CommandContext, p: CommandPayload): GameCommandResult {
  const container = p.container as Container | undefined;
  if (!(container instanceof Container)) return refused('Invalid container');
  if (isLeftBehind(engine, container)) return refused(LEFT_BEHIND);
  container.markOpened();
  return { success: true };
}

function lootContainer({ engine, act }: CommandContext, p: CommandPayload): GameCommandResult {
  const container = p.container as Container;
  const item = (p.item as Item) ?? container?.getItems().find((i) => i.id === p.itemId);
  if (!container || !item) return refused('Invalid container loot command');
  return turnResult(act(new LootFromContainerAction(engine.player, container, item)));
}

function storeContainer(ctx: CommandContext, p: CommandPayload): GameCommandResult {
  const container = p.container as Container;
  const item = itemOf(ctx, p);
  if (!container || !item) return refused('Invalid container store command');
  return turnResult(ctx.act(new StoreInContainerAction(ctx.engine.player, container, item)));
}

function splitStack(ctx: CommandContext, p: CommandPayload): GameCommandResult {
  const { engine } = ctx;
  const item = itemOf(ctx, p);
  const amount = p.amount as number;
  if (!item || !Number.isInteger(amount) || amount <= 0 || amount >= (item.quantity ?? 1)) return refused('Invalid split amount');
  const destContainer = (p.container as Container) ?? engine.player.inventory.primaryPack;
  if (isLeftBehind(engine, item) || isLeftBehind(engine, destContainer)) return refused(LEFT_BEHIND);
  // A fresh id from the index, not the simulation PRNG: the split spends no draw.
  let n = 1;
  while (getItemById(`${item.id}-split-${n}`)) n++;
  const splitItem = splitItemStack(item, amount, `${item.id}-split-${n}`);
  // No room for a new pile (a belt's slots, say): the stack is left whole.
  const room = destContainer.canContain(splitItem, false);
  if (!room.allowed) {
    item.quantity += amount;
    const message = room.reason ?? 'There is no room for the split stack.';
    engine.log(message);
    return refused(message);
  }
  destContainer.addItem(splitItem, false);
  const message = `Split ${amount} ${splitItem.displayName}.`;
  engine.log(message);
  return { success: true, message, data: { splitItem } };
}

/** A mark the hero keeps on a carried item: bookkeeping outside the turn order, like a trade. */
function markJunk({ engine }: CommandContext, p: CommandPayload): GameCommandResult {
  const item = engine.player.inventory.findItemById(p.itemId as string);
  if (!item || item.category === 'currency') return refused('Nothing to mark as junk.');
  const junk = p.junk === undefined ? !item.junk : Boolean(p.junk);
  // A junk container would be sold with everything in it (R-econ-19).
  if (junk && item instanceof Container && item.itemCount > 0) {
    const refusal = `Empty the ${item.displayName} before marking it as junk.`;
    engine.log(refusal);
    return refused(refusal);
  }
  item.junk = junk;
  const message = item.junk ? `${item.displayName} is marked as junk.` : `${item.displayName} is no longer junk.`;
  engine.log(message);
  return { success: true, message };
}

/** What the hero does with what it carries, wears, stands on or knows: potions, gear, containers and casts. */
export const ITEM_COMMANDS: CommandTable = {
  drink_potion: drinkPotion,
  read_scroll: readScroll,
  zap_wand: zapWand,
  cast_spell: castSpell,
  channel_rune_of_return: ({ engine, act }, p) =>
    resolveItem(engine, p.itemId as string) instanceof RuneOfReturnItem
      ? turnResult(act(new ChannelRuneOfReturnAction(engine.player)))
      : refused('Not a Rune of Return'),
  cancel_rune_of_return_channel: ({ engine }) => turnResult(cancelChannel(engine, engine.player)),
  equip_item: ({ engine, act }, p) =>
    p.itemId
      ? turnResult(act(new EquipAction(engine.player, p.itemId as string, p.slot as EquipmentSlot | undefined)))
      : refused('No item specified to equip'),
  unequip_item: ({ engine, act }, p) =>
    p.slot ? turnResult(act(new UnequipAction(engine.player, p.slot as EquipmentSlot))) : refused('No slot specified to unequip'),
  drop_item: dropItem,
  pickup_item: ({ engine, act }, p) =>
    p.itemId
      ? turnResult(act(new PickUpAction(engine.player, p.itemId as string, Boolean(p.freeAction))))
      : refused('No item specified to pick up'),
  sort_pack: sortPack,
  open_container: openContainer,
  quick_loot: ({ engine, act }) => turnResult(act(new QuickLootAction(engine.player))),
  loot_container: lootContainer,
  loot_all_container: ({ engine, act }, p) =>
    p.container ? turnResult(act(new LootAllFromContainerAction(engine.player, p.container as Container))) : refused('Invalid container'),
  store_container: storeContainer,
  split_stack: splitStack,
  mark_junk: markJunk,
  // Loose coins from the pack into the purse, then a money-belt; `data` says how many stacks and how much.
  consolidate_coins: ({ engine }) => {
    const res = engine.player.inventory.consolidateCoins();
    return { success: res.count > 0, data: res };
  },
};
