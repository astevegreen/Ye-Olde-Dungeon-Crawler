import type { UIModal, ModalStackManager } from '../modalStack';
import type { GameState } from './gameState';
import type { MenuFooter, MenuHost, MenuTab } from './menuTab';
import { keyLabel } from '../keyLabel';
import { resolveBranding } from '../branding';
import { escapeHtml, keyChip as chip } from '../html';
import { resolveManaTerms } from '../../engine';
import { recentMessagesHtml } from '../recentMessages';
import type { LogGroups } from '../logClassifier';
import { MenuWatch } from './menuWatch';
import { focusIsOn, focusMark, restoreFocus } from '../keepFocus';

/** Log lines the menu's strip shows: enough to read what just happened, short enough to leave the tab its room. */
const MENU_RECENT_LINES = 4;

/** Default keys per ACTION_METADATA id, for shells built without a key resolver (tests). */
const DEFAULT_TAB_CODES: Record<string, string[]> = {
  inventory: ['KeyI'],
  character_menu: ['KeyE'],
  cast_spell: ['KeyZ'],
  compendium: ['KeyB'],
  pact: ['KeyP'],
  story: ['KeyO'],
};

/**
 * The character menu (ARCHITECTURE.md §3, §6; ADR-0011): one shell for Inventory,
 * Character, Spellbook, Bestiary, Pacts and Story. It owns every piece of chrome — the
 * tab strip with key chips and badges, the one close button, and the footer of keys and
 * actions — so its tabs draw only their content. Every tab fills the window less a 20px
 * margin (menu.css).
 */
export class CharacterMenuModal implements UIModal {
  public readonly id = 'character-menu';
  public isOpen = false;
  /** Whether the menu is showing. Kept apart from `isOpen`, which the modal stack clears
   *  before it calls `close()`, so a stack-driven close still closes it, once (R-ui-6). */
  private shown = false;

  private tabs: MenuTab[] = [];
  public activeTabId: string | null = null;
  private stateSupplier?: () => GameState;
  private modalStack?: ModalStackManager;
  private onCloseCallback?: () => void;
  private resolveCodes?: (actionId: string) => string[];

  private overlayEl: HTMLElement | null = null;
  private windowEl: HTMLElement | null = null;
  private navEl: HTMLElement | null = null;
  private contentEl: HTMLElement | null = null;
  private footerEl: HTMLElement | null = null;
  private recentEl: HTMLElement | null = null;
  private readonly watch = new MenuWatch();
  /** The newest warning, kept while the menu is open so a flash that was missed is still read. */
  private alert: string | null = null;
  private criticalLines?: () => ReadonlySet<string>;
  private logGroups?: (messages: readonly string[]) => LogGroups;

  private readonly host: MenuHost = {
    refreshChrome: () => this.refreshChrome(),
    close: () => this.close(),
  };

  constructor(
    tabs: MenuTab[] = [],
    stateSupplier?: () => GameState,
    onClose?: () => void
  ) {
    this.tabs = tabs;
    this.stateSupplier = stateSupplier;
    this.onCloseCallback = onClose;
    if (tabs.length > 0) {
      this.activeTabId = tabs[0].id;
    }
    for (const tab of tabs) tab.bindHost?.(this.host);
    this.createDom();
  }

  public setModalStack(stack: ModalStackManager): void {
    this.modalStack = stack;
  }

  public setStateSupplier(supplier: () => GameState): void {
    this.stateSupplier = supplier;
  }

  public setOnClose(cb: () => void): void {
    this.onCloseCallback = cb;
  }

  /** The log lines toned as critical blows, so the strip tones them as the log does. */
  public setCriticalLines(supplier: () => ReadonlySet<string>): void {
    this.criticalLines = supplier;
  }

  /** The action each log line came from (`ActionLogGroups.observe`), so the strip folds repeats as the log does. */
  public setLogGroups(supplier: (messages: readonly string[]) => LogGroups): void {
    this.logGroups = supplier;
  }

  /** Where the shell reads each tab's keys (the player's keybindings), so chips and
   *  in-menu hotkeys follow rebinding. */
  public setKeyResolver(resolve: (actionId: string) => string[]): void {
    this.resolveCodes = resolve;
    this.renderTabsNav();
  }

  public destroy(): void {
    if (typeof document !== 'undefined') {
      document.getElementById('widescreen-layout')?.classList.remove('character-menu-active');
    }
  }

  public registerTab(tab: MenuTab): void {
    const existingIdx = this.tabs.findIndex((t) => t.id === tab.id);
    if (existingIdx >= 0) {
      this.tabs[existingIdx] = tab;
    } else {
      this.tabs.push(tab);
    }
    tab.bindHost?.(this.host);
    if (!this.activeTabId && this.tabs.length > 0) {
      this.activeTabId = this.tabs[0].id;
    }
    this.renderTabsNav();
  }

  public getTabs(): MenuTab[] {
    return [...this.tabs];
  }

  public getActiveTab(): MenuTab | undefined {
    return this.tabs.find((t) => t.id === this.activeTabId);
  }

  /** The keys that open a tab: the player's bindings for its action, else the defaults. */
  private codesFor(tab: MenuTab): string[] {
    if (!tab.hotkeyActionId) return [];
    const bound = this.resolveCodes?.(tab.hotkeyActionId) ?? [];
    return bound.length > 0 ? bound : (DEFAULT_TAB_CODES[tab.hotkeyActionId] ?? []);
  }

  private createDom(): void {
    if (typeof document === 'undefined') return;

    let overlay = document.getElementById('character-menu-modal');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'character-menu-modal';
      document.getElementById('app')?.appendChild(overlay);
    }
    overlay.className = 'cm-overlay';
    this.overlayEl = overlay;

    let win = overlay.querySelector<HTMLElement>('.character-menu-window');
    if (!win) {
      win = document.createElement('div');
      win.className = 'cm-window character-menu-window';
      win.setAttribute('role', 'dialog');
      win.setAttribute('aria-modal', 'true');
      overlay.appendChild(win);

      const header = document.createElement('div');
      header.className = 'cm-tabs character-menu-header';
      const nav = document.createElement('nav');
      nav.className = 'cm-tablist character-menu-tabs';
      nav.setAttribute('role', 'tablist');
      header.appendChild(nav);
      const closeBtn = document.createElement('button');
      closeBtn.className = 'cm-close character-menu-close-btn';
      closeBtn.setAttribute('aria-label', 'Close');
      closeBtn.setAttribute('title', 'Close (Esc)');
      closeBtn.textContent = '✕';
      closeBtn.addEventListener('click', (e) => {
        e.preventDefault();
        this.close();
      });
      header.appendChild(closeBtn);
      win.appendChild(header);

      const content = document.createElement('div');
      content.className = 'cm-body character-menu-tab-content';
      content.id = 'character-menu-tab-content';
      content.setAttribute('role', 'tabpanel');
      win.appendChild(content);

      // The shell's own line of recent log, above the footer: the HUD log is dimmed behind the menu.
      const recent = document.createElement('div');
      recent.className = 'cm-recent';
      win.appendChild(recent);

      const footer = document.createElement('div');
      footer.className = 'cm-foot';
      win.appendChild(footer);
    }
    this.windowEl = win;
    this.navEl = win.querySelector<HTMLElement>('.character-menu-tabs');
    this.contentEl = win.querySelector<HTMLElement>('.character-menu-tab-content');
    this.footerEl = win.querySelector<HTMLElement>('.cm-foot');
    this.recentEl = win.querySelector<HTMLElement>('.cm-recent');

    this.renderTabsNav();
  }

  private renderTabsNav(): void {
    if (!this.navEl) return;
    this.navEl.innerHTML = '';
    const state = this.isOpen && this.stateSupplier ? this.stateSupplier() : undefined;

    for (const tab of this.tabs) {
      const btn = document.createElement('button');
      const isActive = tab.id === this.activeTabId;
      btn.className = 'cm-tab character-menu-tab-btn';
      btn.setAttribute('role', 'tab');
      btn.setAttribute('data-tab-id', tab.id);
      btn.setAttribute('aria-selected', isActive ? 'true' : 'false');
      const code = this.codesFor(tab)[0];
      const badgeHtml = state ? this.badgeHtml(tab, state) : '';
      btn.innerHTML =
        (code ? chip(keyLabel(code)) : '') +
        `<span>${escapeHtml(tab.label)}</span>` +
        badgeHtml;
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        this.activateTab(tab.id);
      });
      this.navEl.appendChild(btn);
    }
  }

  /** The tab's badge; role="img" lets its spoken label stand in for the text in the tab's name. */
  private badgeHtml(tab: MenuTab, state: GameState): string {
    const badge = tab.badge?.(state);
    if (!badge) return '';
    const label = tab.badgeLabel?.(state);
    const attrs = label ? ` role="img" aria-label="${escapeHtml(label)}"` : '';
    return `<span class="cm-badge"${attrs}>${escapeHtml(badge)}</span>`;
  }

  private renderFooter(): void {
    if (!this.footerEl) return;
    const tab = this.getActiveTab();
    const footer: MenuFooter = tab?.footer?.() ?? {};
    const hints = [
      ...(footer.keys ?? []),
      { keys: ['Tab'], label: tab?.claimsTabKey ? 'next panel' : 'next tab' },
      { keys: ['Esc'], label: footer.escLabel ?? 'close' },
    ];
    const keysHtml = hints
      .map((h) => `<span class="cm-hint">${h.keys.map(chip).join('')} ${escapeHtml(h.label)}</span>`)
      .join('');
    const actions = footer.actions ?? [];
    const actionsHtml = actions
      .map(
        (a, i) =>
          `<button type="button" class="ui-btn ${a.primary ? 'ui-btn--primary' : 'ui-btn--ghost'}" data-action-index="${i}" data-action-id="${escapeHtml(a.id)}"${a.disabled ? ' disabled' : ''}>` +
          `${escapeHtml(a.label)}${a.key ? ` ${chip(a.key)}` : ''}</button>`
      )
      .join('');
    this.footerEl.innerHTML =
      `<div class="cm-foot-keys">${keysHtml}</div>` +
      (footer.note ? `<div class="cm-foot-note">${escapeHtml(footer.note)}</div>` : '') +
      (actionsHtml ? `<div class="cm-foot-actions">${actionsHtml}</div>` : '');
    if (typeof this.footerEl.querySelectorAll !== 'function') return;
    this.footerEl.querySelectorAll<HTMLButtonElement>('button[data-action-index]').forEach((btn) => {
      const action = actions[Number(btn.getAttribute('data-action-index'))];
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        if (action && !action.disabled) action.run();
      });
    });
  }

  /** Redraws the badges, the recent-messages strip and the footer; tabs call it (through MenuHost) when their state changes. */
  public refreshChrome(): void {
    const win = this.windowEl;
    const focused = win ? focusMark(win) : null;
    const onTab = win ? focusIsOn(win, '.character-menu-tab-btn') : false;
    this.renderTabsNav();
    this.renderRecent();
    this.renderFooter();
    // The strip and the footer were rebuilt: focus on a tab follows the open one.
    if (win) restoreFocus(win, focused, '.character-menu-tab-btn[aria-selected="true"]', onTab);
  }

  /**
   * The last log lines and the hero's health, with a warning when a hostile came into sight or
   * the hero lost health since the last draw. Each tab action ends in a `refreshChrome`, so
   * this sees every turn the menu spends.
   */
  private renderRecent(): void {
    const el = this.recentEl;
    if (!el) return;
    const engine = this.isOpen && this.stateSupplier ? this.stateSupplier().engine : undefined;
    if (!engine || !Array.isArray(engine.messages)) {
      el.innerHTML = '';
      return;
    }
    const warnings = this.watch.check(engine);
    if (warnings.length > 0) this.alert = warnings.at(-1)!;
    const p = engine.player;
    const mana = resolveManaTerms(engine.manifest).name;
    el.innerHTML = recentMessagesHtml({
      messages: engine.messages,
      groups: this.logGroups?.(engine.messages),
      playerName: p.name,
      critical: this.criticalLines?.(),
      count: MENU_RECENT_LINES,
      vitals: `HP ${p.hp}/${p.maxHp} · ${mana} ${p.mana}/${p.maxMana}`,
      alert: this.alert ?? undefined,
      flash: warnings.length > 0,
    });
  }

  /** The pack's ornament rule for section headings (branding), as a CSS string. */
  private applyOrnament(): void {
    const style = this.windowEl?.style;
    if (!style || typeof style.setProperty !== 'function' || !this.stateSupplier) return;
    const ornament = resolveBranding(this.stateSupplier().manifest).ornament;
    style.setProperty('--ui-ornament', JSON.stringify(ornament));
  }

  public activateTab(tabId: string, entry: 'forward' | 'backward' = 'forward'): boolean {
    const targetTab = this.tabs.find((t) => t.id === tabId);
    if (!targetTab) return false;

    const previousTab = this.getActiveTab();
    if (previousTab && previousTab.id !== targetTab.id) {
      previousTab.unmount();
    }

    this.activeTabId = targetTab.id;
    if (this.overlayEl) {
      this.overlayEl.className = `cm-overlay${this.isOpen ? ' is-open' : ''}`;
    }

    if (this.contentEl) {
      this.contentEl.innerHTML = '';
      this.contentEl.className = `cm-body character-menu-tab-content${targetTab.material === 'codex' ? ' is-codex' : ''}`;
      targetTab.mount(this.contentEl);
      if (this.stateSupplier) {
        targetTab.onActivate(this.stateSupplier(), entry);
      }
    }
    this.refreshChrome();
    return true;
  }

  public focusRoot(): HTMLElement | null {
    return this.overlayEl;
  }

  public open(tabId?: string): void {
    this.isOpen = true;
    this.shown = true;
    if (typeof document !== 'undefined') {
      document.getElementById('widescreen-layout')?.classList.add('character-menu-active');
    }
    if (!this.overlayEl) {
      this.createDom();
    }
    this.applyOrnament();
    this.alert = null;
    if (this.stateSupplier) this.watch.reset(this.stateSupplier().engine);

    const targetTabId =
      tabId && this.tabs.some((t) => t.id === tabId)
        ? tabId
        : this.activeTabId && this.tabs.some((t) => t.id === this.activeTabId)
        ? this.activeTabId
        : this.tabs[0]?.id;

    if (targetTabId) {
      this.activateTab(targetTabId);
    }
  }

  public close(): void {
    if (!this.shown) return;
    this.shown = false;
    this.isOpen = false;
    this.alert = null;
    if (typeof document !== 'undefined') {
      document.getElementById('widescreen-layout')?.classList.remove('character-menu-active');
    }

    const currentTab = this.getActiveTab();
    if (currentTab) {
      currentTab.unmount();
    }

    if (this.overlayEl) {
      this.overlayEl.className = 'cm-overlay';
    }
    if (this.modalStack) {
      this.modalStack.remove(this.id);
    }
    this.onCloseCallback?.();
  }

  public onPop(): void {
    this.close();
  }

  public handleKeyDown(e: KeyboardEvent): boolean {
    if (!this.isOpen) return false;

    const key = e.key;
    const code = e.code;

    // 1. Tab / Shift+Tab cycle tabs with wrap-around, unless the active tab uses Tab itself.
    if (key === 'Tab' && this.getActiveTab()?.claimsTabKey && this.getActiveTab()?.handleKeyDown(e)) {
      e.preventDefault();
      e.stopPropagation();
      return true;
    }
    if (key === 'Tab') {
      e.preventDefault();
      e.stopPropagation();
      if (this.tabs.length > 1) {
        const curIdx = this.tabs.findIndex((t) => t.id === this.activeTabId);
        const nextIdx = e.shiftKey
          ? (curIdx - 1 + this.tabs.length) % this.tabs.length
          : (curIdx + 1) % this.tabs.length;
        this.activateTab(this.tabs[nextIdx].id, e.shiftKey ? 'backward' : 'forward');
      }
      return true;
    }

    // 2. Escape closes the whole shell — unless the active tab uses it to back out of
    //    something first (the inventory clears a selection before closing).
    if (key === 'Escape' && this.getActiveTab()?.handleKeyDown(e)) {
      return true;
    }
    if (key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this.close();
      return true;
    }

    // 3. Active tab gets first refusal on every other key
    const activeTab = this.getActiveTab();
    if (activeTab?.handleKeyDown(e)) {
      return true;
    }

    // 4. A tab's key switches to it; the active tab's own key closes the menu.
    const pressed = e.shiftKey ? `Shift+${code}` : code;
    // U is hard-wired to the Character tab on the map (input-handler.ts), where level points
    // are spent, and Settings lists it so; here it opens that tab from the others. On the
    // Character tab it does nothing (closing would drop a planned point spend, and a held U
    // would close the menu for the map to open again), and Inventory keeps U for Use.
    const viaU = code === 'KeyU' && !e.shiftKey && this.activeTabId !== 'inventory';
    const characterTab = this.tabs.find((t) => t.hotkeyActionId === 'character_menu');
    if (viaU && (e.repeat || this.activeTabId === characterTab?.id)) {
      e.preventDefault();
      e.stopPropagation();
      return true;
    }
    const target = this.tabs.find((t) => (viaU ? t === characterTab : this.codesFor(t).includes(pressed)));
    if (target) {
      e.preventDefault();
      e.stopPropagation();
      if (this.activeTabId === target.id) {
        this.close();
      } else {
        this.activateTab(target.id);
      }
      return true;
    }

    // 5. Unhandled keys are trapped to prevent leaking into game simulation
    e.preventDefault();
    e.stopPropagation();
    return true;
  }
}
