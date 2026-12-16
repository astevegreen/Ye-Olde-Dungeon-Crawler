import { Item, type EquipmentSlot, type ItemCategory } from '../items/item';
import { itemIndex } from '../items/itemIndex';

export interface EquipmentStats {
  attackBonus: number;
  defenseBonus: number; // Armor Value (AV)
  speedBonus: number;
  strengthBonus: number;
}

export interface EquipmentSlotLayout {
  x: number;
  y: number;
  width?: number;
  height?: number;
  gridArea?: string;
}

export interface EquipmentSlotDefinition {
  id: EquipmentSlot;
  name: string;
  acceptedCategories: ItemCategory[];
  blocksSlot?: string;
  iconCoord?: { col: number; row: number };
  layout?: EquipmentSlotLayout;
}

export const DEFAULT_EQUIPMENT_SLOTS: EquipmentSlotDefinition[] = [
  { id: 'head', name: 'Head', acceptedCategories: ['helmet', 'armor'], layout: { x: 93, y: 16, width: 34, height: 34, gridArea: 'head' } },
  { id: 'neck', name: 'Neck', acceptedCategories: ['amulet'], layout: { x: 93, y: 58, width: 34, height: 34, gridArea: 'neck' } },
  { id: 'torso', name: 'Torso', acceptedCategories: ['armor'], layout: { x: 93, y: 104, width: 34, height: 34, gridArea: 'torso' } },
  { id: 'overgarment', name: 'Overgarment', acceptedCategories: ['cloak'], layout: { x: 48, y: 58, width: 34, height: 34, gridArea: 'overgarment' } },
  { id: 'mainHand', name: 'Main Hand', acceptedCategories: ['weapon'], layout: { x: 34, y: 110, width: 34, height: 34, gridArea: 'mainHand' } },
  { id: 'offHand', name: 'Off Hand', acceptedCategories: ['shield', 'weapon'], layout: { x: 152, y: 110, width: 34, height: 34, gridArea: 'offHand' } },
  { id: 'hands', name: 'Hands', acceptedCategories: ['gauntlets'], layout: { x: 20, y: 162, width: 34, height: 34, gridArea: 'hands' } },
  { id: 'wrists', name: 'Wrists', acceptedCategories: ['bracers'], layout: { x: 166, y: 162, width: 34, height: 34, gridArea: 'wrists' } },
  { id: 'waist', name: 'Waist', acceptedCategories: ['container'], layout: { x: 93, y: 154, width: 34, height: 34, gridArea: 'waist' } },
  { id: 'feet', name: 'Feet', acceptedCategories: ['boots'], layout: { x: 93, y: 270, width: 34, height: 34, gridArea: 'feet' } },
  { id: 'fingerLeft', name: 'Left Finger', acceptedCategories: ['ring'], layout: { x: 58, y: 162, width: 34, height: 34, gridArea: 'fingerLeft' } },
  { id: 'fingerRight', name: 'Right Finger', acceptedCategories: ['ring'], layout: { x: 128, y: 162, width: 34, height: 34, gridArea: 'fingerRight' } },
  { id: 'pack', name: 'Pack', acceptedCategories: ['container'], layout: { x: 34, y: 224, width: 34, height: 34, gridArea: 'pack' } },
  { id: 'purse', name: 'Purse', acceptedCategories: ['container'], layout: { x: 152, y: 224, width: 34, height: 34, gridArea: 'purse' } },
];

export interface EquipResult {
  success: boolean;
  unequippedItem: Item | null;
  unequippedItems?: Item[];
  reason?: string;
}

export class Paperdoll {
  private slots: Map<EquipmentSlot, Item | null>;
  private slotDefinitions: Map<EquipmentSlot, EquipmentSlotDefinition>;
  private orderedSlotDefinitions: EquipmentSlotDefinition[];

  constructor(customSlots?: EquipmentSlotDefinition[]) {
    this.orderedSlotDefinitions = customSlots ? [...customSlots] : [...DEFAULT_EQUIPMENT_SLOTS];
    this.slotDefinitions = new Map();
    this.slots = new Map();

    for (const def of this.orderedSlotDefinitions) {
      this.slotDefinitions.set(def.id, def);
      this.slots.set(def.id, null);
    }
  }

  public getSlotDefinitions(): EquipmentSlotDefinition[] {
    return [...this.orderedSlotDefinitions];
  }

  public getSlotDefinition(slotId: EquipmentSlot): EquipmentSlotDefinition | undefined {
    return this.slotDefinitions.get(slotId);
  }

  public getItem(slot: EquipmentSlot): Item | null {
    return this.slots.get(slot) ?? null;
  }

  public getAllEquipped(): Array<{ slot: EquipmentSlot; item: Item }> {
    const equipped: Array<{ slot: EquipmentSlot; item: Item }> = [];
    for (const [slot, item] of this.slots.entries()) {
      if (item !== null) {
        equipped.push({ slot, item });
      }
    }
    return equipped;
  }

  public getEquippedItems(): Item[] {
    return this.getAllEquipped().map((e) => e.item);
  }

  /**
   * Whether the bearer may hold a shield in the off hand beside a two-handed weapon (Giant's
   * Grip, `shieldWithTwoHanded`); the owner installs the rule (`Player`), a bare paperdoll
   * has none.
   */
  public shieldBesideTwoHanded: () => boolean = () => false;

  /**
   * Called once what is worn has changed, for whatever the bearer counts by it; the owner
   * installs it (`Player`, whose HP stays within a maximum that gear may raise).
   */
  public onWornChange: () => void = () => {};

  /** A two-hander in the main hand leaves this off-hand item be (a shield, under Giant's Grip). */
  private sitsBesideTwoHanded(offHand: Item | null | undefined): boolean {
    return Boolean(offHand && offHand.category === 'shield' && this.shieldBesideTwoHanded());
  }

  /**
   * Whether an equipped item keeps `slotId` empty for `incoming` (for any item when none is
   * given): its own `blocksSlot`, or a two-hander in the main hand over the off hand, which a
   * shield may share under Giant's Grip.
   */
  public isSlotBlocked(slotId: EquipmentSlot, incoming?: Item): boolean {
    for (const [equippedSlot, item] of this.slots.entries()) {
      if (!item) continue;
      if (item.blocksSlot === slotId) {
        return true;
      }
      if (item.twoHanded && equippedSlot === 'mainHand' && slotId === 'offHand') {
        if (this.shieldBesideTwoHanded() && (!incoming || incoming.category === 'shield')) continue;
        return true;
      }
    }
    return false;
  }

  /** The item, other than the slot's own, that equipping `item` in `slot` would push out of its slot. */
  public displacedBy(item: Item, slot: EquipmentSlot): { slot: EquipmentSlot; item: Item } | null {
    const blocked = (item.blocksSlot ?? (item.twoHanded && slot === 'mainHand' ? 'offHand' : undefined)) as EquipmentSlot | undefined;
    if (!blocked || !this.slots.has(blocked)) return null;
    const other = this.getItem(blocked);
    if (!other) return null;
    if (!item.blocksSlot && this.sitsBesideTwoHanded(other)) return null;
    return { slot: blocked, item: other };
  }

  /** Puts a saved item back in its slot as it was worn, without the equip rules (a load). */
  public restore(item: Item, slot: EquipmentSlot): void {
    this.slots.set(slot, item);
    itemIndex.register(item, { kind: 'equipped', ownerId: item.ownerId ?? 'unknown', slot });
  }

  public canEquip(item: Item, targetSlot?: EquipmentSlot): { allowed: boolean; slot?: EquipmentSlot; reason?: string } {
    let slot = targetSlot ?? item.slot;

    // If item has no designated slot and no targetSlot given, try to find first matching slot
    if (!slot) {
      for (const def of this.orderedSlotDefinitions) {
        if (def.acceptedCategories.includes(item.category)) {
          slot = def.id;
          break;
        }
      }
    }

    if (!slot || !this.slots.has(slot)) {
      return { allowed: false, reason: `${item.name} cannot be equipped into any valid slot.` };
    }

    // A ring sent to no finger in particular takes the free one: with the first finger worn, it
    // goes on the other rather than swapping the ring there. With both worn, it swaps one that
    // can come off.
    const worn = this.getItem(slot);
    if (!targetSlot && item.category === 'ring' && worn) {
      const otherFinger = slot === 'fingerLeft' ? 'fingerRight' : slot === 'fingerRight' ? 'fingerLeft' : undefined;
      if (otherFinger && this.slots.has(otherFinger) && !this.isSlotBlocked(otherFinger, item)) {
        const other = this.getItem(otherFinger);
        if (!other || (worn.isBound() && !other.isBound())) slot = otherFinger;
      }
    }

    // Check if slot is blocked by another equipped item (e.g. 2H weapon)
    if (this.isSlotBlocked(slot, item)) {
      const slotDef = this.slotDefinitions.get(slot);
      return {
        allowed: false,
        reason: `The ${slotDef?.name ?? slot} slot is blocked by another equipped item.`,
      };
    }

    // Check slot compatibility
    const slotDef = this.slotDefinitions.get(slot);
    const isRing = item.category === 'ring' && (slot === 'fingerLeft' || slot === 'fingerRight');
    if (slotDef && slotDef.acceptedCategories && slotDef.acceptedCategories.length > 0) {
      if (!isRing && !slotDef.acceptedCategories.includes(item.category)) {
        return { allowed: false, reason: `${item.name} cannot be equipped in the ${slotDef.name} slot.` };
      }
    } else if (item.slot && item.slot !== slot && !isRing) {
      return { allowed: false, reason: `${item.name} cannot be equipped in the ${slotDef?.name ?? slot} slot.` };
    }

    // If item blocks another slot (e.g. 2H weapon blocking offHand), check if that slot has a cursed item
    const displaced = this.displacedBy(item, slot);
    if (displaced && displaced.item.isBound()) {
      return {
        allowed: false,
        reason: `Cannot equip ${item.name} because the cursed item ${displaced.item.name} in ${displaced.slot} cannot be removed!`,
      };
    }

    // A bound item in the slot (a negative family, worn) cannot be replaced or taken off.
    const currentItem = this.getItem(slot);
    if (currentItem && currentItem.isBound()) {
      return {
        allowed: false,
        reason: `Cannot replace ${currentItem.name} because it is cursed and bound to you!`,
      };
    }

    return { allowed: true, slot };
  }

  public equip(item: Item, targetSlot?: EquipmentSlot): EquipResult {
    const check = this.canEquip(item, targetSlot);
    if (!check.allowed || !check.slot) {
      return { success: false, unequippedItem: null, reason: check.reason };
    }

    const slot = check.slot;
    const previousItem = this.getItem(slot);
    const unequippedItems: Item[] = [];

    if (previousItem) {
      unequippedItems.push(previousItem);
    }

    // If this item blocks another slot (e.g. twoHanded weapon in mainHand blocking offHand)
    const displaced = this.displacedBy(item, slot);
    if (displaced) {
      this.slots.set(displaced.slot, null);
      unequippedItems.push(displaced.item);
    }

    this.slots.set(slot, item);
    itemIndex.register(item, { kind: 'equipped', ownerId: item.ownerId ?? 'unknown', slot });
    this.onWornChange();
    return {
      success: true,
      unequippedItem: previousItem ?? (unequippedItems[0] ?? null),
      unequippedItems,
    };
  }

  public canUnequip(slot: EquipmentSlot): { allowed: boolean; reason?: string } {
    const item = this.getItem(slot);
    if (!item) {
      return { allowed: false, reason: `No item equipped in ${slot} slot.` };
    }

    if (item.isBound()) {
      return {
        allowed: false,
        reason: `${item.name} is cursed and bound to your flesh! You cannot remove it.`,
      };
    }

    return { allowed: true };
  }

  public unequip(slot: EquipmentSlot): { success: boolean; item: Item | null; reason?: string } {
    const check = this.canUnequip(slot);
    if (!check.allowed) {
      return { success: false, item: null, reason: check.reason };
    }

    const item = this.getItem(slot);
    this.slots.set(slot, null);
    if (item) itemIndex.unregister(item.id);
    this.onWornChange();
    return { success: true, item };
  }

  public calculateStats(): EquipmentStats {
    let attackBonus = 0;
    let defenseBonus = 0;
    let speedBonus = 0;
    let strengthBonus = 0;

  
    for (const item of this.slots.values()) {
      if (item !== null) {
        const stats = item.effectiveStats ?? item.stats;
        attackBonus += stats?.attackBonus ?? 0;
        defenseBonus += stats?.defenseBonus ?? 0;
        speedBonus += stats?.speedBonus ?? 0;
        strengthBonus += stats?.strengthBonus ?? 0;
      }
    }

    return { attackBonus, defenseBonus, speedBonus, strengthBonus };
  }

  public totalWeight(): number {
    let weight = 0;
    for (const item of this.slots.values()) {
      if (item !== null) {
        weight += typeof item.totalWeight === 'function' ? item.totalWeight() : (item.weight ?? 0);
      }
    }
    return weight;
  }
}
