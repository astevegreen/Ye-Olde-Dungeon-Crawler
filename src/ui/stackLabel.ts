import type { Item } from '../engine';

/** A unit name with its stack count the way the interface reads it: "Torch ×5". */
export function countedName(unitName: string, quantity: number): string {
  return quantity > 1 ? `${unitName} ×${quantity}` : unitName;
}

/** An item's name for the interface; the engine's own "(Nx)" tag is never shown. */
export function stackLabel(item: Item): string {
  return countedName(item.unitDisplayName, item.quantity);
}
