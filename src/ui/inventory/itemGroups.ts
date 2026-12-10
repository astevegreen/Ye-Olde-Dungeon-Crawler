import { Container, type Item, PotionItem, RuneOfReturnItem, ScrollItem, WandItem } from '../../engine';
import { stackLabel } from '../stackLabel';

/** The backpack's category filters, in the order the tabs show them. */
export type BackpackFilter = 'all' | 'gear' | 'consumable' | 'magic' | 'valuable';
export const BACKPACK_FILTERS: BackpackFilter[] = ['all', 'gear', 'consumable', 'magic', 'valuable'];

/** Items that stack in one cell: same kind, same identification and quality. */
export interface DisplayItemGroup {
  leadItem: Item;
  items: Item[];
  totalQuantity: number;
  totalWeight: number;
  displayName: string;
}

/**
 * The short label a cell has room for: the part of the name that tells items apart
 * ("Potion of Healing ×3" -> "Healing", quantity 3; the engine's "(3x)" reads the same). The icon already shows it is a
 * potion; the inspector and the hover card carry the full name. Only a one-word kind
 * ("Potion", "Scroll", "Wand") is dropped: an equipment name ("Heartwood Longsword +4 of
 * Lightning") keeps its start, which is what tells two blades apart.
 */
export function cellLabel(displayName: string): { name: string; quantity: number } {
  const stack = /^(.*)\s×(\d+)$/.exec(stackLabel(displayName));
  const base = stack ? stack[1] : displayName;
  const quantity = stack ? Number(stack[2]) : 1;
  const ofIndex = base.indexOf(' of ');
  const oneWordKind = ofIndex > 0 && !/\s/.test(base.slice(0, ofIndex));
  const name = oneWordKind ? base.slice(ofIndex + 4).replace(/^the\s+/i, '') : base;
  return { name: name || base, quantity };
}

export function groupItemsForDisplay(items: readonly Item[]): DisplayItemGroup[] {
  const groups: DisplayItemGroup[] = [];
  const keyToGroup = new Map<string, DisplayItemGroup>();

  for (const item of items) {
    if (item instanceof Container) {
      groups.push({ leadItem: item, items: [item], totalQuantity: item.quantity, totalWeight: item.weight, displayName: item.displayName });
      continue;
    }

    let key: string;
    if (!item.identified) {
      const baseName = item.canBeIdentified() ? (item.unidentifiedName || item.name) : item.displayName;
      key = `unidentified_${item.category}_${baseName}_${item.junk ? 'junk' : ''}`;
    } else {
      const cleanName = item.displayName.replace(/\s\(\d+x\)$/, '');
      key = `identified_${item.category}_${cleanName}_${item.quality}_${item.enchantmentLevel}_${item.junk ? 'junk' : ''}`;
    }

    const existing = keyToGroup.get(key);
    if (existing) {
      existing.items.push(item);
      existing.totalQuantity += item.quantity;
      existing.totalWeight += item.weight;
      const baseClean = existing.leadItem.displayName.replace(/\s\(\d+x\)$/, '');
      existing.displayName = existing.totalQuantity > 1 ? `${baseClean} ×${existing.totalQuantity}` : baseClean;
    } else {
      const baseClean = item.displayName.replace(/\s\(\d+x\)$/, '');
      const group: DisplayItemGroup = {
        leadItem: item,
        items: [item],
        totalQuantity: item.quantity,
        totalWeight: item.weight,
        displayName: item.quantity > 1 ? `${baseClean} ×${item.quantity}` : baseClean,
      };
      keyToGroup.set(key, group);
      groups.push(group);
    }
  }
  return groups;
}

export function matchesFilter(item: Item, filter: BackpackFilter): boolean {
  switch (filter) {
    case 'gear':
      return ['weapon', 'shield', 'armor', 'helmet', 'boots', 'ring', 'amulet'].includes(item.category);
    case 'consumable':
      return (
        ['consumable', 'potion', 'scroll', 'wand'].includes(item.category) ||
        item instanceof PotionItem ||
        item instanceof ScrollItem ||
        item instanceof WandItem
      );
    // A scroll, wand or rune is magic by its kind; an unknown piece of gear shows nothing of
    // its family, +N, quality or true worth until it is identified.
    case 'magic':
      return (
        item instanceof ScrollItem ||
        item instanceof WandItem ||
        item instanceof RuneOfReturnItem ||
        (item.identified && (item.modifiers.length > 0 || item.quality === 'artifact' || (item.enchantmentLevel ?? 0) > 0))
      );
    case 'valuable':
      return item.knownValue >= 50 || (item.identified && item.quality === 'artifact') || item.id.includes('coin') || item.id.includes('gem') || item.id.includes('gold');
    default:
      return true;
  }
}
