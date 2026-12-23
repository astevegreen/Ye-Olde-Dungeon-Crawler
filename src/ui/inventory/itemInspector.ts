import { resolveManaTerms } from '../../engine';
import type { GameEngine } from '../../engine';
import { Player } from '../../engine';
import { Item, type EquipmentSlot } from '../../engine';
import { Container } from '../../engine';
import { PotionItem, ScrollItem, WandItem } from '../../engine';
import { RuneOfReturnItem, ChannelRuneOfReturnAction } from '../../engine';
import { getSpell, getOverflowConfig, effectiveManaCost } from '../../engine';
import type { EquipmentSlotDefinition, Paperdoll } from '../../engine';
import { resolveBranding } from '../branding';

type Command = Parameters<GameEngine['commandBus']['dispatch']>[0];

/** Engine spell id both the Identify scroll and spell cast (`spellPipeline.ts`'s `identify` effect). */
const IDENTIFY_SPELL_ID = 'identify';

export type InspectorSource = 'paperdoll' | 'backpack' | 'ground' | 'container' | 'companion' | 'none';
export type FocusedPanel = 'paperdoll' | 'backpack' | 'ground' | 'inspector';
export type ItemInspectorActionId = 'equip' | 'unequip' | 'use' | 'drop' | 'take' | 'put' | 'peek' | 'identify';

export interface EquipmentComparison {
  equippedItem: Item;
  slotName: string;
  attackDelta: number;
  defenseDelta: number;
  speedDelta: number;
  strengthDelta: number;
  weightDelta: number;
  /** What a container holds more or less of than the worn one (0 for neither); no slot count compares with an unlimited one. */
  slotsDelta: number;
  holdsWeightDelta: number;
  holdsBulkDelta: number;
  /** Effects beyond the stats (a family, an elemental affix) this item has and the worn one lacks, by name. */
  gains: string[];
  /** Effects the worn item has and this one lacks, described: its own panel isn't on screen. */
  loses: string[];
}

export interface ItemInspectorActionButton {
  id: ItemInspectorActionId;
  label: string;
  shortcut?: string;
  enabled: boolean;
  reason?: string;
  execute: (engine: GameEngine) => void;
}

export interface ItemBreakdown {
  displayName: string;
  identified: boolean;
  category: string;
  tier?: number;
  quality: string;
  isEnchanted: boolean;
  isCursed: boolean;
  /** What each family on the item does, in the pack's words; empty until identified. */
  effects: string[];
  enchantmentLevel: number;
  slotCompatibility: string[];
  stats: {
    attackBonus?: number;
    defenseBonus?: number;
    strengthBonus?: number;
    speedBonus?: number;
  };
  elementalAffix?: {
    name: string;
    element: string;
    bonusDamage: number;
  };
  weight: number;
  bulk: number;
  value: number;
  description: string;
  source: InspectorSource;
  slotId?: string;
  isContainer?: boolean;
}

/** What an identified item does beyond its stats, name to description: its modifiers and elemental affix. */
function effectsOf(item: Item): Map<string, string> {
  const effects = new Map(item.modifiers.map((m) => [m.name, m.description ?? m.name]));
  const affix = item.elementalAffix;
  if (affix) {
    const text = `${affix.name} (+${affix.bonusDamage} ${affix.element})`;
    effects.set(text, text);
  }
  return effects;
}

/** How much a container holds; nothing for anything else, and no slot count for one without a limit. */
function roomOf(item: Item): { slots?: number; weight: number; bulk: number } {
  return item instanceof Container
    ? { slots: item.maxSlots, weight: item.maxWeightCapacity, bulk: item.maxBulkCapacity }
    : { slots: 0, weight: 0, bulk: 0 };
}

/** How much more or less `item` holds than `worn`. */
function roomDeltas(item: Item, worn: Item): Pick<EquipmentComparison, 'slotsDelta' | 'holdsWeightDelta' | 'holdsBulkDelta'> {
  const room = roomOf(item);
  const wornRoom = roomOf(worn);
  return {
    slotsDelta: room.slots === undefined || wornRoom.slots === undefined ? 0 : room.slots - wornRoom.slots,
    holdsWeightDelta: room.weight - wornRoom.weight,
    holdsBulkDelta: room.bulk - wornRoom.bulk,
  };
}

/** The kinds of thing `item` takes that `other` doesn't, when both are containers that name theirs. */
function takesBeyond(item: Item, other: Item): string[] {
  if (!(item instanceof Container) || !(other instanceof Container)) return [];
  const theirs = other.acceptedCategories;
  return theirs && item.acceptedCategories ? item.acceptedCategories.filter((c) => !theirs.includes(c)).map((c) => `room for ${c}`) : [];
}

export class ItemInspector {
  public selectedItem: Item | null = null;
  public selectedSource: InspectorSource = 'none';
  public selectedSlot?: string;
  public selectedContainer: Container | null = null;
  public focusedPanel: FocusedPanel = 'paperdoll';
  public focusedIndex: number = 0;
  public selectedItemIds: Set<string> = new Set();
  /** Opens a container an "Open" action names; without it the container is only remembered. */
  public onPeek?: (container: Container) => void;
  /** Asks how many of a stack to drop, when the Drop button is pressed on one. */
  public onDropStack?: (item: Item) => void;
  /** Zaps a wand when the Zap button is pressed; without it the wand is zapped untargeted. */
  public onZapWand?: (wand: WandItem) => void;

  /** The paperdoll slot the player last selected, until something is equipped: where a ring goes. */
  public aimedSlot?: string;

  /**
   * The slots an item can be worn in. A container goes only on the slot it names (a belt on the
   * waist): one that names none, like a chest, is furniture, whatever slots take containers.
   */
  public static wearableSlots(item: Item, doll: Paperdoll): EquipmentSlotDefinition[] {
    const byCategory = !(item instanceof Container);
    return doll
      .getSlotDefinitions()
      .filter((def) => (byCategory && def.acceptedCategories.includes(item.category)) || (item.slot !== undefined && def.id === item.slot));
  }

  /** The slots a player may choose between for an item: either finger for a ring, else its own. */
  private static slotChoices(item: Item, doll: Paperdoll): EquipmentSlot[] {
    if (item.category !== 'ring') return item.slot ? [item.slot] : [];
    return doll
      .getSlotDefinitions()
      .filter((def) => def.acceptedCategories.includes('ring'))
      .map((def) => def.id);
  }

  /**
   * The aimed slot, when it is one `item` can go in. A worn one only counts while no other is
   * free and its item can come off: selecting it may have been just to look.
   */
  private slotFor(item: Item, doll: Paperdoll): EquipmentSlot | undefined {
    const choices = ItemInspector.slotChoices(item, doll);
    const aimed = choices.find((slot) => slot === this.aimedSlot);
    const worn = aimed && doll.getItem(aimed);
    if (worn && (worn.isBound() || choices.some((slot) => !doll.getItem(slot)))) return undefined;
    return aimed;
  }

  /** The command that equips `item`, in the slot it was dropped on or else the aimed one. Spends the aim. */
  public equipCommand(item: Item, engine: GameEngine | undefined, droppedOn?: string): Command {
    const doll = engine?.player.inventory.paperdoll;
    const slot = doll && (ItemInspector.slotChoices(item, doll).find((s) => s === droppedOn) ?? this.slotFor(item, doll));
    this.aimedSlot = undefined;
    return { type: 'equip_item', payload: { itemId: item.id, ...(slot ? { slot } : {}) } };
  }

  private peek(container: Container): void {
    if (this.onPeek) this.onPeek(container);
    else this.selectedContainer = container;
    this.clearSelection();
  }

  public toggleMultiSelect(item: Item): void {
    if (this.selectedItemIds.has(item.id)) {
      this.selectedItemIds.delete(item.id);
    } else {
      this.selectedItemIds.add(item.id);
    }
  }

  public clearMultiSelect(): void {
    this.selectedItemIds.clear();
  }

  public isMultiSelected(itemId: string): boolean {
    return this.selectedItemIds.has(itemId);
  }

  /**
   * Updates selection to a specific item from a specific source panel.
   */
  public select(
    item: Item | null,
    source: InspectorSource,
    slotId?: string,
    container?: Container | null
  ): void {
    this.selectedItem = item;
    this.selectedSource = item ? source : 'none';
    this.selectedSlot = slotId;
    if (container !== undefined) {
      this.selectedContainer = container;
    }
  }

  /**
   * Resets selection to unselected state (showing player aggregate stats).
   */
  public clearSelection(): void {
    this.selectedItem = null;
    this.selectedSource = 'none';
    this.selectedSlot = undefined;
    this.selectedItemIds.clear();
  }

  /**
   * Switches keyboard focus to a given panel.
   */
  public setFocus(panel: FocusedPanel, index: number = 0): void {
    this.focusedPanel = panel;
    this.focusedIndex = Math.max(0, index);
  }

  /**
   * Cycles focus through panels: paperdoll -> backpack -> ground -> inspector -> paperdoll.
   */
  /** True when one more step in this direction would wrap: the last panel going
   *  forward, the first going back. */
  public atPanelEdge(forward: boolean): boolean {
    const panels: FocusedPanel[] = ['paperdoll', 'backpack', 'ground', 'inspector'];
    const curIdx = panels.indexOf(this.focusedPanel);
    return forward ? curIdx === panels.length - 1 : curIdx === 0;
  }

  public cyclePanel(forward: boolean = true): FocusedPanel {
    const panels: FocusedPanel[] = ['paperdoll', 'backpack', 'ground', 'inspector'];
    const curIdx = panels.indexOf(this.focusedPanel);
    const nextIdx = forward
      ? (curIdx + 1) % panels.length
      : (curIdx - 1 + panels.length) % panels.length;
    this.focusedPanel = panels[nextIdx];
    this.focusedIndex = 0;
    return this.focusedPanel;
  }

  /**
   * Compiles detailed breakdown of the selected item.
   */
  public getItemBreakdown(
    item: Item,
    source: InspectorSource,
    slotId?: string,
    doll?: Paperdoll
  ): ItemBreakdown {
    const isIdentified = item.identified;
    const isEnchanted = isIdentified && item.isEnchanted();
    const isCursed = isIdentified && item.isBound();

    const compatibleSlots: string[] = [];
    // An item that names its slot goes there and nowhere else (Paperdoll.canEquip);
    // only one that doesn't fits any slot taking its category.
    const ownSlot = item.slot && doll ? doll.getSlotDefinition(item.slot) : undefined;
    if (ownSlot) {
      compatibleSlots.push(ownSlot.name);
    } else if (doll) {
      compatibleSlots.push(...ItemInspector.wearableSlots(item, doll).map((def) => def.name));
    } else if (item.slot) {
      compatibleSlots.push(item.slot);
    }

    return {
      displayName: item.displayName,
      identified: isIdentified,
      category: item.category ?? 'item',
      tier: isIdentified ? item.tier : undefined,
      quality: isIdentified ? item.quality : 'normal',
      isEnchanted: Boolean(isEnchanted),
      isCursed,
      effects: isIdentified ? item.modifiers.map((m) => m.description).filter((d): d is string => Boolean(d)) : [],
      enchantmentLevel: isIdentified ? (item.enchantmentLevel ?? 0) : 0,
      slotCompatibility: compatibleSlots,
      stats: isIdentified
        ? {
            attackBonus: item.stats.attackBonus,
            defenseBonus: item.stats.defenseBonus,
            strengthBonus: item.stats.strengthBonus,
            speedBonus: item.stats.speedBonus,
          }
        : {},
      elementalAffix:
        isIdentified && item.elementalAffix
          ? {
              name: item.elementalAffix.name,
              element: item.elementalAffix.element,
              bonusDamage: item.elementalAffix.bonusDamage,
            }
          : undefined,
      weight: item.weight,
      bulk: item.bulk,
      // The guess is of the plain item: a hidden +N must not show in it.
      value: isIdentified ? (item.value ?? 0) : Math.floor(item.baseValue * 0.25),
      description: isIdentified
        ? item.description || 'No lore description available.'
        : 'An unidentified item. Its magical properties, enchantments, and curses remain shrouded in mystery until inspected or used.',
      source,
      slotId,
      isContainer: item instanceof Container,
    };
  }

  /**
   * Compares an item against what equipping it would replace: nothing, when its slot is free.
   * One that can't be equipped compares with the first thing worn in a slot of its kind.
   * Enchantment is in the stats already; modifiers add theirs (`effectiveStats`) and their other
   * effects. Null when either item is unidentified: its hidden stats would show in the difference.
   */
  public getEquipmentComparison(item: Item, player: Player): EquipmentComparison | null {
    if (!item.identified) return null;
    const doll = player.inventory.paperdoll;
    const { slot } = doll.canEquip(item, this.slotFor(item, doll));
    for (const slotDef of ItemInspector.wearableSlots(item, doll)) {
      if (!slot || slotDef.id === slot) {
        const equipped = doll.getItem(slotDef.id);
        if (equipped && equipped.id !== item.id) {
          if (!equipped.identified) return null;
          const stats = item.effectiveStats;
          const worn = equipped.effectiveStats;
          const own = effectsOf(item);
          const others = effectsOf(equipped);
          const itemAtk = stats.attackBonus ?? 0;
          const eqAtk = worn.attackBonus ?? 0;
          const itemDef = stats.defenseBonus ?? 0;
          const eqDef = worn.defenseBonus ?? 0;
          const itemSpd = stats.speedBonus ?? 0;
          const eqSpd = worn.speedBonus ?? 0;
          const itemStr = stats.strengthBonus ?? 0;
          const eqStr = worn.strengthBonus ?? 0;
          const itemWt = item.weight;
          const eqWt = equipped.weight;

          return {
            equippedItem: equipped,
            slotName: slotDef.name,
            attackDelta: itemAtk - eqAtk,
            defenseDelta: itemDef - eqDef,
            speedDelta: itemSpd - eqSpd,
            strengthDelta: itemStr - eqStr,
            weightDelta: itemWt - eqWt,
            ...roomDeltas(item, equipped),
            gains: [...[...own.keys()].filter((name) => !others.has(name)), ...takesBeyond(item, equipped)],
            loses: [...[...others].filter(([name]) => !own.has(name)).map(([, text]) => text), ...takesBeyond(equipped, item)],
          };
        }
      }
    }
    return null;
  }

  /** What would identify an item right now: a known Scroll of Identify, else the Identify
   * spell if the player knows it and can pay its mana. */
  private findIdentifySource(
    player: Player,
    engine?: GameEngine
  ): { label: string; enabled: boolean; reason?: string; dispatch: (engine: GameEngine, itemId: string) => void } | null {
    const scroll = player.inventory
      .getAllCarriedItems()
      .find((i): i is ScrollItem => i instanceof ScrollItem && i.spellId === IDENTIFY_SPELL_ID && i.identified);
    if (scroll) {
      return {
        label: 'reads a scroll',
        enabled: true,
        dispatch: (eng, itemId) =>
          eng.commandBus.dispatch({ type: 'read_scroll', payload: { itemId: scroll.id, itemTargetId: itemId } }),
      };
    }
    if (player.spellsKnown.includes(IDENTIFY_SPELL_ID)) {
      const spell = engine?.manifest?.spells?.find((s) => s.id === IDENTIFY_SPELL_ID) ?? getSpell(IDENTIFY_SPELL_ID);
      const cost = effectiveManaCost(player, { manaCost: spell?.manaCost ?? 8 });
      const overflow = engine ? getOverflowConfig(engine) : undefined;
      if (player.mana < cost && !overflow) {
        return {
          label: 'casts the spell',
          enabled: false,
          reason: `Not enough ${resolveManaTerms(engine?.manifest).name} to cast Identify (Requires ${cost} ${resolveManaTerms(engine?.manifest).unit}, have ${player.mana})`,
          dispatch: () => {},
        };
      }
      return {
        label: player.mana < cost && overflow ? `overcasts the spell (${overflow.debtName})` : 'casts the spell',
        enabled: true,
        dispatch: (eng, itemId) =>
          eng.commandBus.dispatch({
            type: 'cast_spell',
            payload: { spellId: IDENTIFY_SPELL_ID, targetX: player.x, targetY: player.y, itemTargetId: itemId },
          }),
      };
    }
    return null;
  }

  /**
   * Generates context-sensitive action buttons based on item type and location.
   */
  public getAvailableActions(engine: GameEngine): ItemInspectorActionButton[] {
    const actions: ItemInspectorActionButton[] = [];

    // Batch actions when multiple items are selected
    if (this.selectedItemIds.size > 1) {
      const selectedCount = this.selectedItemIds.size;
      actions.push({
        id: 'drop',
        label: `Drop Selected (${selectedCount}) [D]`,
        shortcut: 'D',
        enabled: true,
        execute: (eng) => {
          const itemsToDrop = eng.player.inventory.primaryPack
            .getItems()
            .filter((i) => this.selectedItemIds.has(i.id));
          for (const it of itemsToDrop) {
            eng.commandBus.dispatch({ type: 'drop_item', payload: { item: it, source: 'pack' } });
          }
          this.clearMultiSelect();
          this.clearSelection();
        },
      });

      if (this.selectedContainer) {
        actions.push({
          id: 'put',
          label: `Move Selected (${selectedCount}) [P]`,
          shortcut: 'P',
          enabled: true,
          execute: (eng) => {
            if (this.selectedContainer) {
              const itemsToMove = eng.player.inventory.primaryPack
                .getItems()
                .filter((i) => this.selectedItemIds.has(i.id));
              for (const it of itemsToMove) {
                eng.commandBus.dispatch({
                  type: 'store_container',
                  payload: { container: this.selectedContainer, item: it },
                });
              }
              this.clearMultiSelect();
              this.clearSelection();
            }
          },
        });
      }

      return actions;
    }

    if (!this.selectedItem) return actions;

    const player = engine.player;
    const item = this.selectedItem;
    const source = this.selectedSource;
    const slotId = this.selectedSlot;

    // Identify an unidentified carried item in place: a known Scroll of Identify first,
    // else the Identify spell. Both target this exact item (itemTargetId).
    if (!item.identified && (source === 'paperdoll' || source === 'backpack' || source === 'container')) {
      const identifySource = this.findIdentifySource(player, engine);
      actions.push({
        id: 'identify',
        label: identifySource ? `Identify (Y) — ${identifySource.label}` : 'Identify (Y)',
        shortcut: 'Y',
        enabled: identifySource?.enabled ?? false,
        reason: identifySource?.reason ?? (identifySource ? undefined : 'Needs a Scroll of Identify or the Identify spell'),
        execute: (eng) => {
          if (identifySource?.enabled) {
            identifySource.dispatch(eng, item.id);
            this.clearSelection();
          }
        },
      });
    }

    // 1. Paperdoll item actions
    if (source === 'paperdoll' && slotId) {
      if (item instanceof Container) {
        actions.push({
          id: 'peek',
          label: 'Open Container (Enter)',
          shortcut: 'Enter',
          enabled: true,
          execute: () => {
            this.peek(item);
          },
        });
      }

      // The worn pack never comes off (it holds everything else), nor does a cursed item.
      const canTakeOff = player.inventory.canTakeOff(slotId as EquipmentSlot);
      actions.push({
        id: 'unequip',
        label: 'Unequip (E)',
        shortcut: 'E',
        enabled: canTakeOff.allowed,
        reason: canTakeOff.reason,
        execute: (eng) => {
          eng.commandBus.dispatch({ type: 'unequip_item', payload: { slot: slotId } });
          this.clearSelection();
        },
      }, {
        id: 'drop',
        label: 'Drop (D)',
        shortcut: 'D',
        enabled: canTakeOff.allowed,
        reason: canTakeOff.reason,
        execute: (eng) => {
          eng.commandBus.dispatch({
            type: 'drop_item',
            payload: { item, source: 'paperdoll', slot: slotId as EquipmentSlot },
          });
          this.clearSelection();
        },
      });
      return actions;
    }

    // 2. Backpack item actions
    if (source === 'backpack') {
      if (item instanceof Container) {
        actions.push({
          id: 'peek',
          label: 'Open Container (Enter)',
          shortcut: 'Enter',
          enabled: true,
          execute: () => {
            this.peek(item);
          },
        });
      }

      // Check if equippable
      // Offer Equip for anything some slot accepts (disabled, with the reason, when it
      // can't go on right now); never for a scroll or a potion.
      const canEquipResult = player.inventory.paperdoll.canEquip(item, this.slotFor(item, player.inventory.paperdoll));
      const isEquippable = ItemInspector.wearableSlots(item, player.inventory.paperdoll).length > 0;
      if (isEquippable) {
        actions.push({
          id: 'equip',
          label: 'Equip (E)',
          shortcut: 'E',
          enabled: canEquipResult.allowed,
          reason: canEquipResult.reason,
          execute: (eng) => {
            eng.commandBus.dispatch(this.equipCommand(item, eng));
            this.clearSelection();
          },
        });
      }

      // Check if consumable
      if (item instanceof PotionItem) {
        actions.push({
          id: 'use',
          label: 'Drink (U)',
          shortcut: 'U',
          enabled: true,
          execute: (eng) => {
            eng.commandBus.dispatch({ type: 'drink_potion', payload: { itemId: item.id } });
            this.clearSelection();
          },
        });
      } else if (item instanceof ScrollItem) {
        actions.push({
          id: 'use',
          label: 'Read (U)',
          shortcut: 'U',
          enabled: true,
          execute: (eng) => {
            eng.commandBus.dispatch({ type: 'read_scroll', payload: { itemId: item.id } });
            this.clearSelection();
          },
        });
      } else if (item instanceof WandItem) {
        actions.push({
          id: 'use',
          label: 'Zap (U)',
          shortcut: 'U',
          enabled: item.canZap(),
          reason: item.canZap() ? undefined : 'No charges remaining.',
          execute: (eng) => {
            if (this.onZapWand) this.onZapWand(item);
            else eng.commandBus.dispatch({ type: 'zap_wand', payload: { itemId: item.id } });
            this.clearSelection();
          },
        });
      } else if (item instanceof RuneOfReturnItem) {
        actions.push({
          id: 'use',
          label: `Channel (${item.charges}/${item.maxCharges}) [T]`,
          shortcut: 'T',
          enabled: item.charges > 0,
          reason: item.charges <= 0 ? `No charges remaining (refill freely at ${resolveBranding(engine.manifest).runeSmithName} in town).` : undefined,
          execute: (eng) => {
            eng.handlePlayerAction(new ChannelRuneOfReturnAction(eng.player));
            this.clearSelection();
          },
        }, {
          id: 'use',
          label: 'Mastery Tree [M]',
          shortcut: 'M',
          enabled: true,
          execute: () => {
            if (typeof window !== 'undefined') {
              window.dispatchEvent(new CustomEvent('open_rune_of_return_tree'));
            }
          },
        });
      }

      // Store in ground container if open
      if (this.selectedContainer) {
        const canStore = this.selectedContainer.canContain(item);
        actions.push({
          id: 'put',
          label: 'Put in Chest (P)',
          shortcut: 'P',
          enabled: canStore.allowed,
          reason: canStore.reason,
          execute: (eng) => {
            if (this.selectedContainer) {
              eng.commandBus.dispatch({
                type: 'store_container',
                payload: { container: this.selectedContainer, item },
              });
              this.clearSelection();
            }
          },
        });
      }

      // Drop
      actions.push({
        id: 'drop',
        label: 'Drop (D)',
        shortcut: 'D',
        enabled: true,
        execute: (eng) => {
          // A stack asks how many first (the controller opens the prompt).
          if (item.quantity > 1 && this.onDropStack) {
            this.onDropStack(item);
            return;
          }
          eng.commandBus.dispatch({ type: 'drop_item', payload: { item, source: 'pack' } });
          this.clearSelection();
        },
      });

      return actions;
    }

    // 3. Ground item actions
    if (source === 'ground') {
      if (item instanceof Container) {
        actions.push({
          id: 'peek',
          label: 'Open Chest (Enter)',
          shortcut: 'Enter',
          enabled: true,
          execute: () => {
            this.peek(item);
          },
        });
      }

      actions.push({
        id: 'take',
        label: 'Pick Up (T)',
        shortcut: 'T',
        enabled: true,
        execute: (eng) => {
          eng.commandBus.dispatch({ type: 'pickup_item', payload: { itemId: item.id } });
          this.clearSelection();
        },
      });
      return actions;
    }

    // 4. The companion's pack: take it back
    if (source === 'companion') {
      actions.push({
        id: 'take',
        label: 'Take back (T)',
        shortcut: 'T',
        enabled: true,
        execute: (eng) => {
          eng.commandBus.dispatch({ type: 'transfer_from_companion', payload: { itemId: item.id } });
          this.clearSelection();
        },
      });
      return actions;
    }

    // 5. Ground container item actions
    if (source === 'container' && this.selectedContainer) {
      actions.push({
        id: 'take',
        label: 'Take Item (T)',
        shortcut: 'T',
        enabled: true,
        execute: (eng) => {
          if (this.selectedContainer) {
            eng.commandBus.dispatch({
              type: 'loot_container',
              payload: { container: this.selectedContainer, item },
            });
            this.clearSelection();
          }
        },
      });
      return actions;
    }

    return actions;
  }

  /**
   * Executes the default/primary action for the currently selected item.
   */
  public executePrimaryAction(engine: GameEngine): boolean {
    const actions = this.getAvailableActions(engine);
    const primary = actions.find((a) => a.enabled);
    if (primary) {
      primary.execute(engine);
      return true;
    }
    return false;
  }
}
