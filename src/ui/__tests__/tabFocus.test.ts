import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { GameEngine, GameMap, Item, Player } from '../../engine';
import { BestiaryTab } from '../characterMenu/bestiaryTab';
import { CharacterTab } from '../characterMenu/characterTab';
import { StoryTab } from '../characterMenu/storyTab';
import { InventoryTab } from '../inventory/inventoryTab';
import type { GameState } from '../characterMenu/gameState';
import type { MenuTab } from '../characterMenu/menuTab';
import { CharacterMenuModal } from '../characterMenu/characterMenuModal';
import { ModalStackManager } from '../modalStack';
import { installDom, removeDom } from '../../../tests/setup/happyDom';

/**
 * The character-menu tabs redraw themselves with `innerHTML` after a click, which removed the
 * focused button and dropped focus on the page body. Each tab marks focus before and restores
 * it after (keepFocus.ts), on a happy-dom page with real focus and selectors.
 * The Pacts tab draws only plain cards, which take no focus, so it has nothing to lose.
 */
const manifest = {
  id: 'test_pack',
  name: 'Test Pack',
  monsters: [],
  items: [],
  spells: [],
  loreEntries: [{ id: 'verse', flag: 'verse_read', title: 'A Verse', text: 'Words.' }],
} as any;

function makeEngine(): GameEngine {
  const player = new Player({ id: 'hero', name: 'Hero', position: { x: 5, y: 5 } });
  return new GameEngine({ map: GameMap.createBoxRoom(10, 10), player, manifest });
}

const stateOf = (engine: GameEngine): GameState =>
  ({ engine, worldState: engine.worldState, player: engine.player, map: engine.map, currentFloor: engine.currentFloor, turnCount: engine.turnCount, manifest: engine.manifest }) as unknown as GameState;

describe('Character-menu tabs keep focus across redraws', () => {
  let doc: Document;
  let engine: GameEngine;
  let container: HTMLElement;

  beforeEach(() => {
    doc = installDom();
    engine = makeEngine();
    container = doc.createElement('div');
    doc.body.appendChild(container);
  });

  afterEach(() => removeDom());

  const open = (tab: MenuTab): MenuTab => {
    tab.mount(container);
    tab.onActivate(stateOf(engine));
    return tab;
  };
  const el = (selector: string) => {
    const found = container.querySelector<HTMLElement>(selector);
    expect(found, selector).not.toBeNull();
    return found!;
  };

  it.each([
    ['bestiary', () => new BestiaryTab(), '[data-filter="discovered"]'],
    ['story', () => new StoryTab(), '[data-panel="standing"]'],
    ['inventory', () => new InventoryTab(), '[data-filter="all"]'],
  ])('%s: a clicked button is still focused after the redraw', (_name, make, selector) => {
    open(make());
    const button = el(selector);
    button.focus();
    button.click();
    expect(button.isConnected).toBe(false); // the redraw replaced it
    expect(doc.activeElement).not.toBe(doc.body);
    expect(container.contains(doc.activeElement)).toBe(true);
    expect(doc.activeElement?.matches(selector)).toBe(true);
  });

  it('character: the + that was pressed keeps focus while it can still add, and a spent one hands focus on', () => {
    engine.player.unspentStatPoints = 2;
    const tab = open(new CharacterTab()) as CharacterTab;
    const plus = () => el('button[data-plan="intelligence"][data-op="add"]');
    plus().focus();
    plus().click();
    expect(doc.activeElement?.getAttribute('data-plan')).toBe('intelligence');
    expect(doc.activeElement?.getAttribute('data-op')).toBe('add');
    // The point is planned, not locked in by the redraw.
    expect(engine.player.unspentStatPoints).toBe(2);
    plus().click();
    // Both points planned: every + is disabled now. Focus goes to the same stat's other button
    // (its minus), not to the first enabled button on the page.
    expect(doc.activeElement?.getAttribute('data-plan')).toBe('intelligence');
    expect(doc.activeElement?.getAttribute('data-op')).toBe('remove');
    expect(engine.player.unspentStatPoints).toBe(2);
    // Restoring focus committed nothing: the plan stands until Enter (accept) locks it in.
    expect(tab.accept()).toBe(true);
    expect(engine.player.unspentStatPoints).toBe(0);
  });

  it('character: a minus that takes a stat back to 0 hands focus to that stat\'s plus, never another stat\'s button', () => {
    engine.player.unspentStatPoints = 1;
    open(new CharacterTab());
    el('button[data-plan="intelligence"][data-op="add"]').click();
    const minus = el('button[data-plan="intelligence"][data-op="remove"]');
    minus.focus();
    minus.click();
    expect(doc.activeElement?.getAttribute('data-plan')).toBe('intelligence');
    expect(doc.activeElement?.getAttribute('data-op')).toBe('add');
  });

  it('character: with both of a stat\'s buttons disabled, the tab itself takes focus', () => {
    engine.player.unspentStatPoints = 1;
    const tab = open(new CharacterTab()) as CharacterTab;
    el('button[data-plan="strength"][data-op="add"]').focus();
    engine.player.unspentStatPoints = 0; // the point went elsewhere: nothing to add, nothing planned to take back
    tab.render();
    expect(doc.activeElement).toBe(container);
  });

  it('inventory: Enter after a redraw acts once on the selected item', () => {
    engine.player.inventory.primaryPack.addItem(new Item({ id: 'rope', name: 'Coil of Rope', category: 'misc', weight: 2500, bulk: 900 }));
    const tab = open(new InventoryTab()) as InventoryTab;
    const act = vi.spyOn(tab.controller.inspector, 'executePrimaryAction');
    const cell = el('[data-cell^="backpack:"]');
    cell.focus();
    cell.click();
    expect(doc.activeElement?.matches('[data-cell^="backpack:"]')).toBe(true);
    const enter = { key: 'Enter', code: 'Enter', repeat: false, preventDefault: vi.fn(), stopPropagation: vi.fn() } as unknown as KeyboardEvent;
    // The tab takes the key, so the modal stack does not also press the focused cell.
    expect(tab.handleKeyDown(enter)).toBe(true);
    expect(act).toHaveBeenCalledTimes(1);
  });

  const press = (tab: MenuTab, code: string, extra: Partial<KeyboardEvent> = {}) =>
    tab.handleKeyDown({ key: code, code, repeat: false, shiftKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn(), ...extra } as unknown as KeyboardEvent);
  const highlighted = (selector: string) => container.querySelector<HTMLElement>(selector);

  describe('a key that moves the selection moves focus with it', () => {
    const stock = () => {
      for (const n of ['Rope', 'Lamp', 'Bread', 'Flint', 'Chalk']) {
        engine.player.inventory.primaryPack.addItem(new Item({ id: n.toLowerCase(), name: n, category: 'misc', weight: 100, bulk: 50 }));
      }
      engine.player.inventory.paperdoll.equip(new Item({ id: 'helm', name: 'Iron Helm', category: 'helmet', slot: 'head', weight: 1500, bulk: 400 }), 'head');
    };

    it('inventory: in the backpack, ArrowRight leaves focus on the next cell, the one highlighted', () => {
      stock();
      const tab = open(new InventoryTab());
      const cell = el('[data-cell="backpack:3"]');
      cell.focus();
      cell.click();
      expect(doc.activeElement?.getAttribute('data-cell')).toBe('backpack:3');
      press(tab, 'ArrowRight');
      expect(doc.activeElement?.getAttribute('data-cell')).toBe('backpack:4');
      expect(doc.activeElement).toBe(highlighted('.inv-cell.is-focused'));
      expect(container.querySelectorAll('.inv-cell.is-focused')).toHaveLength(1);
    });

    it('inventory: on the equipment, an arrow leaves focus on the slot now highlighted', () => {
      stock();
      const tab = open(new InventoryTab());
      const slot = el('[data-slot="0"]');
      slot.focus();
      slot.click();
      expect(doc.activeElement?.getAttribute('data-slot')).toBe('0');
      press(tab, 'ArrowDown');
      const now = highlighted('.inv-slot.is-focused');
      expect(now?.getAttribute('data-slot')).not.toBe('0');
      expect(doc.activeElement).toBe(now);
    });

    it('inventory: moving between panels leaves focus on the highlighted cell or slot', () => {
      stock();
      const tab = open(new InventoryTab());
      const cell = el('[data-cell="backpack:1"]');
      cell.focus();
      cell.click();
      press(tab, 'Tab', { shiftKey: true }); // back to the equipment
      const slot = highlighted('.inv-slot.is-focused');
      expect(slot).not.toBeNull();
      expect(doc.activeElement).toBe(slot);
      press(tab, 'Tab'); // and forward to the backpack again
      const back = highlighted('.inv-cell.is-focused');
      expect(back).not.toBeNull();
      expect(doc.activeElement).toBe(back);
    });

    it('bestiary: an arrow leaves focus on the row now selected', () => {
      const monsters = ['wolf', 'bat', 'imp'].map((id) => ({ id, name: id, stats: { hp: 10, maxHp: 10, attack: 3, defense: 0 }, speed: 100, aiType: 'melee', fleeHealthPercent: 0, xpValue: 5, lootTable: [] }));
      engine = new GameEngine({ map: GameMap.createBoxRoom(10, 10), player: new Player({ id: 'hero', name: 'Hero', position: { x: 5, y: 5 } }), manifest: { ...manifest, monsters } });
      const tab = open(new BestiaryTab());
      const rows = () => [...container.querySelectorAll<HTMLElement>('.bs-row')];
      expect(rows().length).toBeGreaterThan(1);
      const first = rows()[0];
      first.focus();
      first.click();
      const startId = doc.activeElement?.getAttribute('data-id');
      press(tab, 'ArrowDown');
      const now = highlighted('.bs-row.is-selected');
      expect(now?.getAttribute('data-id')).not.toBe(startId);
      expect(doc.activeElement).toBe(now);
      expect(container.querySelectorAll('.bs-row.is-selected')).toHaveLength(1);
    });
  });
});

/**
 * The real route: ModalStackManager -> CharacterMenuModal -> the tab, with a button focused
 * inside it. Each key does what it does with focus on the page body, once; the redraw that
 * restores focus never turns one key into two actions.
 */
describe('Keys on a focused tab button, through the modal stack', () => {
  let doc: Document;
  let engine: GameEngine;
  let stack: ModalStackManager;
  let menu: CharacterMenuModal;
  let inventory: InventoryTab;

  beforeEach(() => {
    doc = installDom();
    doc.body.innerHTML = '<div id="app"></div>';
    engine = makeEngine();
    stack = new ModalStackManager();
    inventory = new InventoryTab();
    menu = new CharacterMenuModal([new CharacterTab(), inventory], () => stateOf(engine));
    menu.setModalStack(stack);
  });

  afterEach(() => removeDom());

  const show = (tabId: string) => {
    menu.open(tabId);
    stack.push(menu);
  };
  const key = (code: string, name: string, repeat = false) =>
    ({ key: name, code, repeat, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false, preventDefault: vi.fn(), stopPropagation: vi.fn() }) as unknown as KeyboardEvent;
  const el = (selector: string) => {
    const found = doc.querySelector<HTMLElement>(selector);
    expect(found, selector).not.toBeNull();
    return found!;
  };

  it('Space on a focused +: the menu takes the key and does nothing, before and after the redraw; Enter locks in the one planned point', () => {
    engine.player.unspentStatPoints = 3;
    show('character');
    const plus = () => el('button[data-plan="strength"][data-op="add"]');
    plus().focus();
    plus().click(); // plans one point; the redraw hands focus back
    expect(doc.activeElement?.getAttribute('data-plan')).toBe('strength');
    expect(stack.handleKeyDown(key('Space', ' '))).toBe(true);
    stack.handleKeyDown(key('Space', ' ', true));
    expect(doc.activeElement?.getAttribute('data-plan')).toBe('strength');
    expect(engine.player.unspentStatPoints).toBe(3); // still only planned
    stack.handleKeyDown(key('Enter', 'Enter'));
    expect(engine.player.unspentStatPoints).toBe(2); // exactly the one point
  });

  it('NumpadEnter on a focused inventory action button does nothing; Enter acts once, on the selected item', () => {
    engine.player.inventory.primaryPack.addItem(new Item({ id: 'rope', name: 'Coil of Rope', category: 'misc', weight: 2500, bulk: 900 }));
    show('inventory');
    const act = vi.spyOn(inventory.controller.inspector, 'executePrimaryAction');
    const dispatch = vi.spyOn(engine.commandBus, 'dispatch');
    const cell = el('[data-cell="backpack:0"]');
    cell.focus();
    cell.click();
    el('button[data-action]:not([disabled])').focus();
    stack.handleKeyDown(key('NumpadEnter', 'Enter'));
    expect(act).not.toHaveBeenCalled();
    expect(dispatch).not.toHaveBeenCalled();
    stack.handleKeyDown(key('Enter', 'Enter'));
    expect(act).toHaveBeenCalledTimes(1);
  });

  it('a held Enter on a focused inventory cell acts once per key event, as it does with focus on the page', () => {
    engine.player.inventory.primaryPack.addItem(new Item({ id: 'rope', name: 'Coil of Rope', category: 'misc', weight: 2500, bulk: 900 }));
    show('inventory');
    const act = vi.spyOn(inventory.controller.inspector, 'executePrimaryAction');
    const cell = el('[data-cell="backpack:0"]');
    cell.focus();
    cell.click();
    stack.handleKeyDown(key('Enter', 'Enter'));
    expect(act).toHaveBeenCalledTimes(1);
    stack.handleKeyDown(key('Enter', 'Enter', true));
    expect(act).toHaveBeenCalledTimes(2);
  });
});
