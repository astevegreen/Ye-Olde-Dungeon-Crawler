import type { Action } from './action';
import type { ActionResult } from '../types';
import { BASE_ACTION_COST } from '../types';
import type { GameEngine } from '../engine';
import { Player } from '../entities/player';
import type { Item, EquipmentSlot } from '../items/item';
import { Container } from '../items/container';
import { getItemById, itemIndex } from '../items/itemIndex';
import { CombatLogger } from '../logging/combatLogger';
import { notePickedUp } from '../magic/learningStones';

/**
 * A chest the hero has opened and emptied: nothing in it to take, and no use to carry. Picking
 * up and looting pass over it while anything else lies there.
 */
export function isSpentChest(item: Item): boolean {
  return item instanceof Container && item.containerType === 'chest' && item.itemCount === 0 && item.wasOpened;
}

/**
 * Takes one item out of `container` and stores it on the hero, never in `except`. One the hero
 * has no room for goes back in its old place, whatever the container's limits say: a pack can
 * hold more than its limit (the coins of a dropped purse), and nothing is lost for it. Null
 * when the item isn't in the container.
 */
function takeOut(player: Player, container: Container, item: Item, except?: Container) {
  const index = container.getItems().findIndex((i) => i.id === item.id);
  const removed = container.removeItem(item.id);
  if (!removed) return null;
  // Named before storing: coins the purse can't all hold are split between purse and pack.
  const name = removed.stackName;
  const stored = player.inventory.storeItem(removed, except);
  if (!stored.success) container.placeItem(removed, index);
  return { name, ...stored };
}

/**
 * Why the hero can't drop, wear or use an item that isn't in the pack, by where it lies, in the
 * log: what to do about it first. `onGround` overrides the answer for one lying on the floor.
 */
export function notInPack(engine: GameEngine, item: Item | undefined, onGround?: string): { success: false; cost: 0; message: string } {
  const where = item && itemIndex.locationOf(item.id)?.kind;
  let message = 'That is not in your pack.';
  if (item && isLeftBehind(engine, item)) message = LEFT_BEHIND;
  else if (item && where === 'ground') message = onGround ?? `Pick up the ${item.unitDisplayName} first.`;
  else if (item && engine.companion?.inventory.findItemById(item.id)) message = `Take the ${item.unitDisplayName} back from ${engine.companion.name} first.`;
  else if (item && where === 'container') message = `Take the ${item.unitDisplayName} out first.`;
  engine.log(message);
  return { success: false, cost: 0, message };
}

export class PickUpAction implements Action {
  public readonly player: Player;
  public readonly itemId?: string;
  public readonly freeAction: boolean;

  constructor(player: Player, itemId?: string, freeAction: boolean = false) {
    this.player = player;
    this.itemId = itemId;
    this.freeAction = freeAction;
  }

  public perform(engine: GameEngine): ActionResult {
    if (!this.player.isAlive()) {
      return { success: false, cost: 0, message: 'You cannot pick up items while dead.' };
    }

    const groundItems = engine.map.getItemsAt(this.player.x, this.player.y);
    if (groundItems.length === 0) {
      const msg = 'There is nothing here to pick up.';
      engine.log(msg);
      return { success: false, cost: 0, message: msg };
    }

    const itemToPick = this.itemId
      ? groundItems.find((i) => i.id === this.itemId)
      : (groundItems.filter((i) => !isSpentChest(i)).at(-1) ?? groundItems.at(-1)); // Pick top item

    if (!itemToPick) {
      return { success: false, cost: 0, message: 'Specified item was not found on the ground.' };
    }

    // Named before storing: coins the purse can't all hold are split between purse and pack.
    const pickedName = itemToPick.stackName;
    // Try storing in player inventory (purse, belt, or pack)
    const storeResult = this.player.inventory.storeItem(itemToPick);
    if (!storeResult.success) {
      // If the item is a container with nested items (e.g. heavy chest), loot from inside it
      if (itemToPick instanceof Container && itemToPick.getItems().length > 0) {
        const looted = this.lootFromContainer(engine, itemToPick);
        if (looted) return looted;
      }

      const msg = `Cannot pick up ${itemToPick.stackName}: ${storeResult.reason}`;
      engine.log(msg);
      return { success: false, cost: 0, message: msg };
    }

    // Remove from map ground
    engine.map.removeItemAt(this.player.x, this.player.y, itemToPick.id);

    const cost = this.freeAction ? 0 : this.player.getActionCost(BASE_ACTION_COST);
    if (cost > 0) {
      this.player.consumeEnergy(cost);
    }

    const msg = CombatLogger.formatPickupMessage(pickedName, storeResult.destination);
    engine.log(msg);
    notePickedUp(engine, itemToPick);

    return { success: true, cost, message: msg };
  }

  /**
   * Opens a container too heavy to carry and takes its first item instead, a turn an item,
   * saying how many are left. Returns null when that item couldn't be removed, so the caller
   * reports the container itself as unliftable.
   */
  private lootFromContainer(engine: GameEngine, container: Container): ActionResult | null {
    container.markOpened();
    const taken = takeOut(this.player, container, container.getItems()[0]);
    if (!taken) return null;
    if (!taken.success) {
      const msg = `Cannot loot from ${container.displayName}: ${taken.reason}`;
      engine.log(msg);
      return { success: false, cost: 0, message: msg };
    }
    const cost = this.player.getActionCost(BASE_ACTION_COST);
    this.player.consumeEnergy(cost);
    const left = container.itemCount;
    const noun = left === 1 ? 'item' : 'items';
    const more = left > 0 ? ` ${left} more ${noun} inside.` : '';
    const msg = `Took ${taken.name} from ${container.displayName} (stored in ${taken.destination}).${more}`;
    engine.log(msg);
    return { success: true, cost, message: msg };
  }
}

export class DropAction implements Action {
  public readonly player: Player;
  public readonly item: Item;
  public readonly source: 'paperdoll' | 'pack';
  public readonly slot?: EquipmentSlot;

  constructor(player: Player, item: Item, source: 'paperdoll' | 'pack' = 'pack', slot?: EquipmentSlot) {
    this.player = player;
    this.item = item;
    this.source = source;
    this.slot = slot;
  }

  public perform(engine: GameEngine): ActionResult {
    if (!this.player.isAlive()) {
      return { success: false, cost: 0, message: 'You cannot drop items while dead.' };
    }

    if (this.source === 'paperdoll' && this.slot) {
      const takenOff = this.player.inventory.takeOffToDrop(this.slot);
      if (!takenOff.success) {
        engine.log(takenOff.reason);
        return { success: false, cost: 0, message: takenOff.reason };
      }
    } else {
      const removed = this.player.inventory.primaryPack.removeItem(this.item.id);
      if (!removed) return notInPack(engine, this.item, `The ${this.item.unitDisplayName} is already on the ground.`);
    }

    this.item.parentId = null;
    this.item.ownerId = null;
    if (this.item instanceof Container) {
      this.item.setOwnerId(null);
    }
    engine.map.addItemAt(this.player.x, this.player.y, this.item);

    const cost = this.player.getActionCost(BASE_ACTION_COST);
    this.player.consumeEnergy(cost);

    const msg = `Dropped ${this.item.stackName} onto the floor.`;
    engine.log(msg);

    return { success: true, cost, message: msg };
  }
}

export class EquipAction implements Action {
  public readonly player: Player;
  public readonly itemId: string;
  public readonly targetSlot?: EquipmentSlot;

  constructor(player: Player, itemId: string, targetSlot?: EquipmentSlot) {
    this.player = player;
    this.itemId = itemId;
    this.targetSlot = targetSlot;
  }

  public perform(engine: GameEngine): ActionResult {
    if (!this.player.isAlive()) {
      return { success: false, cost: 0, message: 'You cannot equip items while dead.' };
    }

    const item = this.player.inventory.primaryPack.getItem(this.itemId);
    if (!item) return notInPack(engine, getItemById(this.itemId));

    const result = this.player.inventory.equipFromPack(this.itemId, this.targetSlot);
    if (!result.success) {
      engine.log(result.reason ?? 'Cannot equip item.');
      return { success: false, cost: 0, message: result.reason };
    }

    // Wearing reveals everything at once (Q21): the family, the +N, the affix.
    item.identified = true;

    const cost = this.player.getActionCost(BASE_ACTION_COST);
    this.player.consumeEnergy(cost);

    let msg = `Equipped ${item.stackName}.`;
    if (item.isBound()) {
      msg += ' Oh no! It binds tightly to you; only a cleansing will take it off.';
    }
    engine.log(msg);

    return { success: true, cost, message: msg };
  }
}

export class UnequipAction implements Action {
  public readonly player: Player;
  public readonly slot: EquipmentSlot;

  constructor(player: Player, slot: EquipmentSlot) {
    this.player = player;
    this.slot = slot;
  }

  public perform(engine: GameEngine): ActionResult {
    if (!this.player.isAlive()) {
      return { success: false, cost: 0, message: 'You cannot unequip items while dead.' };
    }

    const item = this.player.inventory.paperdoll.getItem(this.slot);
    if (!item) {
      return { success: false, cost: 0, message: `No item equipped in ${this.slot}.` };
    }

    const result = this.player.inventory.unequipToPack(this.slot);
    if (!result.success) {
      engine.log(result.reason ?? 'Cannot unequip item.');
      return { success: false, cost: 0, message: result.reason };
    }

    const cost = this.player.getActionCost(BASE_ACTION_COST);
    this.player.consumeEnergy(cost);

    const msg = `Unequipped ${item.stackName} to pack.`;
    engine.log(msg);

    return { success: true, cost, message: msg };
  }
}

export class QuickLootAction implements Action {
  public readonly player: Player;

  constructor(player: Player) {
    this.player = player;
  }

  public perform(engine: GameEngine): ActionResult {
    if (!this.player.isAlive()) {
      return { success: false, cost: 0, message: 'You cannot pick up items while dead.' };
    }

    const groundItems = [...engine.map.getItemsAt(this.player.x, this.player.y)];
    if (groundItems.length === 0) {
      const msg = 'There is nothing here to pick up.';
      engine.log(msg);
      return { success: false, cost: 0, message: msg };
    }

    // Names, taken before storing: coins the purse can't all hold are split with the pack.
    const lootedItems: string[] = [];
    let failureReason: string | undefined;
    // Why a chest stayed where it was: told only when nothing at all was taken.
    let leftChest: string | undefined;
    const unspent = groundItems.filter((i) => !isSpentChest(i));

    for (const item of unspent.length > 0 ? unspent : groundItems) {
      if (item instanceof Container && (item.containerType === 'chest' || item.itemCount > 0)) {
        // If the ground item is a container with nested items, loot its contents directly
        item.markOpened();
        const containedItems = [...item.getItems()];
        for (const subItem of containedItems) {
          const taken = takeOut(this.player, item, subItem);
          if (!taken) continue;
          if (!taken.success) {
            failureReason = taken.reason;
            break;
          }
          lootedItems.push(taken.name);
        }
        if (failureReason) {
          break;
        }
      }

      const itemName = item.stackName;
      const storeResult = this.player.inventory.storeItem(item);
      if (storeResult.success) {
        engine.map.removeItemAt(this.player.x, this.player.y, item.id);
        lootedItems.push(itemName);
      } else {
        // A container whose contents were looted, or a chest empty already, stays on the floor as
        // expected; what lies beside it is still taken
        if (item instanceof Container && (item.containerType === 'chest' || lootedItems.length > 0)) {
          leftChest = storeResult.reason;
          continue;
        }
        failureReason = storeResult.reason;
        // Cease looting further items if containers cannot store
        break;
      }
    }

    if (lootedItems.length === 0) {
      const msg = `Could not quick-loot items: ${failureReason ?? leftChest ?? 'Inventory is full.'}`;
      engine.log(msg);
      return { success: false, cost: 0, message: msg };
    }

    const cost = this.player.getActionCost(BASE_ACTION_COST);
    this.player.consumeEnergy(cost);

    const names = lootedItems.join(', ');
    let msg = `Quick-looted ${lootedItems.length} item${lootedItems.length > 1 ? 's' : ''}: ${names}.`;
    if (failureReason) {
      msg += ` (Remaining items left on ground: ${failureReason})`;
    }
    engine.log(msg);

    return { success: true, cost, message: msg };
  }
}

/**
 * Out of a worn belt, purse or rune pouch, items go to the pack, and out of the pack to the
 * belt, purse or pouch, never straight back: the container to skip.
 */
function wornSource(player: Player, container: Container): Container | undefined {
  const inv = player.inventory;
  const worn = container === inv.primaryPack || inv.paperdoll.getAllEquipped().some((eq) => eq.item === container);
  return worn ? container : undefined;
}

/**
 * Whether an item lies, or lies in something that lies, on a floor the hero has left. A window
 * opened on a chest can outlive the floor (the F2 floor jump), and a floor the hero isn't on
 * never changes (ARCHITECTURE.md §6): a save writes it once and keeps it.
 */
export function isLeftBehind(engine: GameEngine, item: Item): boolean {
  let { id } = item;
  let location = itemIndex.locationOf(id);
  while (location?.kind === 'container') {
    id = location.containerId;
    location = itemIndex.locationOf(id);
  }
  return location?.kind === 'ground' && !engine.map.getItemsAt(location.x, location.y).some((i) => i.id === id);
}

/** What a command on such a container answers. */
export const LEFT_BEHIND = 'That is on another floor.';

export class LootFromContainerAction implements Action {
  public readonly player: Player;
  public readonly container: Container;
  public readonly item: Item;

  constructor(player: Player, container: Container, item: Item) {
    this.player = player;
    this.container = container;
    this.item = item;
  }

  public perform(engine: GameEngine): ActionResult {
    if (!this.player.isAlive()) {
      return { success: false, cost: 0, message: 'You cannot loot items while dead.' };
    }
    if (isLeftBehind(engine, this.container)) return { success: false, cost: 0, message: LEFT_BEHIND };

    this.container.markOpened();
    const taken = takeOut(this.player, this.container, this.item, wornSource(this.player, this.container));
    if (!taken) {
      return { success: false, cost: 0, message: 'Item is no longer inside the container.' };
    }
    if (!taken.success) {
      const msg =
        this.container === this.player.inventory.primaryPack
          ? `${taken.name} is already in your pack.`
          : `Cannot loot ${taken.name}: ${taken.reason}`;
      engine.log(msg);
      return { success: false, cost: 0, message: msg };
    }

    const cost = this.player.getActionCost(BASE_ACTION_COST);
    this.player.consumeEnergy(cost);

    const msg = `Took ${taken.name} from ${this.container.displayName} (stored in ${taken.destination}).`;
    engine.log(msg);

    return { success: true, cost, message: msg };
  }
}

export class StoreInContainerAction implements Action {
  public readonly player: Player;
  public readonly container: Container;
  public readonly item: Item;

  constructor(player: Player, container: Container, item: Item) {
    this.player = player;
    this.container = container;
    this.item = item;
  }

  public perform(engine: GameEngine): ActionResult {
    if (!this.player.isAlive()) {
      return { success: false, cost: 0, message: 'You cannot store items while dead.' };
    }
    if (isLeftBehind(engine, this.container)) return { success: false, cost: 0, message: LEFT_BEHIND };

    this.container.markOpened();
    const check = this.container.canContain(this.item);
    if (!check.allowed) {
      const msg = `Cannot place into ${this.container.displayName}: ${check.reason}`;
      engine.log(msg);
      return { success: false, cost: 0, message: msg };
    }

    const removed = this.player.inventory.primaryPack.removeItem(this.item.id);
    if (!removed) {
      return { success: false, cost: 0, message: 'Item is not in your pack.' };
    }

    // The check above allowed it; asking again now could refuse an overfull pack's own item.
    this.container.insertItem(removed);

    const cost = this.player.getActionCost(BASE_ACTION_COST);
    this.player.consumeEnergy(cost);

    const msg = `Placed ${this.item.stackName} into ${this.container.displayName}.`;
    engine.log(msg);

    return { success: true, cost, message: msg };
  }
}

export class LootAllFromContainerAction implements Action {
  public readonly player: Player;
  public readonly container: Container;

  constructor(player: Player, container: Container) {
    this.player = player;
    this.container = container;
  }

  public perform(engine: GameEngine): ActionResult {
    if (!this.player.isAlive()) {
      return { success: false, cost: 0, message: 'You cannot loot items while dead.' };
    }
    if (isLeftBehind(engine, this.container)) return { success: false, cost: 0, message: LEFT_BEHIND };

    // Everything in the pack would be stored straight back into it.
    if (this.container === this.player.inventory.primaryPack) {
      const msg = `Everything in ${this.container.displayName} is already in your pack.`;
      engine.log(msg);
      return { success: false, cost: 0, message: msg };
    }

    this.container.markOpened();
    const items = [...this.container.getItems()];
    if (items.length === 0) {
      const msg = `${this.container.displayName} is empty.`;
      engine.log(msg);
      return { success: false, cost: 0, message: msg };
    }

    const looted: string[] = [];
    const destinations = new Set<string>();
    let failureReason: string | undefined;
    const except = wornSource(this.player, this.container);

    for (const item of items) {
      const taken = takeOut(this.player, this.container, item, except);
      if (!taken) continue;
      if (!taken.success) {
        failureReason = taken.reason;
        break;
      }
      looted.push(taken.name);
      destinations.add(taken.destination);
    }

    if (looted.length === 0) {
      const msg = `Could not loot from ${this.container.displayName}: ${failureReason ?? 'Pack is full.'}`;
      engine.log(msg);
      return { success: false, cost: 0, message: msg };
    }

    const cost = this.player.getActionCost(BASE_ACTION_COST);
    this.player.consumeEnergy(cost);

    const names = looted.join(', ');
    let msg = `Looted ${looted.length} item${looted.length > 1 ? 's' : ''} from ${this.container.displayName}: ${names} (stored in ${[...destinations].join(', ')}).`;
    if (failureReason) {
      msg += ` (${failureReason})`;
    }
    engine.log(msg);

    return { success: true, cost, message: msg };
  }
}


