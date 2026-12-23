import {
  ChannelRuneOfReturnAction,
  Container,
  type ContainerSortMode,
  type EquipmentSlot,
  type GameEngine,
  getMaxCarryWeight,
  type Item,
  PotionItem,
  RuneOfReturnItem,
  ScrollItem,
  WandItem,
} from '../../engine';
import { ItemInspector, type InspectorSource } from './itemInspector';
import { type BackpackFilter, type DisplayItemGroup, groupItemsForDisplay, matchesFilter } from './itemGroups';
import { column3Options, packOptions, slotOptions, type MenuHost } from './inventoryMenus';
import { arrowStep, splitAmountAfterKey, stepFocusIndex } from './inventoryNav';
import type { ContainerNavEntry, ContextMenuState, DragState, ItemPanel, ItemSource, SplitState } from './inventoryTypes';


/**
 * The inventory's state and rules, without any drawing: what is selected and focused,
 * which container is open, what a click, a drop, a key or a context-menu choice does.
 * InventoryTab (inventoryTab.ts) draws it as DOM and forwards events here. Every change
 * to the game goes through `engine.commandBus` (or `handlePlayerAction` for channeling
 * the Rune of Return), exactly as the canvas inventory did.
 */

export const SORT_MODES: ContainerSortMode[] = ['category', 'value', 'tier', 'weight', 'bulk', 'name'];

export class InventoryController {
  public engine?: GameEngine;
  public readonly inspector = new ItemInspector();

  public containerNavStack: ContainerNavEntry[] = [];
  public selectedGroundContainer: Container | null = null;
  public selectedPackContainer: Container | null = null;
  public backpackFilter: BackpackFilter = 'all';
  public column3View: 'ground' | 'companion' = 'ground';
  public sortModeIndex = 0;
  public splitDialog: SplitState | null = null;
  public contextMenu: ContextMenuState | null = null;
  public drag: DragState | null = null;
  /** Columns each item grid laid out with last render, so Up/Down step a row. */
  public gridColumns: Record<'backpack' | 'ground', number> = { backpack: 1, ground: 1 };

  /** After any change worth redrawing. */
  public onChange?: () => void;
  /** Closes the whole menu (channeling the Rune of Return leaves the inventory). */
  public onDismiss?: () => void;
  /** Opens the aiming reticle for a wand; true when it took the Zap. Without it, or on false, the wand zaps untargeted. */
  public onAimWand?: (wand: WandItem) => boolean;

  /** What the context-menu builders (inventoryMenus.ts) read and call. */
  private readonly menuHost: MenuHost = {
    engine: () => this.engine,
    inspector: this.inspector,
    activeContainer: () => this.activeContainer,
    column3Source: () => this.column3Source(),
    slotsFor: (item) => this.slotsFor(item),
    dispatch: (cmd) => this.dispatch(cmd),
    zapWand: (wand) => this.zapWand(wand),
    takeFromColumn3: (item) => this.takeFromColumn3(item),
    pushContainer: (container, source) => this.pushContainer(container, source),
    openSplitDialog: (item) => this.openSplitDialog(item),
    openDropDialog: (item) => this.openDropDialog(item),
  };

  constructor() {
    // The inspector's "Open" actions open the container here, in the third column.
    this.inspector.onPeek = (container) => this.pushContainer(container, this.sourceOf(container));
    // A stack asks how many to drop; the inspector's Drop button hands it over.
    this.inspector.onDropStack = (item) => this.openDropDialog(item);
    this.inspector.onZapWand = (wand) => this.zapWand(wand);
  }

  // ---- Opening and closing -----------------------------------------------------------

  public open(engine: GameEngine): void {
    this.engine = engine;
    this.reset();
    this.inspector.setFocus('paperdoll', 0);
    const swept = this.sweepCoins(engine);
    if (swept) engine.log(`Auto-consolidated ${swept}.`);
  }

  /** Forgets selection, open containers, menus and drags. */
  public reset(): void {
    this.inspector.clearSelection();
    this.inspector.aimedSlot = undefined;
    this.containerNavStack = [];
    this.selectedGroundContainer = null;
    this.selectedPackContainer = null;
    this.splitDialog = null;
    this.contextMenu = null;
    this.drag = null;
  }

  /** Puts keyboard focus on the last panel (the item inspector), for Shift+Tab entry. */
  public focusLastPanel(): void {
    this.inspector.setFocus('inspector', 0);
  }

  private changed(): void {
    this.onChange?.();
  }

  // ---- Containers ----------------------------------------------------------------------

  public get activeContainer(): Container | null {
    if (this.containerNavStack.length > 0) return this.containerNavStack.at(-1)!.container;
    return this.selectedPackContainer || this.selectedGroundContainer;
  }

  /** Where a container the hero can reach sits: carried, worn, or on the ground. */
  private sourceOf(container: Container): ContainerNavEntry['source'] {
    const inv = this.engine?.player.inventory;
    if (inv?.primaryPack.getItems().some((i) => i.id === container.id)) return 'backpack';
    if (inv?.paperdoll.getAllEquipped().some((e) => e.item.id === container.id)) return 'paperdoll';
    return 'ground';
  }

  public pushContainer(container: Container, source: ContainerNavEntry['source'], title?: string): void {
    this.containerNavStack.push({ container, source, title: title ?? container.displayName });
    this.selectedGroundContainer = source === 'ground' ? container : null;
    this.selectedPackContainer = source === 'backpack' ? container : null;
    if (!container.wasOpened) {
      this.engine?.commandBus.dispatch({ type: 'open_container', payload: { container } });
    }
    this.column3View = 'ground';
    this.inspector.clearSelection();
    this.inspector.setFocus('ground', 0);
  }

  private settleOnTop(): void {
    const top = this.containerNavStack.at(-1);
    this.selectedGroundContainer = top?.source === 'ground' ? top.container : null;
    this.selectedPackContainer = top?.source === 'backpack' ? top.container : null;
    this.inspector.clearSelection();
  }

  /** Steps back out of the open container. False when none is open. */
  public popContainer(): boolean {
    if (this.containerNavStack.length === 0) {
      if (!this.selectedGroundContainer && !this.selectedPackContainer) return false;
      this.selectedGroundContainer = null;
      this.selectedPackContainer = null;
      this.inspector.clearSelection();
      return true;
    }
    this.containerNavStack.pop();
    this.settleOnTop();
    return true;
  }

  /** A breadcrumb: back to the container at `targetIndex`, or out of all of them (-1). */
  public popContainerTo(targetIndex: number): void {
    this.containerNavStack = targetIndex < 0 ? [] : this.containerNavStack.slice(0, targetIndex + 1);
    this.settleOnTop();
    this.changed();
  }

  /**
   * Drops open containers that are no longer within reach (picked up, dropped, emptied
   * into the pack). A container on the ground counts while it is on the hero's tile or
   * next to it, which is where a double-click on the map can open one.
   */
  public pruneContainers(): void {
    const engine = this.engine;
    if (!engine) return;
    const p = engine.player;
    const near: Item[] = [];
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) near.push(...engine.map.getItemsAt(p.x + dx, p.y + dy));
    for (let i = this.containerNavStack.length - 1; i >= 0; i--) {
      const entry = this.containerNavStack[i];
      const id = entry.container.id;
      const exists =
        entry.source === 'paperdoll'
          ? p.inventory.paperdoll.getAllEquipped().some((e) => e.item.id === id)
          : entry.source === 'backpack'
            ? p.inventory.primaryPack.getItems().some((it) => it.id === id)
            : near.some((it) => it.id === id) || (i > 0 && this.containerNavStack[i - 1].container.getItems().some((it) => it.id === id));
      if (!exists) this.containerNavStack.splice(i, 1);
    }
    if (this.containerNavStack.length === 0) {
      this.selectedGroundContainer = null;
      this.selectedPackContainer = null;
    }
  }

  // ---- What each panel shows -------------------------------------------------------------

  /** The backpack's items under the current filter. */
  public packItems(): Item[] {
    const items = this.engine?.player.inventory.primaryPack.getItems() ?? [];
    return items.filter((i) => matchesFilter(i, this.backpackFilter));
  }

  /** What the third column lists: the companion's pack, the open container, or the ground. */
  public column3Source(): 'companion' | 'container' | 'ground' {
    if (this.column3View === 'companion' && this.engine?.companion) return 'companion';
    return this.activeContainer ? 'container' : 'ground';
  }

  public column3Items(): readonly Item[] {
    const engine = this.engine;
    if (!engine) return [];
    switch (this.column3Source()) {
      case 'companion':
        return engine.companion?.inventory.primaryPack.getItems() ?? [];
      case 'container':
        return this.activeContainer?.getItems() ?? [];
      default:
        return engine.map.getItemsAt(engine.player.x, engine.player.y);
    }
  }

  public groups(panel: 'backpack' | 'ground'): DisplayItemGroup[] {
    return groupItemsForDisplay(panel === 'backpack' ? this.packItems() : this.column3Items());
  }

  /** The paperdoll slots an item would go in; highlighted while it is selected or dragged. */
  public slotsFor(item: Item | null | undefined): string[] {
    if (!item || !this.engine) return [];
    return ItemInspector.wearableSlots(item, this.engine.player.inventory.paperdoll).map((def) => def.id);
  }

  private inspectorSourceFor(panel: 'backpack' | 'ground'): InspectorSource {
    if (panel === 'backpack') return 'backpack';
    const source = this.column3Source();
    return source === 'companion' ? 'companion' : source;
  }

  // ---- Selecting -------------------------------------------------------------------------

  public selectSlot(index: number): void {
    const engine = this.engine;
    if (!engine) return;
    const slots = engine.player.inventory.paperdoll.getSlotDefinitions();
    const slot = slots[index];
    if (!slot) return;
    this.inspector.clearMultiSelect();
    this.inspector.setFocus('paperdoll', index);
    this.inspector.aimedSlot = slot.id;
    const item = engine.player.inventory.paperdoll.getItem(slot.id);
    if (item) this.inspector.select(item, 'paperdoll', slot.id);
    else this.inspector.clearSelection();
    this.changed();
  }

  /** A click on a cell; with Shift/Ctrl/Cmd in the backpack it toggles a multi-selection. */
  public selectCell(panel: 'backpack' | 'ground', index: number, multi = false): void {
    const group = this.groups(panel)[index];
    if (!group) return;
    if (multi && panel === 'backpack') {
      this.inspector.toggleMultiSelect(group.leadItem);
    } else {
      this.inspector.clearMultiSelect();
      this.inspector.setFocus(panel, index);
      this.inspector.select(group.leadItem, this.inspectorSourceFor(panel), undefined, this.activeContainer);
    }
    this.changed();
  }

  public clearSelection(): void {
    if (!this.inspector.selectedItem && this.inspector.selectedItemIds.size === 0) return;
    this.inspector.clearSelection();
    this.changed();
  }

  // ---- Acting on items ------------------------------------------------------------------

  private dispatch(cmd: Parameters<GameEngine['commandBus']['dispatch']>[0]): { success: boolean; message?: string } {
    return this.engine ? this.engine.commandBus.dispatch(cmd) : { success: false };
  }

  /** Equips an item in the slot it was dropped on, or the one the player selected for it. */
  private equip(item: Item, droppedOn?: string): void {
    this.dispatch(this.inspector.equipCommand(item, this.engine, droppedOn));
  }

  /** Zaps a wand: aimed through the reticle when presentation offers one, else as the engine resolves it. */
  private zapWand(wand: WandItem): void {
    if (this.onAimWand?.(wand)) return;
    this.dispatch({ type: 'zap_wand', payload: { itemId: wand.id } });
  }

  /** Uses or equips a carried item: drink, read, zap, open, else equip. */
  private useOrEquip(item: Item): void {
    if (item instanceof Container) {
      this.pushContainer(item, 'backpack');
      return;
    }
    if (item instanceof PotionItem) this.dispatch({ type: 'drink_potion', payload: { itemId: item.id } });
    else if (item instanceof ScrollItem) this.dispatch({ type: 'read_scroll', payload: { itemId: item.id } });
    else if (item instanceof WandItem) this.zapWand(item);
    else this.equip(item);
    this.inspector.clearSelection();
  }

  /** Takes an item, a container too, from wherever the third column shows. */
  private takeFromColumn3(item: Item): void {
    const source = this.column3Source();
    if (source === 'companion') {
      this.dispatch({ type: 'transfer_from_companion', payload: { itemId: item.id } });
    } else if (source === 'container' && this.activeContainer) {
      this.dispatch({ type: 'loot_container', payload: { container: this.activeContainer, item } });
    } else {
      this.dispatch({ type: 'pickup_item', payload: { itemId: item.id } });
    }
    this.inspector.clearSelection();
  }

  /** T with nothing to take selected: the one thing in the third column, or a word on what to do. */
  private takeOnlyItem(engine: GameEngine): void {
    const [first, another] = this.groups('ground');
    if (first && !another) this.takeFromColumn3(first.leadItem);
    else engine.log(first ? 'Select what to take first.' : 'There is nothing here to take.');
  }

  /** A double-click: the item's one primary action. A container opens, unless a companion carries it. */
  public activateCell(panel: 'backpack' | 'ground', index: number): void {
    const group = this.groups(panel)[index];
    if (!group) return;
    if (panel === 'backpack') this.useOrEquip(group.leadItem);
    else if (group.leadItem instanceof Container && this.column3Source() !== 'companion') this.pushContainer(group.leadItem, 'ground');
    else this.takeFromColumn3(group.leadItem);
    this.changed();
  }

  /** A double-click on a worn item takes it off. */
  public activateSlot(index: number): void {
    const slot = this.engine?.player.inventory.paperdoll.getSlotDefinitions()[index];
    if (!slot || !this.engine?.player.inventory.paperdoll.getItem(slot.id)) return;
    this.dispatch({ type: 'unequip_item', payload: { slot: slot.id } });
    this.inspector.clearSelection();
    this.changed();
  }

  public runInspectorAction(index: number): void {
    const engine = this.engine;
    if (!engine) return;
    const action = this.inspector.getAvailableActions(engine)[index];
    if (action?.enabled) {
      action.execute(engine);
      this.changed();
    }
  }

  // ---- Context menu ------------------------------------------------------------------------

  /** Right-click on a cell or a worn slot. */
  public openContextMenu(target: { panel: 'backpack' | 'ground'; index: number } | { slotIndex: number }, x: number, y: number): void {
    const engine = this.engine;
    if (!engine) return;
    if ('slotIndex' in target) {
      const slot = engine.player.inventory.paperdoll.getSlotDefinitions()[target.slotIndex];
      const item = slot ? engine.player.inventory.paperdoll.getItem(slot.id) : null;
      if (!slot || !item) return;
      this.contextMenu = { item, source: 'paperdoll', options: slotOptions(this.menuHost, item, slot.id), x, y };
    } else {
      const group = this.groups(target.panel)[target.index];
      if (!group) return;
      const item = group.leadItem;
      this.contextMenu =
        target.panel === 'backpack'
          ? { item, source: 'backpack', options: packOptions(this.menuHost, item), x, y }
          : { item, source: this.column3Source(), options: column3Options(this.menuHost, item), x, y };
    }
    this.changed();
  }

  public runContextOption(index: number): void {
    const option = this.contextMenu?.options[index];
    this.contextMenu = null;
    option?.run();
    this.changed();
  }

  public closeContextMenu(): void {
    if (!this.contextMenu) return;
    this.contextMenu = null;
    this.changed();
  }

  // ---- Drag and drop -----------------------------------------------------------------------

  public startDrag(target: { panel: 'backpack' | 'ground'; index: number } | { slotIndex: number }): DragState | null {
    const engine = this.engine;
    if (!engine) return null;
    if ('slotIndex' in target) {
      const slot = engine.player.inventory.paperdoll.getSlotDefinitions()[target.slotIndex];
      const item = slot ? engine.player.inventory.paperdoll.getItem(slot.id) : null;
      this.drag = slot && item ? { item, source: 'paperdoll', slotId: slot.id } : null;
    } else {
      const group = this.groups(target.panel)[target.index];
      const source: ItemSource = target.panel === 'backpack' ? 'backpack' : this.column3Source();
      this.drag = group ? { item: group.leadItem, source } : null;
    }
    return this.drag;
  }

  /**
   * A drop on a panel: on the paperdoll equips, in the slot it landed on (`onSlot`); on the backpack takes off, picks up,
   * loots or takes back; on the third column drops, stores or gives.
   */
  public dropOn(target: ItemPanel, onSlot?: string): void {
    const drag = this.drag;
    this.drag = null;
    if (!drag) return;
    const { item, source, slotId } = drag;
    if (target === 'paperdoll') {
      if (source !== 'paperdoll') this.equip(item, onSlot);
    } else if (target === 'backpack') {
      if (source === 'paperdoll' && slotId) this.dispatch({ type: 'unequip_item', payload: { slot: slotId as EquipmentSlot } });
      else if (source === 'ground') this.dispatch({ type: 'pickup_item', payload: { itemId: item.id } });
      else if (source === 'container' && this.activeContainer) this.dispatch({ type: 'loot_container', payload: { container: this.activeContainer, item } });
      else if (source === 'companion') this.dispatch({ type: 'transfer_from_companion', payload: { itemId: item.id } });
    } else {
      const column = this.column3Source();
      if (column === 'companion') {
        if (source === 'backpack') this.dispatch({ type: 'transfer_to_companion', payload: { itemId: item.id } });
      } else if (column === 'container' && this.activeContainer) {
        if (source === 'backpack') this.dispatch({ type: 'store_container', payload: { container: this.activeContainer, item } });
      } else if (source === 'backpack') {
        if (item.quantity > 1) {
          this.openDropDialog(item);
          return;
        }
        this.dispatch({ type: 'drop_item', payload: { item, source: 'pack' } });
      } else if (source === 'paperdoll' && slotId) {
        this.dispatch({ type: 'drop_item', payload: { item, source: 'paperdoll', slot: slotId as EquipmentSlot } });
      }
    }
    this.inspector.clearSelection();
    this.changed();
  }

  public endDrag(): void {
    this.drag = null;
  }

  // ---- Split stack -------------------------------------------------------------------------

  public openSplitDialog(item: Item): void {
    if (item.quantity <= 1) return;
    this.splitDialog = { item, maxQuantity: item.quantity, amount: Math.floor(item.quantity / 2) || 1 };
    this.changed();
  }

  /**
   * Asks how many of a stack to drop; the most is the default, so Enter drops it. Only a stack in
   * the pack can go whole: `leaveOne` for one that lies elsewhere.
   */
  public openDropDialog(item: Item, leaveOne = false): void {
    if (item.quantity <= 1) return;
    this.splitDialog = { item, maxQuantity: item.quantity, amount: item.quantity - (leaveOne ? 1 : 0), mode: 'drop', leaveOne };
    this.changed();
  }

  /** The most the open dialog's amount may reach: a split leaves one behind, a drop may take all. */
  public splitMax(sd: SplitState): number {
    return sd.mode === 'drop' && !sd.leaveOne ? sd.maxQuantity : sd.maxQuantity - 1;
  }

  public adjustSplit(delta: number): void {
    const sd = this.splitDialog;
    if (!sd) return;
    sd.amount = Math.max(1, Math.min(this.splitMax(sd), sd.amount + delta));
    this.changed();
  }

  public confirmSplit(): void {
    const sd = this.splitDialog;
    if (!sd) return;
    if (sd.mode === 'drop') {
      this.confirmDrop(sd);
    } else {
      this.dispatch({ type: 'split_stack', payload: { item: sd.item, amount: sd.amount } });
    }
    this.closeSplitDialog();
  }

  /** Drops the chosen count: the whole stack as it is, else a pile split off it. */
  private confirmDrop(sd: SplitState): void {
    let pile: Item | undefined = sd.item;
    if (sd.amount < sd.item.quantity) {
      const split = this.dispatch({ type: 'split_stack', payload: { item: sd.item, amount: sd.amount } }) as {
        success: boolean;
        data?: { splitItem?: Item };
      };
      pile = split.success ? split.data?.splitItem : undefined;
    }
    if (pile) this.dispatch({ type: 'drop_item', payload: { item: pile, source: 'pack' } });
    this.inspector.clearSelection();
  }

  public closeSplitDialog(): void {
    this.splitDialog = null;
    this.changed();
  }

  // ---- Panel tools -------------------------------------------------------------------------

  public setFilter(filter: BackpackFilter): void {
    this.backpackFilter = filter;
    if (this.inspector.focusedPanel === 'backpack') this.inspector.focusedIndex = 0;
    this.changed();
  }

  /** O: sorts the pack by the next mode (category, value, tier, weight, bulk, name). */
  public sortNext(): void {
    this.sortModeIndex = (this.sortModeIndex + 1) % SORT_MODES.length;
    this.dispatch({ type: 'sort_pack', payload: { mode: SORT_MODES[this.sortModeIndex] } });
    this.changed();
  }

  public get sortMode(): ContainerSortMode {
    return SORT_MODES[this.sortModeIndex % SORT_MODES.length];
  }

  /** Moves loose coins from the pack into the purse, then a money-belt; says what went where, if any did. */
  private sweepCoins(engine: GameEngine): string | null {
    const res = engine.commandBus.dispatch({ type: 'consolidate_coins' }).data as { count: number; into: string } | undefined;
    return res?.count ? `${res.count} coin stack${res.count > 1 ? 's' : ''} into ${res.into}` : null;
  }

  /** C: moves loose coins out of the pack. */
  public consolidateCoins(): void {
    const engine = this.engine;
    if (!engine) return;
    const swept = this.sweepCoins(engine);
    engine.log(swept ? `Consolidated ${swept}.` : 'No loose coins in backpack to consolidate.');
    this.changed();
  }

  /** Takes everything the third column shows. */
  public takeAll(): void {
    const source = this.column3Source();
    if (source === 'companion') {
      for (const item of this.column3Items()) this.dispatch({ type: 'transfer_from_companion', payload: { itemId: item.id } });
    } else if (source === 'container' && this.activeContainer) {
      this.dispatch({ type: 'loot_all_container', payload: { container: this.activeContainer } });
    } else {
      this.dispatch({ type: 'quick_loot' });
    }
    this.inspector.clearSelection();
    this.changed();
  }

  public setColumn3View(view: 'ground' | 'companion'): void {
    if (view === 'companion' && !this.engine?.companion) return;
    this.column3View = view;
    this.inspector.clearSelection();
    this.inspector.setFocus('ground', 0);
    this.changed();
  }

  // ---- Keys --------------------------------------------------------------------------------

  /** Selects what the focused panel's cursor is on (or clears the selection). */
  private selectFocused(): void {
    const engine = this.engine;
    if (!engine) return;
    const panel = this.inspector.focusedPanel;
    const index = this.inspector.focusedIndex;
    if (panel === 'paperdoll') {
      const slot = engine.player.inventory.paperdoll.getSlotDefinitions()[index];
      const item = slot ? engine.player.inventory.paperdoll.getItem(slot.id) : null;
      this.inspector.aimedSlot = slot?.id;
      if (slot && item) this.inspector.select(item, 'paperdoll', slot.id);
      else this.inspector.clearSelection();
    } else if (panel === 'backpack' || panel === 'ground') {
      const group = this.groups(panel)[index];
      if (group) this.inspector.select(group.leadItem, this.inspectorSourceFor(panel), undefined, this.activeContainer);
      else this.inspector.clearSelection();
    }
  }

  /** How many cursor positions the focused panel has. */
  /**
   * After a key acts on the selected item (E, D), select whatever the focus ring now sits
   * on, stepping back onto the last cell if the item left the end: the ring and the
   * selection stay one thing, and the key works again on the next item.
   */
  private reselectFocused(): void {
    const count = this.focusCount();
    if (count > 0) this.inspector.focusedIndex = Math.min(this.inspector.focusedIndex, count - 1);
    this.selectFocused();
  }

  private focusCount(): number {
    const panel = this.inspector.focusedPanel;
    if (panel === 'paperdoll') return this.engine?.player.inventory.paperdoll.getSlotDefinitions().length ?? 0;
    if (panel === 'backpack' || panel === 'ground') return this.groups(panel).length;
    return 0;
  }

  /**
   * The inventory's keys. Returns false for keys it leaves to the menu: Escape when there
   * is nothing to back out of (the menu closes), Tab past the last panel or before the
   * first (the menu moves to the next tab), the inventory's own key, and anything unused.
   */
  public handleKeyDown(e: KeyboardEvent): boolean {
    const engine = this.engine;
    if (!engine) return false;
    const code = e.code;
    const done = (): boolean => {
      e.preventDefault?.();
      this.changed();
      return true;
    };

    // The split dialog and the context menu are on top: they take their keys first.
    if (this.splitDialog) {
      if (code === 'Escape') {
        this.splitDialog = null;
      } else if (code === 'Enter' || code === 'NumpadEnter') {
        this.confirmSplit();
        return true;
      } else {
        this.splitDialog.amount = splitAmountAfterKey(code, this.splitDialog.amount, this.splitMax(this.splitDialog));
      }
      return done();
    }
    if (this.contextMenu && code === 'Escape') {
      this.contextMenu = null;
      return done();
    }

    // Escape backs out, one step at a time: the companion view, a selection, an open
    // container. With nothing left, the menu closes.
    if (code === 'Escape' || code === 'Backspace') {
      if (code === 'Escape' && this.column3View === 'companion') {
        this.column3View = 'ground';
        this.inspector.clearSelection();
        return done();
      }
      if (code === 'Escape' && (this.inspector.selectedItem || this.inspector.selectedItemIds.size > 0)) {
        this.inspector.clearSelection();
        return done();
      }
      if (this.popContainer()) return done();
      return false;
    }

    // Tab steps through the four panels; past the last (or before the first) the menu
    // moves on to the next tab.
    if (code === 'Tab') {
      const forward = !e.shiftKey;
      if (this.inspector.atPanelEdge(forward)) return false;
      this.inspector.cyclePanel(forward);
      this.selectFocused();
      return done();
    }

    // Arrows move inside the focused panel: one slot in the paperdoll list, one cell or
    // one row in the grids. A row step off the grid's edge stays put.
    const arrow = arrowStep(code);
    if (arrow !== undefined) {
      const panel = this.inspector.focusedPanel;
      const count = this.focusCount();
      if (panel === 'inspector' || count === 0) return done();
      const rowStep = panel === 'backpack' || panel === 'ground' ? this.gridColumns[panel] : 1;
      this.inspector.focusedIndex = stepFocusIndex(this.inspector.focusedIndex, arrow, count, rowStep);
      this.selectFocused();
      return done();
    }

    // Enter / Space: open a container, else the selected item's first available action.
    if (code === 'Enter' || code === 'NumpadEnter' || code === 'Space') {
      const panel = this.inspector.focusedPanel;
      const index = this.inspector.focusedIndex;
      const selected = this.inspector.selectedItem;
      if (panel === 'paperdoll' && selected instanceof Container) {
        this.pushContainer(selected, 'paperdoll');
        return done();
      }
      if (panel === 'backpack' || panel === 'ground') {
        const lead = this.groups(panel)[index]?.leadItem;
        if (lead instanceof Container) {
          this.pushContainer(lead, panel === 'backpack' ? 'backpack' : 'ground');
          return done();
        }
        if (panel === 'ground' && this.column3Source() === 'companion' && lead) {
          this.takeFromColumn3(lead);
          return done();
        }
      }
      this.inspector.executePrimaryAction(engine);
      return done();
    }

    const selected = this.inspector.selectedItem;
    const source = this.inspector.selectedSource;

    // E and T always answer here, if only with what to select first: E opened the Character tab
    // instead (AI playtest round 12). Every other letter claims its key only when it acts, so with
    // nothing to act on P (also the Pacts key) falls through to the menu and switches tabs.
    switch (code) {
      case 'KeyE': {
        // Equip from the pack, take off from the paperdoll.
        if (source === 'paperdoll' && this.inspector.selectedSlot) {
          this.dispatch({ type: 'unequip_item', payload: { slot: this.inspector.selectedSlot } });
          this.reselectFocused();
        } else if (source === 'backpack' && selected) {
          this.equip(selected);
          this.reselectFocused();
        } else {
          engine.log(selected ? `Take the ${selected.displayName} (T) before you equip it.` : 'Select something in your pack to equip, or something worn to take off.');
        }
        return done();
      }
      case 'KeyU': {
        if (selected instanceof RuneOfReturnItem) {
          this.channelRune();
          return true;
        }
        if (!(selected instanceof PotionItem || selected instanceof ScrollItem || selected instanceof WandItem)) return false;
        this.useOrEquip(selected);
        return done();
      }
      case 'KeyY': {
        const identify = this.inspector.getAvailableActions(engine).find((a) => a.id === 'identify');
        if (identify?.enabled) identify.execute(engine);
        else if (identify) engine.log(identify.reason ?? 'You cannot identify that right now.');
        else engine.log('Select an unidentified item you are carrying to identify it.');
        return done();
      }
      case 'KeyM': {
        if (!(selected instanceof RuneOfReturnItem)) return false;
        if (typeof window !== 'undefined') window.dispatchEvent(new CustomEvent('open_rune_of_return_tree'));
        return true;
      }
      case 'KeyD': {
        if (!selected) return false;
        const worn = source === 'paperdoll';
        // Of a stack in a chest or the companion's pack, D drops a part; the whole, like a single
        // item or anything on the ground, is refused with the reason in the log.
        if (!worn && source !== 'ground' && selected.quantity > 1) {
          this.openDropDialog(selected, source !== 'backpack');
          return true;
        }
        this.dispatch({
          type: 'drop_item',
          payload: { item: selected, source: worn ? 'paperdoll' : 'pack', slot: worn ? this.inspector.selectedSlot : undefined },
        });
        this.reselectFocused();
        return done();
      }
      case 'KeyJ': {
        // Junk: any shop's Sell list sells every marked item at once, and auto-pickup leaves it.
        if (!selected || source !== 'backpack' || selected.category === 'currency') return false;
        this.dispatch({ type: 'mark_junk', payload: { itemId: selected.id } });
        this.reselectFocused();
        return done();
      }
      case 'KeyT': {
        if (selected && (source === 'ground' || source === 'container' || source === 'companion')) {
          this.takeFromColumn3(selected);
        } else if (selected instanceof RuneOfReturnItem && source === 'backpack') {
          this.channelRune();
          return true;
        } else {
          this.takeOnlyItem(engine);
        }
        return done();
      }
      case 'KeyP': {
        const container = this.activeContainer;
        if (!container || !selected || source !== 'backpack') return false;
        this.dispatch({ type: 'store_container', payload: { container, item: selected } });
        this.inspector.clearSelection();
        return done();
      }
      case 'KeyG': {
        if (!selected || source !== 'backpack') return false;
        if (!engine.companion) {
          engine.log('You have no companion here to give items to.');
        } else {
          this.dispatch({ type: 'transfer_to_companion', payload: { itemId: selected.id } });
          this.inspector.clearSelection();
        }
        return done();
      }
      case 'KeyK': {
        if (!engine.companion) engine.log('You have no companion here.');
        else this.setColumn3View(this.column3View === 'companion' ? 'ground' : 'companion');
        return done();
      }
      case 'KeyC':
        this.consolidateCoins();
        return true;
      case 'KeyS':
        this.sortNext();
        return true;
    }

    // 1-9 equip the backpack cell with that number (shown on the cell while unfiltered).
    if (/^Digit[1-9]$/.test(code) && this.backpackFilter === 'all') {
      const group = this.groups('backpack')[Number(code.slice(5)) - 1];
      if (group) {
        this.equip(group.leadItem);
        return done();
      }
    }

    return false;
  }

  private channelRune(): void {
    const engine = this.engine;
    if (!engine) return;
    engine.handlePlayerAction(new ChannelRuneOfReturnAction(engine.player));
    this.reset();
    this.onDismiss?.();
  }

  /** What the inventory weighs against what the hero can carry, for the load line. */
  public load(): { grams: number; maxGrams: number; bulk: number; maxBulk: number; level: string; costPct: number } {
    const player = this.engine?.player;
    if (!player) return { grams: 0, maxGrams: 0, bulk: 0, maxBulk: 0, level: '', costPct: 100 };
    const inv = player.inventory;
    return {
      grams: inv.totalWeight(),
      maxGrams: getMaxCarryWeight(player.carryStrength),
      bulk: inv.primaryPack.containedBulk(),
      maxBulk: inv.primaryPack.maxBulkCapacity,
      level: inv.getEncumbrance(player.carryStrength),
      costPct: Math.round(inv.getEncumbranceMultiplier(player.carryStrength) * 100),
    };
  }
}
