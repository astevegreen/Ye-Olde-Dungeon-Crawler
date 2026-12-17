import type { GameEngine } from '../engine';
import type { Actor } from '../entities/actor';
import { Player } from '../entities/player';
import type { Item } from '../items/item';

/**
 * Uses up one of `item` where it is, before it does its work: carried by its user, or, for the
 * hero, lying on their tile or in their companion's pack (the reach of a command, `resolveItem`
 * in `commandContext.ts`). Returns what puts it back, for a use refused after all, or null, with
 * nothing spent, when the item is in none of those places.
 */
export function useUp(engine: GameEngine, user: Actor, item: Item): (() => void) | null {
  const carried = user.inventory.takeOne(item.id);
  if (carried || !(user instanceof Player)) return carried;

  const { map } = engine;
  const { x, y } = user;
  const index = map.getItemsAt(x, y).indexOf(item);
  if (index < 0) return engine.companion?.inventory.takeOne(item.id) ?? null;
  if (item.quantity > 1) {
    item.quantity -= 1;
    return () => {
      item.quantity += 1;
    };
  }
  map.removeItemAt(x, y, item.id);
  return () => {
    map.addItemAt(x, y, item, index);
  };
}

/** What a potion or scroll that is no longer within reach answers. */
export function outOfReach(engine: GameEngine, item: Item): { success: false; cost: 0; message: string } {
  const message = `The ${item.unitDisplayName} is out of your reach.`;
  engine.log(message);
  return { success: false, cost: 0, message };
}
