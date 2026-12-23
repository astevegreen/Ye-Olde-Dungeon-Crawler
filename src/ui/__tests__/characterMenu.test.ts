import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { CharacterMenuModal } from '../characterMenu/characterMenuModal';
import { CharacterTab } from '../characterMenu/characterTab';
import type { MenuTab } from '../characterMenu/menuTab';
import type { GameState } from '../characterMenu/gameState';
import { ModalStackManager } from '../modalStack';
import { InputHandler } from '../../rendering/input-handler';
import { GameEngine, Player, GameMap } from '../../engine';
import { SpellbookTab } from '../characterMenu/spellbookTab';
import { installDom, removeDom } from '../../../tests/setup/happyDom';

class MockTab implements MenuTab {
  public id: string;
  public label: string;
  public hotkeyActionId?: string;
  public mounted = false;
  public activatedState: GameState | null = null;
  public unmounted = false;
  public handledKeys: string[] = [];
  public claimsTabKey?: boolean;
  public lastEntry?: 'forward' | 'backward';

  constructor(id: string, label: string, hotkeyActionId?: string) {
    this.id = id;
    this.label = label;
    this.hotkeyActionId = hotkeyActionId;
  }

  mount(_container: HTMLElement): void {
    this.mounted = true;
    this.unmounted = false;
  }

  onActivate(state: GameState, entry?: 'forward' | 'backward'): void {
    this.activatedState = state;
    this.lastEntry = entry;
  }

  unmount(): void {
    this.unmounted = true;
    this.mounted = false;
  }

  handleKeyDown(e: KeyboardEvent): boolean {
    if (this.handledKeys.includes(e.code) || this.handledKeys.includes(e.key)) {
      return true;
    }
    return false;
  }
}

function createTestEngine(customManifest?: any): GameEngine {
  const map = new GameMap(20, 20);
  const player = new Player({ position: { x: 5, y: 5 } });
  return new GameEngine({
    map,
    player,
    seed: 1337,
    manifest: customManifest ?? {
      id: 'test_manifest',
      name: 'Test Manifest',
      monsters: [],
      items: [],
      spells: [],
    },
  });
}

function createMockGameState(engine?: GameEngine): GameState {
  const eng = engine ?? createTestEngine();
  return {
    engine: eng,
    worldState: eng.worldState,
    player: eng.player,
    map: eng.map,
    currentFloor: eng.currentFloor,
    turnCount: eng.turnCount,
    manifest: eng.manifest,
    pacts: eng.pacts,
  };
}

function makeKey(key: string, code?: string, shiftKey: boolean = false, repeat: boolean = false): KeyboardEvent {
  return {
    key,
    code: code ?? key,
    shiftKey,
    repeat,
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
  } as unknown as KeyboardEvent;
}

describe('CharacterMenuModal & Consolidated Character Menu', () => {
  let modalStack: ModalStackManager;
  let tab1: MockTab;
  let tab2: MockTab;
  let tab3: MockTab;
  let menu: CharacterMenuModal;
  let engine: GameEngine;

  beforeEach(() => {
    installDom().body.innerHTML = '<div id="app"></div>';

    engine = createTestEngine();
    modalStack = new ModalStackManager();
    tab1 = new MockTab('inventory', 'Inventory', 'inventory');
    tab2 = new MockTab('character', 'Character', 'character_menu');
    tab3 = new MockTab('spellbook', 'Spellbook', 'cast_spell');
    menu = new CharacterMenuModal([tab1, tab2, tab3], () => createMockGameState(engine));
    menu.setModalStack(modalStack);
  });

  afterEach(() => {
    removeDom();
  });

  it('pushes and pops correctly on ModalStackManager', () => {
    expect(menu.isOpen).toBe(false);
    expect(modalStack.isEmpty()).toBe(true);

    menu.open('inventory');
    modalStack.push(menu);

    expect(menu.isOpen).toBe(true);
    expect(modalStack.top()?.id).toBe(menu.id);
    expect(menu.activeTabId).toBe('inventory');
    expect(tab1.mounted).toBe(true);
    expect(tab1.activatedState).not.toBeNull();

    menu.close();
    expect(menu.isOpen).toBe(false);
    expect(tab1.unmounted).toBe(true);
    expect(modalStack.isEmpty()).toBe(true);
  });

  it('Escape closes the shell and unmounts the active tab', () => {
    menu.open('character');
    modalStack.push(menu);
    expect(menu.activeTabId).toBe('character');
    expect(tab2.mounted).toBe(true);

    const escEvent = makeKey('Escape', 'Escape');
    const handled = menu.handleKeyDown(escEvent);

    expect(handled).toBe(true);
    expect(menu.isOpen).toBe(false);
    expect(tab2.unmounted).toBe(true);
  });

  it('a close the modal stack drives (closeAll) still closes the shell, once (R-ui-6)', () => {
    const onClose = vi.fn();
    const stacked = new CharacterMenuModal([tab1, tab2], () => createMockGameState(engine), onClose);
    stacked.setModalStack(modalStack);
    stacked.open('character');
    modalStack.push(stacked);
    expect(stacked.focusRoot()!.className).toContain('is-open');

    modalStack.closeAll(); // clears isOpen, then calls close() and onPop()

    expect(tab2.unmounted).toBe(true);
    expect(stacked.focusRoot()!.className).not.toContain('is-open');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(modalStack.isEmpty()).toBe(true);
  });

  it('Tab and Shift+Tab cycle tabs with wrap-around at both ends', () => {
    menu.open('inventory');

    // 1. Forward cycle
    const tabForward = makeKey('Tab', 'Tab', false);
    menu.handleKeyDown(tabForward);
    expect(menu.activeTabId).toBe('character');
    expect(tab1.unmounted).toBe(true);
    expect(tab2.mounted).toBe(true);

    menu.handleKeyDown(tabForward);
    expect(menu.activeTabId).toBe('spellbook');
    expect(tab2.unmounted).toBe(true);
    expect(tab3.mounted).toBe(true);

    // Wraps back to first tab
    menu.handleKeyDown(tabForward);
    expect(menu.activeTabId).toBe('inventory');

    // 2. Backward cycle with Shift+Tab (wraps to last tab)
    const tabBackward = makeKey('Tab', 'Tab', true);
    menu.handleKeyDown(tabBackward);
    expect(menu.activeTabId).toBe('spellbook');

    menu.handleKeyDown(tabBackward);
    expect(menu.activeTabId).toBe('character');
  });

  it('a tab that claims Tab keeps it until it declines, then Tab moves on to the next tab', () => {
    tab1.claimsTabKey = true;
    tab1.handledKeys = ['Tab']; // still panels to step through
    menu.open('inventory');

    expect(menu.handleKeyDown(makeKey('Tab', 'Tab', false))).toBe(true);
    expect(menu.activeTabId).toBe('inventory');

    tab1.handledKeys = []; // on its last panel, it declines
    menu.handleKeyDown(makeKey('Tab', 'Tab', false));
    expect(menu.activeTabId).toBe('character');

    // Tabs that do not claim it cycle as before.
    menu.handleKeyDown(makeKey('Tab', 'Tab', false));
    expect(menu.activeTabId).toBe('spellbook');
  });

  it('active tab gets first refusal; unhandled keys do not leak through to simulation', () => {
    tab1.handledKeys = ['KeyX'];
    menu.open('inventory');

    // Consumed by active tab
    const handledEvent = makeKey('x', 'KeyX');
    expect(menu.handleKeyDown(handledEvent)).toBe(true);

    // Declined by active tab, not a navigation key -> trapped by shell (returns true, prevents leak)
    const randomEvent = makeKey('w', 'KeyW');
    expect(menu.handleKeyDown(randomEvent)).toBe(true);
  });

  it('hotkey navigation switches directly to target tab or toggles active tab', () => {
    menu.open('inventory');

    // Press KeyE -> switches to Character tab
    const keyE = makeKey('e', 'KeyE');
    menu.handleKeyDown(keyE);
    expect(menu.activeTabId).toBe('character');

    // Press KeyE again -> toggles/closes the menu
    menu.handleKeyDown(keyE);
    expect(menu.isOpen).toBe(false);
  });

  it.each(['spellbook', 'bestiary', 'pacts', 'story'])('U opens the Character tab from %s, as on the map (D1-1)', (from) => {
    const all = new CharacterMenuModal(
      [tab1, tab2, tab3, new MockTab('bestiary', 'Bestiary', 'compendium'), new MockTab('pacts', 'Pacts', 'pact'), new MockTab('story', 'Story', 'story')],
      () => createMockGameState(engine),
    );
    all.open(from);
    all.handleKeyDown(makeKey('u', 'KeyU'));
    expect(all.activeTabId).toBe('character');
  });

  it('U still opens the Character tab when the player rebinds its own key (D1-1)', () => {
    menu.setKeyResolver((id) => (id === 'character_menu' ? ['KeyK'] : []));
    menu.open('spellbook');
    menu.handleKeyDown(makeKey('u', 'KeyU'));
    expect(menu.activeTabId).toBe('character');
  });

  it('U does nothing on the Character tab, pressed or held: it neither closes the menu nor flickers (D1-1)', () => {
    menu.open('character');
    for (const repeat of [false, true, true, false]) {
      const ev = makeKey('u', 'KeyU', false, repeat);
      expect(menu.handleKeyDown(ev)).toBe(true);
    }
    expect(menu.isOpen).toBe(true);
    expect(menu.activeTabId).toBe('character');
  });

  it('a held U from another tab lands on Character once and stays there (D1-1)', () => {
    menu.open('spellbook');
    menu.handleKeyDown(makeKey('u', 'KeyU'));
    for (let i = 0; i < 5; i++) menu.handleKeyDown(makeKey('u', 'KeyU', false, true));
    expect(menu.activeTabId).toBe('character');
    expect(menu.isOpen).toBe(true);
  });

  it('Inventory keeps U: the shell leaves the tab alone (D1-1)', () => {
    menu.open('inventory');
    expect(menu.handleKeyDown(makeKey('u', 'KeyU'))).toBe(true);
    expect(menu.activeTabId).toBe('inventory');
  });

  it("marks a codex tab's page so the pack's codex material applies to it alone (Q16, Q62, tracker 4.8)", () => {
    const doc = document;
    (tab2 as MenuTab).material = 'codex';
    menu.open('character');
    const body = doc.getElementById('character-menu-tab-content')!;
    expect(body.className.split(' ')).toContain('is-codex');
    menu.activateTab('inventory');
    expect(body.className.split(' ')).not.toContain('is-codex');
  });

  it('fills the window for every tab, the inventory included', () => {
    const doc = document;
    const overlay = doc.getElementById('character-menu-modal');
    const win = overlay?.querySelector<HTMLElement>('.character-menu-window');
    menu.open('character');
    menu.activateTab('inventory');
    // The stylesheet sizes the window (full window less the margin); nothing inline.
    expect(overlay?.className).toBe('cm-overlay is-open');
    expect(win?.style.width ?? '').toBe('');
    expect(win?.style.height ?? '').toBe('');
  });

  it('owns the chrome: key chips, a badge, and a footer with the tab\'s keys and actions', () => {
    const run = vi.fn();
    (tab2 as MenuTab).badge = () => '+9';
    (tab2 as MenuTab).badgeLabel = () => '9 stat points to spend';
    (tab2 as MenuTab).footer = () => ({
      keys: [{ keys: ['S', 'D'], label: 'plan a point' }],
      escLabel: 'close, keep points',
      actions: [{ id: 'accept', label: 'Accept 3 points', key: 'Enter', primary: true, run }],
    });
    menu.open('character');

    const doc = document;
    const win = doc.getElementById('character-menu-modal')?.querySelector('.character-menu-window');
    const nav = win?.querySelector('.character-menu-tabs');
    const footer = win?.querySelector('.cm-foot');
    const tabHtml = Array.from(nav?.children ?? []).map((c) => c.innerHTML).join('');
    expect(tabHtml).toContain('<span class="ui-key">E</span><span>Character</span><span class="cm-badge" role="img" aria-label="9 stat points to spend">+9</span>');
    expect(tabHtml).toContain('<span class="ui-key">I</span><span>Inventory</span>');
    expect(footer?.innerHTML).toContain('plan a point');
    expect(footer?.innerHTML).toContain('next tab');
    expect(footer?.innerHTML).toContain('close, keep points');
    expect(footer?.innerHTML).toContain('Accept 3 points');
  });

  it('shows the last log lines and the hero\'s health above the footer, and warns when health is lost', () => {
    engine.log('You identify the Cursed Ring.');
    menu.open('character');

    const doc = document;
    const recent = doc.getElementById('character-menu-modal')?.querySelector('.cm-recent');
    expect(recent?.innerHTML).toContain('You identify the Cursed Ring.');
    expect(recent?.innerHTML).toContain(`HP ${engine.player.hp}/${engine.player.maxHp}`);
    expect(recent?.innerHTML).not.toContain('recent-messages-alert');

    engine.player.hp -= 2;
    engine.log('The kobold bites you.');
    menu.refreshChrome();
    expect(recent?.innerHTML).toContain('The kobold bites you.');
    expect(recent?.innerHTML).toContain('You lose 2 HP.');
    expect(recent?.innerHTML).toContain('is-flashing');

    // A redraw with nothing new keeps the warning but does not flash again.
    menu.refreshChrome();
    expect(recent?.innerHTML).toContain('You lose 2 HP.');
    expect(recent?.innerHTML).not.toContain('is-flashing');
  });

  it('Shift+Tab tells the tab it arrived backwards, so a tab with panels starts on its last', () => {
    menu.open('character');
    menu.handleKeyDown(makeKey('Tab', 'Tab', true));
    expect(menu.activeTabId).toBe('inventory');
    expect(tab1.lastEntry).toBe('backward');
    menu.handleKeyDown(makeKey('Tab', 'Tab', false));
    expect(tab2.lastEntry).toBe('forward');
  });

  it('follows rebound keys for its tab hotkeys', () => {
    menu.setKeyResolver((id) => (id === 'cast_spell' ? ['KeyQ'] : []));
    menu.open('inventory');
    menu.handleKeyDown(makeKey('q', 'KeyQ'));
    expect(menu.activeTabId).toBe('spellbook');
    // Unbound actions keep their default keys.
    menu.handleKeyDown(makeKey('e', 'KeyE'));
    expect(menu.activeTabId).toBe('character');
  });

  it('the Spellbook tab leaves Z to the shell, which closes the menu on its own tab key', () => {
    const spellbookTab = new SpellbookTab();
    const otherTab = new MockTab('character', 'Character', 'character_menu');
    const charMenu = new CharacterMenuModal([spellbookTab, otherTab], () => createMockGameState(engine));

    charMenu.open('spellbook');
    expect(charMenu.isOpen).toBe(true);
    expect(charMenu.activeTabId).toBe('spellbook');

    // Re-pressing KeyZ toggles the whole shell closed
    const keyZEvent = makeKey('z', 'KeyZ');
    const handledZ = charMenu.handleKeyDown(keyZEvent);
    expect(handledZ).toBe(true);
    expect(charMenu.isOpen).toBe(false);
  });
});

describe('CharacterTab stat allocation and attribute milestone surfacing', () => {

  beforeEach(() => {
    installDom().body.innerHTML = '<div id="app"></div>';
  });

  afterEach(() => {
    removeDom();
  });

  it('renders attributes, derived stats, and surfaces attribute milestones', () => {
    const manifestWithMilestones = {
      id: 'test_pack',
      name: 'Test Pack',
      monsters: [],
      items: [],
      spells: [],
      attributeMilestones: [
        { id: 'milestone_dex_15', attribute: 'dexterity' as const, threshold: 15, choiceId: 'c_dex' },
        { id: 'milestone_str_15', attribute: 'strength' as const, threshold: 15, choiceId: 'c_str' },
      ],
      choices: {
        c_dex: { id: 'c_dex', title: 'Dexterity Choice', description: 'Test', options: [{ id: 'opt1', label: 'Option 1', consequences: [] }] },
        c_str: { id: 'c_str', title: 'Strength Choice', description: 'Test', options: [{ id: 'opt2', label: 'Option 2', consequences: [] }] },
      },
    };
    const engine = createTestEngine(manifestWithMilestones);
    engine.player.strength = 14;
    engine.player.dexterity = 15;
    engine.player.unspentStatPoints = 2;

    const charTab = new CharacterTab();
    const container = document.createElement('div');
    charTab.mount(container);

    const state = createMockGameState(engine);
    state.manifest = manifestWithMilestones as any;
    charTab.onActivate(state);

    expect(container.innerHTML).toContain('Strength');
    expect(container.innerHTML).toContain('Dexterity');
    expect(container.innerHTML).toContain('points left to spend');
    // Previews come from the engine's formulas: 2.5 kg of carry per Strength
    expect(container.innerHTML).toContain('Carry 35 kg');
    // DEX 15 is at threshold -> Ready
    expect(container.innerHTML).toContain('<span class="ch-tag">Ready</span>');
    // STR 14 is below threshold -> Locked
    expect(container.innerHTML).toContain('<span class="ch-tag">Locked</span>');
    expect(container.innerHTML).toContain('Progress: 14 / 15');

    // Number keys do not allocate attributes (prevents accidental movement allocations)
    const key1 = makeKey('1', 'Digit1');
    expect(charTab.handleKeyDown(key1)).toBe(false);
    expect(engine.player.strength).toBe(14);
    expect(engine.player.unspentStatPoints).toBe(2);

    // Letter hotkey 'S' only plans a point; the player is untouched until accepted
    const keyS = makeKey('s', 'KeyS');
    const handled = charTab.handleKeyDown(keyS);
    expect(handled).toBe(true);
    expect(engine.player.strength).toBe(14);
    expect(engine.player.unspentStatPoints).toBe(2);
    expect(container.innerHTML).toContain('Carry 35 → <span class="ui-up">37.5 kg</span>');
    expect(container.innerHTML).toContain('If you accept');

    // Enter locks the planned point in
    expect(charTab.handleKeyDown(makeKey('Enter', 'Enter'))).toBe(true);
    expect(engine.player.strength).toBe(15);
    expect(engine.player.unspentStatPoints).toBe(1);

    // Locked-in points cannot be taken back; Enter with nothing planned falls through to the shell
    expect(charTab.deallocate('strength')).toBe(false);
    expect(charTab.handleKeyDown(makeKey('Enter', 'Enter'))).toBe(false);

    // After re-render, strength milestone is now Ready to Unlock
    expect(container.innerHTML).toContain('Strength ≥ 15');
  });

  it.each([
    ['with the pack\'s scaling', { baseline: 10, meleeHitPercentPerDexterity: 1, evasionPerDexterity: 0.01 }],
    ['without scaling', undefined],
  ])('a Dexterity point promises no ranged bonus, %s', (_name, attributeScaling) => {
    const engine = createTestEngine({ id: 'test_pack', name: 'Test Pack', monsters: [], items: [], spells: [], combatConfig: attributeScaling ? { attributeScaling } : undefined });
    engine.player.dexterity = 12;
    engine.player.unspentStatPoints = 2;
    const charTab = new CharacterTab();
    const container = document.createElement('div');
    charTab.mount(container);
    const state = createMockGameState(engine);
    state.manifest = engine.manifest as any;
    charTab.onActivate(state);
    expect(charTab.handleKeyDown(makeKey('d', 'KeyD'))).toBe(true);

    const html = container.innerHTML;
    expect(html).toContain('If you accept');
    expect(html).toContain('trap dodge');
    if (attributeScaling) {
      expect(html).toContain('Melee hit');
      expect(html).toContain('evasion');
    }
    expect(html).not.toMatch(/ranged|at range/i);
  });

  it('shows what a point of Intelligence does to each quick-slot damage spell, nothing included', () => {
    const bolt = (id: string, name: string, amount: number) => ({ id, name, school: 'Combat', manaCost: 1, element: 'arcane', range: 5, basePower: amount, areaOfEffect: 0, reflects: false, targetType: 'ray', description: '', effects: [{ type: 'damage', amount, element: 'arcane' }] });
    const engine = createTestEngine({
      id: 'test_pack', name: 'Test Pack', monsters: [], items: [],
      spells: [bolt('dart', 'Dart', 8), bolt('blast', 'Blast', 40), bolt('unready', 'Unready', 40)] as any,
      combatConfig: { attributeScaling: { baseline: 10, spellPowerPerIntelligence: 0.03 } },
    });
    engine.player.intelligence = 12;
    engine.player.unspentStatPoints = 2;
    engine.player.quickSpells = ['dart', 'blast', ...Array(8).fill(null)];
    const charTab = new CharacterTab();
    const container = document.createElement('div');
    charTab.mount(container);
    const state = createMockGameState(engine);
    state.manifest = engine.manifest as any;
    charTab.onActivate(state);
    charTab.handleKeyDown(makeKey('i', 'KeyI'));

    const rows = Object.fromEntries([...container.querySelectorAll('.ch-diff dt')].map((dt) => [dt.textContent, dt.nextElementSibling?.textContent]));
    expect(rows).toMatchObject({ 'Dart damage': '8 → 9', 'Blast damage': '42 → 44' });
    expect(rows).not.toHaveProperty('Unready damage');

    // 9 → 9: the next point's 3% rounds away, and the row says so.
    charTab.handleKeyDown(makeKey('Enter', 'Enter'));
    charTab.handleKeyDown(makeKey('i', 'KeyI'));
    expect(container.querySelector('.ch-diff')?.textContent).toContain('Dart damage9 → 9');
  });

  it('keeps character sheet reachable even at 0 unspent points without error', () => {
    const engine = createTestEngine();
    engine.player.unspentStatPoints = 0;

    const charTab = new CharacterTab();
    const container = document.createElement('div');
    charTab.mount(container);
    charTab.onActivate(createMockGameState(engine));

    expect(container.innerHTML).toContain('You earn more each time you level up.');

    // Pressing allocation hotkey does nothing when 0 points available
    const keyS = makeKey('S', 'KeyS');
    expect(charTab.handleKeyDown(keyS)).toBe(false);
  });
});

describe('CharacterTab conditions', () => {
  afterEach(() => {
    removeDom();
  });

  it('gives what a condition does now, from its handler, beside the turns it has left', () => {
    const el = installDom().createElement('div');
    const engine = createTestEngine({
      id: 'test_manifest',
      name: 'Test Manifest',
      statusEffects: [{ id: 'test:vigor', name: 'Vigor' }],
      statusHandlers: { 'test:vigor': { detail: ({ data }: { data?: Record<string, unknown> }) => (data?.might ? `+${data.might} might` : undefined) } },
    });
    engine.player.statusManager.applyStatus({ type: 'test:vigor', duration: 10 });
    const tab = new CharacterTab();
    tab.mount(el);
    tab.onActivate(createMockGameState(engine));
    expect(el.textContent).toContain('Vigor (10 turns)');

    engine.player.statusManager.getAll()[0].data = { might: 3 };
    tab.onActivate(createMockGameState(engine));
    expect(el.textContent).toContain('Vigor (+3 might; 10 turns)');
  });
});

describe('CharacterTab unspent-points badge', () => {
  it.each([
    [1, '+1 pt', '1 stat point to spend'],
    [3, '+3 pts', '3 stat points to spend'],
    [0, null, null],
  ])('with %i unspent point(s) shows %s, read as %s', (points, text, label) => {
    const engine = createTestEngine();
    engine.player.unspentStatPoints = points;
    const state = createMockGameState(engine);
    const tab = new CharacterTab();
    expect(tab.badge(state)).toBe(text);
    expect(tab.badgeLabel(state)).toBe(label);
  });
});

describe('The strip badge in a menu holding the real CharacterTab', () => {
  beforeEach(() => {
    installDom().body.innerHTML = '<div id="app"></div>';
  });
  afterEach(() => {
    removeDom();
  });

  const strip = (): HTMLElement | null => document.querySelector('.character-menu-tabs');

  it('counts down as points are spent, then goes away', () => {
    const engine = createTestEngine();
    engine.player.unspentStatPoints = 2;
    const menu = new CharacterMenuModal([new CharacterTab()], () => createMockGameState(engine));
    menu.open('character');
    expect(strip()?.innerHTML).toContain('role="img" aria-label="2 stat points to spend">+2 pts<');
    menu.handleKeyDown(makeKey('s', 'KeyS'));
    menu.handleKeyDown(makeKey('Enter', 'Enter'));
    expect(engine.player.unspentStatPoints).toBe(1);
    expect(strip()?.innerHTML).toContain('aria-label="1 stat point to spend">+1 pt<');
    menu.handleKeyDown(makeKey('s', 'KeyS'));
    menu.handleKeyDown(makeKey('Enter', 'Enter'));
    expect(engine.player.unspentStatPoints).toBe(0);
    expect(strip()?.innerHTML).not.toContain('cm-badge');
  });

  it('renders a plain span when the tab has a badge but no spoken label', () => {
    const tab = new MockTab('character', 'Character');
    (tab as MenuTab).badge = () => '+4';
    const menu = new CharacterMenuModal([tab], () => createMockGameState());
    menu.open('character');
    expect(strip()?.innerHTML).toContain('<span class="cm-badge">+4</span>');
  });
});

describe('InputHandler legacy keybind routing to Consolidated Character Menu', () => {

  beforeEach(() => {
    installDom().body.innerHTML = '<div id="app"></div>';
  });

  afterEach(() => {
    removeDom();
  });

  it('opens expected tab for each legacy hotkey', () => {
    const engine = createTestEngine();
    const inputHandler = new InputHandler(engine, () => {});

    const inventoryTab = new MockTab('inventory', 'Inventory');
    const charTab = new MockTab('character', 'Character', 'character_menu');
    const spellTab = new MockTab('spellbook', 'Spellbook');
    const bestiaryTab = new MockTab('bestiary', 'Bestiary');
    const pactsTab = new MockTab('pacts', 'Pacts');
    const storyTab = new MockTab('story', 'Story', 'story');

    const charMenu = new CharacterMenuModal([inventoryTab, charTab, spellTab, bestiaryTab, pactsTab, storyTab]);
    charMenu.setModalStack(inputHandler.modalStack);
    inputHandler.characterMenuModal = charMenu;

    // KeyU from the map opens Character; pressed and held in the menu, it neither closes it nor moves it.
    inputHandler.handleKeyDown(makeKey('u', 'KeyU'));
    expect(charMenu.activeTabId).toBe('character');
    charMenu.activateTab('spellbook');
    inputHandler.handleKeyDown(makeKey('u', 'KeyU'));
    expect(charMenu.activeTabId).toBe('character');
    for (let i = 0; i < 4; i++) inputHandler.handleKeyDown(makeKey('u', 'KeyU', false, true));
    expect(charMenu.isOpen).toBe(true);
    expect(charMenu.activeTabId).toBe('character');
    expect(inputHandler.modalStack.top()?.id).toBe(charMenu.id);
    charMenu.close();

    // KeyE -> opens character tab
    inputHandler.handleKeyDown(makeKey('e', 'KeyE'));
    expect(charMenu.isOpen).toBe(true);
    expect(charMenu.activeTabId).toBe('character');
    expect(inputHandler.modalStack.top()?.id).toBe(charMenu.id);

    charMenu.close();

    // KeyI -> opens inventory tab
    inputHandler.handleKeyDown(makeKey('i', 'KeyI'));
    expect(charMenu.isOpen).toBe(true);
    expect(charMenu.activeTabId).toBe('inventory');

    charMenu.close();

    // KeyZ -> opens spellbook tab
    inputHandler.handleKeyDown(makeKey('z', 'KeyZ'));
    expect(charMenu.isOpen).toBe(true);
    expect(charMenu.activeTabId).toBe('spellbook');

    charMenu.close();

    // KeyB -> opens bestiary tab
    inputHandler.handleKeyDown(makeKey('b', 'KeyB'));
    expect(charMenu.isOpen).toBe(true);
    expect(charMenu.activeTabId).toBe('bestiary');

    charMenu.close();

    // KeyP -> opens pacts tab
    inputHandler.handleKeyDown(makeKey('p', 'KeyP'));
    expect(charMenu.isOpen).toBe(true);
    expect(charMenu.activeTabId).toBe('pacts');

    charMenu.close();

    // KeyO -> opens story tab
    inputHandler.handleKeyDown(makeKey('o', 'KeyO'));
    expect(charMenu.isOpen).toBe(true);
    expect(charMenu.activeTabId).toBe('story');
  });
});
