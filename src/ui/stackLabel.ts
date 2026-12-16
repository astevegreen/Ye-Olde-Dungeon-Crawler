import type { Item } from '../engine';

/** A unit name with its stack count the way the interface reads it: "Torch ×5". */
export function countedName(unitName: string, quantity: number): string {
  return quantity > 1 ? `${unitName} ×${quantity}` : unitName;
}

/** An item's name for the interface; the engine's own "(Nx)" tag is never shown. */
export function stackLabel(item: Item): string {
  return countedName(item.unitDisplayName, item.quantity);
}

/**
 * A shop row's name and count. A row gathers identical stacks, and one press trades one
 * stack, so the count is the total the row stands for ("Torch ×10") and `perPress` names
 * the amount a press moves ("stacks of 5") when that differs from the total.
 */
export function rowLabel(stacks: readonly Item[]): { name: string; perPress?: string } {
  const [first] = stacks;
  const total = stacks.reduce((sum, item) => sum + item.quantity, 0);
  const name = countedName(first.unitDisplayName, total);
  return stacks.length > 1 && first.quantity > 1 ? { name, perPress: `stacks of ${first.quantity}` } : { name };
}
