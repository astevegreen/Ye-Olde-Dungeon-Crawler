import {
  BankService,
  Container,
  type Entity,
  type GameEngine,
  type Item,
  type Merchant,
  type NPC,
  formatCurrency,
  getItemBuyPrice,
  getItemSellPrice,
  getPlayerTotalCp,
  isSellable,
  SmithService,
} from '../../engine';
import { createDialogScrim, dialogButton, dialogHtml } from '../dialog';
import { escapeHtml, keyChip } from '../html';
import { focusMark, restoreFocus, type FocusMark } from '../keepFocus';
import { formatLoad, formatPlayerLoad, formatWeight, loadLineText } from '../units';
import { rowLabel } from '../stackLabel';
import { pressFocusedButton } from '../pressFocused';
import { itemFrameClass, itemToneClass } from '../inventory/itemTone';
import { itemDetailHtml } from '../inventory/itemDetail';
import { ItemInspector } from '../inventory/itemInspector';
import { bindRestatPicker, restatChoiceFor, type RestatChoice } from '../restatPicker';
import {
  type ServicePanel,
  type ShopAction,
  identifiableItems,
  sageCreatures,
  sageRestatChoice,
  type SageView,
  nextBlessing,
  serviceTitle,
  templeChoices,
  servicePanelFor,
  servicePanelHtml,
} from './shopPanels';

/** Paints sprites and colors that live in src/rendering, which src/ui may not import. */
export interface ShopDialogOptions {
  drawItemIcon?: (canvas: HTMLCanvasElement, item: Item) => void;
  /** Paints the shopkeeper's portrait, else their map sprite. */
  drawPortrait?: (canvas: HTMLCanvasElement, entity: Entity) => void;
  /** The greeting portrait's edge in pixels: 40, larger when the pack paints portraits. */
  portraitPx?: () => number;
  /** Called after anything the shop changes, so the map redraws. */
  onStateChanged?: () => void;
  /**
   * Called after a trade or service ran, so the HUD bars and the log catch up. A click in
   * the dialog never reaches the keys' post-action refresh, so without this a heal or a
   * study shows nothing until the hero's next move.
   */
  onServed?: () => void;
}

type Tone = 'good' | 'bad' | 'warn' | 'info';
type ShopTab = 'buy' | 'sell' | 'forge';

/** The selected row's key, with the keys of the rows above it (nearest first) and below it. */
interface RowSnapshot {
  key?: string;
  before: string[];
  after: string[];
}

/** How long after opening the dialog ignores the keys that trade (R-ui-7). */
const ARMING_MS = 250;

/** The parts of the dialog that scroll, whose position a redraw keeps. */
const SCROLLERS = ['.ui-dialog-body', '.shop-list', '.shop-choices'];

/**
 * A town service as a dialog in the one frame (ADR-0011): walking into a merchant or
 * townsperson opens it over the town, which is what dialogs are for (they interrupt
 * play; the character menu holds what doesn't). Merchants show Buy and Sell lists with
 * the selected item beside them; other townspeople show their services as offers, each
 * with a key. Every trade or service goes through `engine.commandBus`, as before, and
 * stays outside the replay trail (ARCHITECTURE.md §2).
 *
 * InputHandler registers it on the modal stack as 'shop' through `onOpen`/`onClose`.
 */
export class ShopDialog {
  public isOpen = false;
  public activeNpc: NPC | null = null;
  public merchant: Merchant | null = null;
  public activeTab: ShopTab = 'buy';
  public selectedBuyIndex = 0;
  public selectedSellIndex = 0;
  /** The picked row of a smith's Forge list (tracker 2.7). */
  public selectedForgeIndex = 0;
  /** The picked row of a service's choices (the sage's unidentified items). */
  public selectedChoiceIndex = 0;
  /** The open list of a townsperson who keeps several (the sage's, the banker's); '' is the first. */
  public serviceView = '';
  /** The sage's Grimoires list: the grimoire and stats picked; unset, the first grimoire as it stands. */
  private restatChoice?: RestatChoice;
  public statusMessage = '';
  public statusTone: Tone = 'info';
  /** The gear just bought, still in the pack: the dialog offers to put it on. */
  private bought: Item | null = null;

  public onOpenCompendium?: () => void;
  public onOpenRuneTree?: () => void;
  public onOpen?: (npc: NPC) => void;
  /** The hero greets an NPC (every time the dialog opens), e.g. for first-time hints. */
  public onGreet?: (npc: NPC, engine: GameEngine) => void;
  public onClose?: () => void;

  private engine?: GameEngine;
  private readonly options: ShopDialogOptions;
  private scrim: HTMLElement | null = null;
  /** Reads items the way the inventory does, for the detail panel. */
  private readonly inspector = new ItemInspector();
  /** When the dialog last opened (`Date.now()`), for the trading keys' arming delay. */
  private openedAt = 0;
  /** A different list is about to show (a tab or view switch): it starts at its top. */
  private freshList = false;
  /** The selection just moved by hand: the redraw gives a focused row's focus to the new one. */
  private selectionMoved = false;
  /**
   * Where a Buy or Sell row stood when its last ware sold out, so the first arrow after it
   * picks the row now standing there (Down) or the one above (Up). The index is -1 meanwhile.
   */
  private gaps: Record<'buy' | 'sell', RowSnapshot> = { buy: { before: [], after: [] }, sell: { before: [], after: [] } };

  constructor(options: ShopDialogOptions = {}) {
    this.options = options;
  }

  public open(npc: NPC, merchant: Merchant | null | undefined, engine: GameEngine): void {
    this.engine = engine;
    this.isOpen = true;
    this.activeNpc = npc;
    this.merchant = merchant ?? null;
    this.activeTab = 'buy';
    this.selectedBuyIndex = 0;
    this.selectedSellIndex = 0;
    this.selectedForgeIndex = 0;
    this.selectedChoiceIndex = 0;
    this.serviceView = '';
    this.restatChoice = undefined;
    this.statusMessage = '';
    this.statusTone = 'info';
    this.bought = null;
    this.openedAt = Date.now();
    this.onOpen?.(npc);
    this.onGreet?.(npc, engine);
    this.scrim ??= createDialogScrim('shop-dialog');
    this.render();
    if (this.scrim) this.scrim.style.display = 'flex';
    this.options.onStateChanged?.();
  }

  /** The dialog's scrim, for the modal stack's focus handling (`UIModal.focusRoot`). */
  public get root(): HTMLElement | null {
    return this.scrim;
  }

  public close(): void {
    if (!this.isOpen) return;
    this.isOpen = false;
    this.activeNpc = null;
    this.merchant = null;
    this.statusMessage = '';
    if (this.scrim) {
      this.scrim.style.display = 'none';
      this.scrim.innerHTML = '';
    }
    this.onClose?.();
    this.options.onStateChanged?.();
  }

  // ---- Keys ------------------------------------------------------------------

  /**
   * Whether a key that trades (a number, Enter, Space, J, M, a service's offer) is held
   * back: an auto-repeat, or a press in the first moment after the dialog opened. The
   * shop opens inside the step that bumps the merchant, so a movement key held into him
   * (number pad 6, vi J, vi H at the temple) kept buying, selling or paying on every
   * repeat (R-ui-7). Moving the selection and switching lists are never held back.
   */
  private holdsBack(event: KeyboardEvent): boolean {
    return event.repeat || Date.now() - this.openedAt < ARMING_MS;
  }

  public handleKeyDown(event: KeyboardEvent, engine: GameEngine): boolean {
    if (!this.isOpen) return false;
    this.engine = engine;
    const key = event.key;
    const letter = key.length === 1 ? key.toUpperCase() : '';

    if (key === 'Escape') {
      this.close();
      return true;
    }

    if (this.merchant) {
      if (key === 'Tab') {
        event.preventDefault();
        const tabs = this.tabs(engine);
        this.setTab(tabs[(tabs.indexOf(this.activeTab) + 1) % tabs.length]);
        return true;
      }
      if (letter === 'B' || letter === 'S') {
        this.setTab(letter === 'B' ? 'buy' : 'sell');
        return true;
      }
      if (letter === 'F' && this.smithId(engine)) {
        this.setTab('forge');
        return true;
      }
      if (letter === 'M' && this.smithId(engine)) {
        if (!this.holdsBack(event)) this.executeMasterwork(engine);
        return true;
      }
      if (letter === 'W') {
        if (!this.holdsBack(event)) this.wearBought(engine);
        return true;
      }
      if (letter === 'J') {
        if (!this.holdsBack(event)) this.sellJunk(engine);
        return true;
      }
      if (key === 'ArrowUp' || key === 'ArrowDown') {
        event.preventDefault();
        this.moveSelection(key === 'ArrowDown' ? 1 : -1, engine);
        return true;
      }
      // A number picks its row and Enter trades it: a number that traded at once bought the
      // wrong ware once the rows renumbered after a sale (AI playtest round 1).
      if (/^[1-9]$/.test(key)) {
        const index = Number.parseInt(key, 10) - 1;
        if (index < this.rowsFor(engine).length) this.select(index);
        return true;
      }
      if (key === 'Enter' || key === ' ') {
        event.preventDefault();
        // Nothing is selected after a row sells out: a stray Enter buys nothing.
        if (!this.holdsBack(event) && this.selectedIndex >= 0) this.trade(engine, this.selectedIndex);
        return true;
      }
      return true;
    }

    const panel = this.panel(engine);
    if ((key === 'ArrowLeft' || key === 'ArrowRight') && panel?.views?.length) {
      event.preventDefault();
      const ids = panel.views.map((v) => v.id);
      const at = ids.indexOf(panel.view ?? ids[0]);
      this.setServiceView(ids[(at + (key === 'ArrowRight' ? 1 : ids.length - 1)) % ids.length]);
      return true;
    }
    if ((key === 'ArrowUp' || key === 'ArrowDown') && panel?.choices?.length) {
      event.preventDefault();
      this.selectChoice((panel.selected ?? 0) + (key === 'ArrowDown' ? 1 : -1), panel.choices.length);
      return true;
    }
    // A click rebuilds the panel and focus returns to the rebuilt button, where the browser
    // would turn each Enter or Space, auto-repeats too, into another click: the dialog
    // presses it itself, once per press, past the same guard as the letter keys.
    if (key === 'Enter' || key === ' ') {
      event.preventDefault();
      if (!this.holdsBack(event)) pressFocusedButton(event, this.scrim);
      return true;
    }
    const offer = panel?.offers.find((o) => o.key === letter);
    if (offer && !offer.disabled && !this.holdsBack(event)) this.run(offer.act, engine, offer.arg);
    // Every other key is swallowed while the dialog is open.
    return true;
  }

  // ---- Merchant state ----------------------------------------------------------

  public getSellableItems(engine: GameEngine): Item[] {
    // Coins aren't merchandise (the banker exchanges them), nor is a quest item; a
    // shopkeeper also takes only the goods of their own trade.
    const merchant = this.merchant;
    return engine.player.inventory.primaryPack.getItems().filter((i) => (merchant ? merchant.buysItem(i) : isSellable(i)));
  }

  /**
   * Stock filtered by each item's `predicate` against live world state (e.g. a
   * renown-gated vendor unlock via `minCounter`) — see `Merchant.getAvailableStock`.
   */
  public getBuyableItems(engine: GameEngine): Item[] {
    return this.merchant ? this.merchant.getAvailableStock(engine.worldState) : [];
  }

  private get selectedIndex(): number {
    if (this.activeTab === 'forge') return this.selectedForgeIndex;
    return this.activeTab === 'buy' ? this.selectedBuyIndex : this.selectedSellIndex;
  }

  /** The merchant's NPC id when they keep a forge (`TownServicesDefinition.smiths`). */
  private smithId(engine: GameEngine): string | undefined {
    const id = this.activeNpc?.id;
    return id && SmithService.smithFor(engine, id) ? id : undefined;
  }

  private tabs(engine: GameEngine): ShopTab[] {
    return this.smithId(engine) ? ['buy', 'sell', 'forge'] : ['buy', 'sell'];
  }

  /** What the forge lists: gear a step can raise, and, while it is on offer, gear the
   *  masterwork can (past the smith's own last step, say). */
  public getForgeItems(engine: GameEngine): Item[] {
    const id = this.smithId(engine);
    if (!id) return [];
    const items = SmithService.workableItems(engine, id);
    if (SmithService.masterworkAvailable(engine, id)) {
      for (const item of SmithService.masterworkItems(engine, id)) if (!items.includes(item)) items.push(item);
    }
    return items;
  }

  /** The open list as rows: identical goods (same kind, name, state and price) share one
   *  row, so five torches are one line, "×5". A trade takes the row's first item. The
   *  forge lists each piece on its own. */
  private rowsFor(engine: GameEngine, tab = this.activeTab): Item[][] {
    if (tab === 'forge') return this.getForgeItems(engine).map((item) => [item]);
    const items = tab === 'buy' ? this.getBuyableItems(engine) : this.getSellableItems(engine);
    const rows = new Map<string, Item[]>();
    for (const item of items) {
      const key = this.rowKey(item, tab, engine);
      const row = rows.get(key);
      if (row) row.push(item);
      else rows.set(key, [item]);
    }
    return [...rows.values()];
  }

  /** What makes goods one row: same kind, name, state and price. A container never stacks. */
  private rowKey(item: Item, tab: ShopTab, engine: GameEngine): string {
    if (item instanceof Container) return `#${item.id}`;
    const price = tab === 'buy' ? this.buyPrice(item, engine) : this.sellPrice(item);
    return [item.definitionId ?? item.name, item.displayName, item.quality, item.identified, item.junk, price].join('|');
  }

  /** The selected row of Buy or Sell by its key, and its neighbours', to find them again after a trade. */
  private selectedKey(engine: GameEngine, tab: 'buy' | 'sell'): RowSnapshot {
    const at = tab === 'buy' ? this.selectedBuyIndex : this.selectedSellIndex;
    const keys = this.rowsFor(engine, tab).map((row) => this.rowKey(row[0], tab, engine));
    if (at < 0 || at >= keys.length) return { before: [], after: [] };
    return { key: keys[at], before: keys.slice(0, at).reverse(), after: keys.slice(at + 1) };
  }

  /**
   * After a trade the selection stays on its ware, wherever the list closed up. A ware that
   * sold out leaves nothing selected (-1), so a stray Enter buys nothing, and the arrows pick
   * up from the wares that stood beside it, whichever of them are still on the list.
   */
  private settleSelection(engine: GameEngine, tab: 'buy' | 'sell', snap: RowSnapshot): void {
    const keys = this.rowsFor(engine, tab).map((row) => this.rowKey(row[0], tab, engine));
    const at = snap.key === undefined ? -1 : keys.indexOf(snap.key);
    if (snap.key !== undefined && at < 0) this.gaps[tab] = snap;
    if (tab === 'buy') this.selectedBuyIndex = at;
    else this.selectedSellIndex = at;
  }

  /** With nothing selected: the nearest surviving ware below the gap (Down) or above it (Up). */
  private gapTarget(engine: GameEngine, step: number): number {
    const keys = this.rowsFor(engine).map((row) => this.rowKey(row[0], this.activeTab, engine));
    const gap = this.gaps[this.activeTab === 'sell' ? 'sell' : 'buy'];
    const near = (step > 0 ? gap.after : gap.before).find((key) => keys.includes(key));
    if (near !== undefined) return keys.indexOf(near);
    return step > 0 ? keys.length - 1 : 0;
  }

  private priceOf(item: Item, engine: GameEngine): number {
    if (this.activeTab === 'forge') return SmithService.nextStepPrice(engine, this.smithId(engine) ?? '', item) ?? 0;
    return this.activeTab === 'buy' ? this.buyPrice(item, engine) : this.sellPrice(item);
  }

  /** What the open merchant asks for `item`: the price `buyItem` charges (its own markup). */
  private buyPrice(item: Item, engine: GameEngine): number {
    const { worldState, manifest } = engine;
    return this.merchant ? this.merchant.buyPrice(item, worldState, manifest.merchantPricing) : getItemBuyPrice(item, worldState, manifest.merchantPricing);
  }

  /** What the open merchant offers for `item`: the price `sellItem` pays (its own markdown). */
  private sellPrice(item: Item): number {
    return this.merchant ? this.merchant.sellPrice(item) : getItemSellPrice(item);
  }

  private setTab(tab: ShopTab): void {
    this.bought = null;
    this.activeTab = tab;
    // A list entered afresh starts at its top, not on the gap a sell-out left.
    if (tab === 'buy' && this.selectedBuyIndex < 0) this.selectedBuyIndex = 0;
    if (tab === 'sell' && this.selectedSellIndex < 0) this.selectedSellIndex = 0;
    this.freshList = true;
    this.changed();
  }

  private select(index: number): void {
    if (index === this.selectedIndex) return;
    if (this.activeTab === 'forge') this.selectedForgeIndex = index;
    else if (this.activeTab === 'buy') this.selectedBuyIndex = index;
    else this.selectedSellIndex = index;
    this.selectionMoved = true;
    this.changed();
    this.scrim?.querySelector?.('.shop-row.is-selected')?.scrollIntoView?.({ block: 'nearest' });
  }

  private moveSelection(step: number, engine: GameEngine): void {
    const count = this.rowsFor(engine).length;
    if (count === 0) return;
    // With nothing selected, Down lands on the ware that followed the sold one and Up on the one above it.
    if (this.selectedIndex < 0) this.select(this.gapTarget(engine, step));
    else this.select(Math.max(0, Math.min(count - 1, this.selectedIndex + step)));
  }

  /** Buys, sells or raises the item at `index` of the open list. */
  public trade(engine: GameEngine, index: number): void {
    if (index < 0) return;
    if (this.activeTab === 'forge') this.executeUpgrade(engine, index);
    else if (this.activeTab === 'buy') this.executeBuy(engine, index);
    else this.executeSell(engine, index);
  }

  /** The forge's step on the item at `index` (tracker 2.7). */
  public executeUpgrade(engine: GameEngine, index: number): void {
    const npcId = this.smithId(engine);
    const item = this.getForgeItems(engine)[index];
    if (!npcId || !item) return;
    const result = engine.commandBus.dispatch({ type: 'smith_upgrade', payload: { npcId, item } });
    this.selectedForgeIndex = Math.max(0, Math.min(this.selectedForgeIndex, this.getForgeItems(engine).length - 1));
    this.report(result);
  }

  /** The smith's one-time masterwork on the chosen forge item. */
  public executeMasterwork(engine: GameEngine): void {
    const npcId = this.smithId(engine);
    if (!npcId) return;
    this.activeTab = 'forge';
    const item = this.getForgeItems(engine)[this.selectedForgeIndex];
    if (!item || !SmithService.masterworkAvailable(engine, npcId)) {
      this.report({ success: false, message: 'That work is not on offer.' }, 'info');
      return;
    }
    const result = engine.commandBus.dispatch({ type: 'smith_masterwork', payload: { npcId, item } });
    this.selectedForgeIndex = Math.max(0, Math.min(this.selectedForgeIndex, this.getForgeItems(engine).length - 1));
    this.report(result);
  }

  public executeBuy(engine: GameEngine, displayIndex: number): void {
    if (!this.merchant) return;
    const item = this.rowsFor(engine, 'buy')[displayIndex]?.[0];
    if (!item) {
      this.report({ success: false, message: 'That item is no longer available.' });
      return;
    }
    const key = this.selectedKey(engine, 'buy');
    // Resolve by item ID rather than a raw stock-array index, since the displayed
    // (predicate-filtered) list can be a strict subset of the merchant's full stock.
    const result = engine.commandBus.dispatch({
      type: 'buy_item',
      payload: { merchant: this.merchant, itemIndex: item.id },
    });
    this.settleSelection(engine, 'buy', key);
    this.report(result, 'bad', 'good', result.success ? item : null);
  }

  /** The gear just bought, while it can still be put on from the pack. */
  private wearable(engine: GameEngine): Item | null {
    const { primaryPack, paperdoll } = engine.player.inventory;
    const item = this.bought;
    return item && primaryPack.getItem(item.id) && ItemInspector.wearableSlots(item, paperdoll).length > 0 ? item : null;
  }

  /** Puts on what was just bought, a turn as from the inventory. */
  public wearBought(engine: GameEngine): void {
    const item = this.wearable(engine);
    if (!item) return;
    const result = engine.commandBus.dispatch({ type: 'equip_item', payload: { itemId: item.id } });
    // Refused (a cursed piece in its place), the offer stands beside the reason.
    this.report(result, 'bad', 'good', result.success ? null : item);
  }

  public executeSell(engine: GameEngine, itemIndex: number): void {
    if (!this.merchant) return;
    const item = this.rowsFor(engine, 'sell')[itemIndex]?.[0];
    if (!item) return;
    const key = this.selectedKey(engine, 'sell');
    const result = engine.commandBus.dispatch({
      type: 'sell_item',
      payload: { merchant: this.merchant, itemIndex: this.getSellableItems(engine).indexOf(item), item },
    });
    this.settleSelection(engine, 'sell', key);
    this.report(result);
  }

  /**
   * What "Sell all junk" sells: items in the pack the hero marked as junk (J in the
   * inventory), less a junk container filled since, which `sell_junk` keeps with its
   * contents (R-econ-19); the bar counted and priced it all the same.
   */
  private junkItems(engine: GameEngine): Item[] {
    return this.getSellableItems(engine).filter((item) => item.junk && !(item instanceof Container && item.itemCount > 0));
  }

  /** Sells everything marked as junk in one go (tracker 2.5, Q2 "C"). */
  public sellJunk(engine: GameEngine): void {
    if (!this.merchant) return;
    // Entering the list goes through `setTab`; already there, a sold-out row stays unselected.
    if (this.activeTab !== 'sell') this.setTab('sell');
    // Anything marked goes to the merchant, who says why a filled container stays.
    if (!this.getSellableItems(engine).some((item) => item.junk)) {
      this.report({ success: false, message: 'Nothing in your pack is marked as junk. Mark it with J in your inventory.' }, 'info');
      return;
    }
    const key = this.selectedKey(engine, 'sell');
    const result = engine.commandBus.dispatch({ type: 'sell_junk', payload: { merchant: this.merchant } });
    this.settleSelection(engine, 'sell', key);
    this.report(result);
  }

  // ---- Town services -------------------------------------------------------------

  private panel(engine: GameEngine): ServicePanel | null {
    return this.activeNpc && !this.merchant ? servicePanelFor(engine, this.activeNpc, this.selectedChoiceIndex, this.serviceView, this.restatChoice) : null;
  }

  private setServiceView(view: string): void {
    if (view === this.serviceView) return;
    this.serviceView = view;
    this.selectedChoiceIndex = 0;
    this.freshList = true;
    this.changed();
  }

  private selectChoice(index: number, count: number): void {
    const next = Math.max(0, Math.min(count - 1, index));
    if (next === this.selectedChoiceIndex) return;
    this.selectedChoiceIndex = next;
    this.selectionMoved = true;
    this.changed();
    this.scrim?.querySelector?.('.shop-choice.is-selected')?.scrollIntoView?.({ block: 'nearest' });
  }

  /** Runs a button's or key's action. */
  public run(act: ShopAction, engine: GameEngine, arg?: string): void {
    const bus = engine.commandBus;
    switch (act) {
      case 'trade':
        this.trade(engine, this.selectedIndex);
        return;
      case 'wear':
        this.wearBought(engine);
        return;
      case 'tab-buy':
        this.setTab('buy');
        return;
      case 'tab-sell':
        this.setTab('sell');
        return;
      case 'tab-forge':
        this.setTab('forge');
        return;
      case 'masterwork':
        this.executeMasterwork(engine);
        return;
      case 'leave':
        this.close();
        return;
      case 'sell-junk':
        this.sellJunk(engine);
        return;
      case 'cleanse':
        this.report(bus.dispatch({ type: 'temple_cleanse' }));
        return;
      case 'heal':
        this.report(bus.dispatch({ type: 'temple_heal' }));
        return;
      case 'offer': {
        const item = templeChoices(engine)[this.selectedChoiceIndex];
        if (!item) return;
        const result = bus.dispatch({ type: 'temple_offer', payload: { item } });
        this.selectedChoiceIndex = Math.max(0, Math.min(this.selectedChoiceIndex, templeChoices(engine).length - 1));
        this.report(result);
        return;
      }
      case 'bless': {
        const blessing = nextBlessing(engine);
        if (!blessing) return;
        const item = blessing.effect.type === 'hallowItem' ? templeChoices(engine)[this.selectedChoiceIndex] : undefined;
        const result = bus.dispatch({ type: 'temple_bless', payload: { blessingId: blessing.id, item } });
        this.selectedChoiceIndex = 0;
        this.report(result);
        return;
      }
      case 'identify': {
        const item = identifiableItems(engine)[this.selectedChoiceIndex];
        if (item) this.report(bus.dispatch({ type: 'sage_identify', payload: { item } }), 'warn');
        return;
      }
      case 'view':
        if (arg && this.panel(engine)?.views?.some((v) => v.id === arg)) this.setServiceView(arg);
        return;
      case 'study':
      case 'rumor': {
        const creature = sageCreatures(engine, this.serviceView as SageView)[this.selectedChoiceIndex];
        if (!creature) return;
        const result = bus.dispatch({ type: act === 'study' ? 'sage_study' : 'sage_rumor', payload: { definitionId: creature.id } });
        this.selectedChoiceIndex = Math.max(0, Math.min(this.selectedChoiceIndex, sageCreatures(engine, this.serviceView as SageView).length - 1));
        this.report(result);
        return;
      }
      case 'restat': {
        const choice = sageRestatChoice(engine, this.restatChoice);
        if (!choice.grimoireId) return;
        const result = bus.dispatch({ type: 'sage_restat', payload: { grimoireId: choice.grimoireId, ...choice.stats } });
        if (result.success) this.restatChoice = restatChoiceFor(engine.player, choice.grimoireId);
        this.report(result);
        return;
      }
      case 'advise':
        this.report({ success: true, message: bus.dispatch({ type: 'sage_advisory' }).message }, 'warn', 'info');
        return;
      case 'compact':
        this.report(bus.dispatch({ type: 'bank_compact' }), 'warn');
        return;
      case 'stash':
      case 'take': {
        const list = act === 'stash' ? BankService.stashableItems(engine) : BankService.stashedItems(engine);
        const item = list[this.selectedChoiceIndex];
        if (!item) return;
        const result = bus.dispatch({ type: act === 'stash' ? 'bank_stash' : 'bank_withdraw', payload: { itemId: item.id } });
        const left = (act === 'stash' ? BankService.stashableItems(engine) : BankService.stashedItems(engine)).length;
        this.selectedChoiceIndex = Math.max(0, Math.min(this.selectedChoiceIndex, left - 1));
        this.report(result, 'warn');
        return;
      }
      case 'revive':
        this.report(bus.dispatch({ type: 'trainer_revive_companion' }));
        return;
      case 'teach': {
        // The pack's skill this offer names (`TownServicesDefinition.trainerSkills`).
        const skill = engine.manifest.town?.services?.trainerSkills?.find((s) => s.id === arg);
        if (skill) this.report(bus.dispatch({ type: 'trainer_teach_skill', payload: { skillId: skill.id, skillName: skill.name } }));
        return;
      }
      case 'bestiary':
        if (this.onOpenCompendium) {
          this.close();
          this.onOpenCompendium();
        }
        return;
      case 'pact':
        if (arg) this.report(bus.dispatch({ type: 'pact_toggle', payload: { pactId: arg } }));
        return;
      case 'rune-ranks':
        if (engine.player?.hasDiscoveredRune && this.onOpenRuneTree) {
          this.close();
          this.onOpenRuneTree();
        }
        return;
    }
  }

  /** Shows a command's message, toned by whether it worked. */
  private report(result: { success: boolean; message?: string }, failTone: Tone = 'bad', okTone: Tone = 'good', bought: Item | null = null): void {
    this.bought = bought;
    this.statusMessage = result.message ?? '';
    this.statusTone = result.success ? okTone : failTone;
    this.changed();
    this.options.onServed?.();
  }

  private changed(): void {
    this.render();
    this.options.onStateChanged?.();
  }

  // ---- DOM -------------------------------------------------------------------------

  private render(): void {
    const scrim = this.scrim;
    const engine = this.engine;
    const npc = this.activeNpc;
    if (!scrim || !engine || !npc || !this.isOpen) return;

    // The frame is rebuilt on every click; what was scrolled stays where it was, except a
    // list that has just been switched.
    const keepScroll = this.freshList ? [] : SCROLLERS.map((sel) => [sel, scrim.querySelector?.(sel)?.scrollTop ?? 0] as const);
    this.freshList = false;
    // So is the focused control: the rebuild removes it, and focus would fall to the page.
    const focused = this.followSelection(focusMark(scrim));
    this.selectionMoved = false;
    const panel = this.panel(engine);
    const title = serviceTitle(engine, npc, this.merchant?.shopName);
    // What the last trade said sits at the top, under the greeting, where it is seen
    // before the offers it answers (the window can be scrolled; the line stays). A
    // townsperson with nothing to sell or do has no result to show, so no line is held.
    const canServe = this.merchant !== null || (panel?.offers.length ?? 0) > 0;
    const wear = this.merchant && this.wearable(engine) ? dialogButton('shop-wear', 'Put it on', { key: 'W', attrs: 'data-act="wear"' }) : '';
    const resultClass = this.merchant ? 'shop-result is-trade' : 'shop-result';
    const status = canServe
      ? `<div class="${resultClass}"><div class="shop-status is-${this.statusTone}" role="status" aria-live="polite">${escapeHtml(this.statusMessage)}</div>${wear}</div>`
      : '';
    const body = `${this.greetingHtml(engine, npc, title !== npc.name, canServe)}
      ${status}
      ${this.merchant ? this.tradeHtml(engine) : panel ? servicePanelHtml(panel) : ''}`;

    const smith = this.smithId(engine);
    const hints = this.merchant
      ? [
          { keys: ['↑', '↓'], label: 'choose' },
          { keys: ['Enter'], label: this.activeTab === 'forge' ? 'raise a step' : this.activeTab === 'buy' ? 'buy' : 'sell' },
          { keys: ['1–9'], label: 'pick' },
          smith ? { keys: ['B', 'S', 'F'], label: 'buy, sell or forge' } : { keys: ['B', 'S'], label: 'buy or sell list' },
          ...(this.activeTab === 'forge' && smith && SmithService.masterworkAvailable(engine, smith)
            ? [{ keys: ['M'], label: SmithService.smithFor(engine, smith)!.masterwork!.name }]
            : [{ keys: ['J'], label: 'sell all junk' }]),
        ]
      : [
          ...(panel?.choices?.length ? [{ keys: ['↑', '↓'], label: 'choose' }] : []),
          ...(panel?.views?.length ? [{ keys: ['←', '→'], label: 'switch list' }] : []),
        ];
    scrim.innerHTML = dialogHtml({
      title,
      titleId: 'shop-dialog-title',
      kicker: engine.manifest?.town?.name,
      closeId: 'shop-close',
      closeTitle: 'Leave (Esc)',
      size: 'wide',
      body,
      hints,
      actions: dialogButton('shop-leave', 'Leave', { key: 'Esc' }),
    });

    this.paintIcons(scrim, engine, npc);
    for (const [sel, top] of keepScroll) {
      const el = scrim.querySelector?.(sel);
      if (el) el.scrollTop = top;
    }
    const noneSelected = this.merchant !== null && this.activeTab !== 'forge' && this.selectedIndex < 0;
    restoreFocus(scrim, focused, noneSelected ? '.shop-list' : '.shop-row.is-selected, .shop-choice.is-selected');
    this.bind(scrim, engine);
  }

  /**
   * After the selection moved (an arrow key, a click), focus on a row goes to the row now
   * selected, not back to the row it was on: the focused row and the highlighted one agree.
   */
  private followSelection(mark: FocusMark | null): FocusMark | null {
    if (!mark) return mark;
    // Nothing selected: focus waits on the list itself, not on whatever ware moved into the sold row's place.
    if (this.merchant && this.activeTab !== 'forge' && this.selectedIndex < 0 && mark.some((a) => a.startsWith('data-row=') || a === 'data-list="rows"')) return ['data-list="rows"'];
    if (!this.selectionMoved) return mark;
    if (mark.some((a) => a.startsWith('data-row=') || a === 'data-list="rows"')) return [`data-row="${this.selectedIndex}"`];
    if (mark.some((a) => a.startsWith('data-choice='))) return [`data-choice="${this.selectedChoiceIndex}"`];
    return mark;
  }

  /** `showName` is false when the dialog's title already is the NPC's name; `showPurse` is
   *  false for a townsperson who only talks, who has no use for the hero's purse or pack. */
  private greetingHtml(engine: GameEngine, npc: NPC, showName: boolean, showPurse: boolean): string {
    const pack = engine.player.inventory.primaryPack;
    const px = this.options.portraitPx?.() ?? 40;
    return `
      <div class="shop-greet" style="--shop-portrait: ${px}px">
        <canvas class="shop-portrait" width="${px}" height="${px}" aria-hidden="true"></canvas>
        <div class="shop-greet-text">
          ${showName ? `<div class="shop-npc">${escapeHtml(npc.name)}</div>` : ''}
          <div class="shop-quote">“${escapeHtml(npc.dialogText)}”</div>
        </div>
        ${
          showPurse
            ? `<dl class="ui-kv shop-purse">
          <dt>Money</dt><dd class="ui-num shop-purse-total">${escapeHtml(formatCurrency(getPlayerTotalCp(engine.player)))}</dd>
          <dt>Pack</dt><dd class="ui-num">${escapeHtml(formatLoad(pack.totalWeight(), pack.maxWeightCapacity))} <span class="ui-faint">· Load</span> ${escapeHtml(formatPlayerLoad(engine.player))}</dd>
          <dt>Slowed</dt><dd class="ui-num">over ${escapeHtml(loadLineText(engine.player))} <span class="ui-faint">Load</span></dd>
        </dl>`
            : ''
        }
      </div>`;
  }

  private tradeHtml(engine: GameEngine): string {
    const buyCount = this.getBuyableItems(engine).length;
    const sellCount = this.getSellableItems(engine).length;
    const smith = this.smithId(engine);
    const forge = this.activeTab === 'forge';
    const rowItems = this.rowsFor(engine);
    const selected = this.selectedIndex;
    const tab = (id: ShopTab, label: string, k: string, count: number) =>
      `<button type="button" class="st-subtab" role="tab" aria-selected="${this.activeTab === id}" data-act="tab-${id}">${label} <span class="ui-faint">${count}</span> ${keyChip(k)}</button>`;
    // The forge shows the step each piece would take, and its price; past the smith's last
    // step only the masterwork is left for it.
    const stepCell = (item: Item) =>
      forge ? `+${item.enchantmentLevel} → +${item.enchantmentLevel + 1}` : formatWeight(item.weight);
    const priceCell = (item: Item) => {
      if (!forge) return formatCurrency(this.priceOf(item, engine));
      const price = SmithService.nextStepPrice(engine, smith ?? '', item);
      return price === undefined ? '—' : formatCurrency(price);
    };

    const rows = rowItems
      .map(
        (stacks, i) => {
          const item = stacks[0];
          const { name, perPress } = rowLabel(stacks);
          const countNote = perPress ? ' <span class="ui-faint shop-count">' + perPress + '</span>' : '';
          return `
        <button type="button" class="bs-row shop-row${i === selected ? ' is-selected' : ''}" role="option" aria-selected="${i === selected}" data-row="${i}">
          <span class="shop-row-key">${i < 9 ? keyChip(String(i + 1)) : ''}</span>
          <canvas class="shop-icon${itemFrameClass(item)}" width="24" height="24" data-item="${i}" aria-hidden="true"></canvas>
          <span class="bs-name${itemToneClass(item)}">${escapeHtml(name)}${countNote}${item.junk ? ' <span class="ui-faint shop-junk">junk</span>' : ''}</span>
          <span class="ui-num ui-faint">${escapeHtml(stepCell(item))}</span>
          <span class="ui-num shop-price">${escapeHtml(priceCell(item))}</span>
        </button>`;
        }
      )
      .join('');
    const empty =
      this.activeTab === 'buy'
        ? 'Sold out for now.'
        : forge
          ? 'Nothing you carry or wear for the forge: it works known, uncursed weapons and armor.'
          : 'Nothing in your pack to sell.';
    const junk = this.activeTab === 'sell' ? this.junkItems(engine) : [];
    const junkWorth = junk.reduce((sum, item) => sum + this.sellPrice(item), 0);
    const sellJunk = junk.length
      ? `<div class="shop-junk-bar">${dialogButton('shop-sell-junk', `Sell all junk (${junk.length}) for ${formatCurrency(junkWorth)}`, { key: 'J', attrs: 'data-act="sell-junk"' })}</div>`
      : '';

    return `
      <div class="shop-trade">
        <div class="ui-col">
          <div class="st-subtabs" role="tablist">${tab('buy', 'Buy', 'B', buyCount)}${tab('sell', 'Sell', 'S', sellCount)}${smith ? tab('forge', 'Forge', 'F', this.getForgeItems(engine).length) : ''}</div>
          ${sellJunk}
          <div class="ui-inset ui-scroll shop-list" role="listbox" data-list="rows" tabindex="-1" aria-label="${this.activeTab === 'buy' ? 'For sale' : forge ? 'Your gear' : 'Your pack'}">
            ${rows || `<div class="ui-note bs-empty">${empty}</div>`}
          </div>
        </div>
        ${this.detailHtml(engine, rowItems[selected]?.[0], rowItems.length > 0)}
      </div>`;
  }

  /** `hasRows`: the list has wares but none is selected, so the button stays, with no ware named. */
  private detailHtml(engine: GameEngine, item: Item | undefined, hasRows: boolean): string {
    if (!item) {
      const idleLabel = this.activeTab === 'buy' ? 'Buy' : 'Sell';
      const showIdle = hasRows && this.activeTab !== 'forge';
      const idle = showIdle ? dialogButton('shop-trade', idleLabel, { primary: true, disabled: true, key: 'Enter', attrs: 'data-act="trade"' }) : '';
      return `<div class="ui-card shop-detail"><div class="ui-note">Choose an item to see it here.</div>${idle}</div>`;
    }
    if (this.activeTab === 'forge') return this.forgeDetailHtml(engine, item);
    const price = formatCurrency(this.priceOf(item, engine));
    const verb = (this.activeTab === 'buy' ? 'Buy' : 'Sell') + (item.quantity > 1 ? ' ×' + item.quantity : '');
    // The inventory's own item panel (N20): stats, slot, comparison, and an unidentified
    // item's description kept hidden.
    return `
      <div class="ui-card shop-detail">
        <div class="ui-scroll shop-detail-text">
        ${itemDetailHtml(engine, item, this.inspector, {
          source: this.activeTab === 'buy' ? 'ground' : 'backpack',
          iconHtml: `<canvas class="shop-detail-icon${itemFrameClass(item)}" width="48" height="48" data-detail aria-hidden="true"></canvas>`,
          compare: true,
          showValue: false,
        })}
        <dl class="ui-kv">
          <dt>${this.activeTab === 'buy' ? 'Price' : 'They pay'}</dt><dd class="ui-num shop-price">${escapeHtml(price)}</dd>
        </dl>
        </div>
        ${dialogButton('shop-trade', `${verb} for ${price}`, { primary: true, key: 'Enter', attrs: 'data-act="trade"' })}
      </div>`;
  }

  /** The forge's detail: the item, its next step and price, and the masterwork when on offer. */
  private forgeDetailHtml(engine: GameEngine, item: Item): string {
    const smithId = this.smithId(engine) ?? '';
    const smith = SmithService.smithFor(engine, smithId);
    const price = SmithService.nextStepPrice(engine, smithId, item);
    const work = smith?.masterwork;
    const workOpen = !!work && SmithService.masterworkAvailable(engine, smithId) && SmithService.masterworkItems(engine, smithId).includes(item);
    const stepNote =
      price === undefined
        ? `<div class="ui-note">The forge's own steps end at +${smith?.stepPricesCp.length ?? 0}.</div>`
        : `<dl class="ui-kv"><dt>Next step</dt><dd class="ui-num">+${item.enchantmentLevel + 1}</dd><dt>Price</dt><dd class="ui-num shop-price">${escapeHtml(formatCurrency(price))}</dd></dl>`;
    const stepButton =
      price === undefined ? '' : dialogButton('shop-trade', `Raise to +${item.enchantmentLevel + 1}`, { primary: true, key: 'Enter', attrs: 'data-act="trade"' });
    const workNote = workOpen ? `<div class="ui-note shop-masterwork">${escapeHtml(work!.description)}</div>` : '';
    const workButton = workOpen
      ? `${dialogButton('shop-masterwork', `${work!.name} (+${work!.toLevel})`, { key: 'M', attrs: 'data-act="masterwork"' })}`
      : '';
    return `
      <div class="ui-card shop-detail">
        <div class="ui-scroll shop-detail-text">
        ${itemDetailHtml(engine, item, this.inspector, {
          source: 'backpack',
          iconHtml: `<canvas class="shop-detail-icon${itemFrameClass(item)}" width="48" height="48" data-detail aria-hidden="true"></canvas>`,
          compare: false,
          showValue: false,
        })}
        ${stepNote}
        ${workNote}
        </div>
        ${stepButton}
        ${workButton}
      </div>`;
  }

  private paintIcons(scrim: HTMLElement, engine: GameEngine, npc: NPC): void {
    if (typeof scrim.querySelector !== 'function') return;
    const portrait = scrim.querySelector<HTMLCanvasElement>('.shop-portrait');
    if (portrait) this.options.drawPortrait?.(portrait, npc);
    if (!this.merchant || !this.options.drawItemIcon) return;
    const rows = this.rowsFor(engine);
    scrim.querySelectorAll<HTMLCanvasElement>('canvas[data-item]').forEach((canvas) => {
      const item = rows[Number(canvas.dataset.item)]?.[0];
      if (item) this.options.drawItemIcon!(canvas, item);
    });
    const detail = scrim.querySelector<HTMLCanvasElement>('canvas[data-detail]');
    const selected = rows[this.selectedIndex]?.[0];
    if (detail && selected) this.options.drawItemIcon(detail, selected);
  }

  private bind(scrim: HTMLElement, engine: GameEngine): void {
    if (typeof scrim.querySelectorAll !== 'function') return;
    scrim.querySelector('#shop-close')?.addEventListener('click', () => this.close());
    scrim.querySelector('#shop-leave')?.addEventListener('click', () => this.close());
    scrim.querySelectorAll<HTMLElement>('[data-act]').forEach((el) => {
      el.addEventListener('click', () => this.run(el.dataset.act as ShopAction, engine, el.dataset.arg));
    });
    if (this.panel(engine)?.view === 'grimoires') {
      bindRestatPicker(scrim, engine.player, sageRestatChoice(engine, this.restatChoice), (next) => {
        this.restatChoice = next;
        this.render();
      });
    }
    scrim.querySelectorAll<HTMLElement>('[data-choice]').forEach((el) => {
      el.addEventListener('click', () => {
        const count = this.panel(engine)?.choices?.length ?? 0;
        this.selectChoice(Number(el.dataset.choice), count);
      });
    });
    scrim.querySelectorAll<HTMLElement>('[data-row]').forEach((el) => {
      const index = Number(el.dataset.row);
      // A click selects and re-renders, replacing this row, so a double-click is read
      // from the second click's count rather than a dblclick on a node now gone. Only an even
      // count trades: a quick third click, on whatever moved into a sold-out row's place, selects.
      el.addEventListener('click', (e) => {
        if (e.detail > 0 && e.detail % 2 === 0) this.trade(engine, index);
        else this.select(index);
      });
    });
  }
}
