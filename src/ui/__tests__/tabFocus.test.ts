import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { GameEngine, GameMap, Item, Player } from '../../engine';
import { BestiaryTab } from '../characterMenu/bestiaryTab';
import { CharacterTab } from '../characterMenu/characterTab';
import { StoryTab } from '../characterMenu/storyTab';
import { InventoryTab } from '../inventory/inventoryTab';
import type { GameState } from '../characterMenu/gameState';
import type { MenuTab } from '../characterMenu/menuTab';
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
    const plus = () => el('button[data-plan="strength"][data-op="add"]');
    plus().focus();
    plus().click();
    expect(doc.activeElement?.getAttribute('data-plan')).toBe('strength');
    expect(doc.activeElement?.getAttribute('data-op')).toBe('add');
    // The point is planned, not locked in by the redraw.
    expect(engine.player.unspentStatPoints).toBe(2);
    plus().click();
    // Both points planned: every + is disabled now, and focus stays inside the tab.
    expect(container.contains(doc.activeElement)).toBe(true);
    expect(doc.activeElement).not.toBe(doc.body);
    expect(engine.player.unspentStatPoints).toBe(2);
    // Restoring focus committed nothing: the plan stands until Enter (accept) locks it in.
    expect(tab.accept()).toBe(true);
    expect(engine.player.unspentStatPoints).toBe(0);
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
});
