import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { GameEngine, GameMap, Item, Merchant, NPC, Player } from '../../engine';
import { ShopDialog } from '../shop/shopDialog';
import { focusMark, restoreFocus } from '../keepFocus';
import { installDom, removeDom } from '../../../tests/setup/happyDom';

/**
 * The shop redraws itself with `innerHTML` after every trade, list switch and row click,
 * which removed the focused control and dropped focus on the page body, outside the dialog.
 * These run on a happy-dom page (tests/setup/happyDom.ts), which has real focus and selectors.
 */
const key = (k: string) => ({ key: k, code: k, repeat: false, preventDefault: () => {} }) as unknown as KeyboardEvent;

function ware(id: string, name: string): Item {
  return new Item({ id, name, category: 'misc', weight: 800, bulk: 600, quality: 'normal', identified: true, value: 5 });
}

describe('Shop focus across redraws', () => {
  let doc: Document;
  let engine: GameEngine;
  let shop: ShopDialog;

  beforeEach(() => {
    doc = installDom();
    // Each read of the clock moves it on a second, past the trading keys' arming delay (R-ui-7).
    let now = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => (now += 1000));
    engine = new GameEngine({
      map: new GameMap(20, 20),
      player: new Player({ id: 'hero', name: 'Hero', position: { x: 5, y: 5 } }),
      floor: 0,
    });
    vi.spyOn(engine.commandBus, 'dispatch').mockReturnValue({ success: true, message: 'Done.' });
    shop = new ShopDialog();
    const npc = new NPC({ id: 'npc_merchant', name: 'Trader', position: { x: 6, y: 5 }, role: 'merchant', dialogText: 'Welcome!' });
    const stock = [ware('torch', 'Wooden Torch'), ware('bread', 'Travel Bread'), ware('rope', 'Rope')];
    shop.open(npc, new Merchant('shop', 'Trader', 'General Store', 'general', 'Welcome!', stock), engine);
  });

  afterEach(() => {
    removeDom();
    vi.restoreAllMocks();
  });

  const scrim = () => shop.root as HTMLElement;
  const el = (selector: string) => {
    const found = scrim().querySelector<HTMLElement>(selector);
    expect(found, selector).not.toBeNull();
    return found!;
  };

  it.each([
    ['ArrowDown from the first row', 0, 'ArrowDown', '1'],
    ['ArrowUp from the second row', 1, 'ArrowUp', '0'],
    ['ArrowDown at the last row (selection stays)', 2, 'ArrowDown', '2'],
  ])('follows the moved selection: %s', (_name, from, arrow, to) => {
    if (from > 0) for (let i = 0; i < from; i++) shop.handleKeyDown(key('ArrowDown'), engine);
    const row = el(`[data-row="${from}"]`);
    row.focus();
    shop.handleKeyDown(key(arrow), engine);
    if (from !== Number(to)) expect(row.isConnected).toBe(false); // the redraw replaced it
    expect(doc.activeElement).not.toBe(doc.body);
    expect(doc.activeElement?.getAttribute('data-row')).toBe(to);
    expect(doc.activeElement?.className).toContain('is-selected');
    expect(scrim().contains(doc.activeElement)).toBe(true);
  });

  it('moves focus to a row that a click selected', () => {
    el('[data-row="0"]').focus();
    el('[data-row="2"]').click();
    expect(doc.activeElement?.getAttribute('data-row')).toBe('2');
  });

  it('follows the moved selection on a service panel: the sage\'s choices', () => {
    const pack = engine.player.inventory.primaryPack;
    for (const id of ['spear', 'boots', 'ring']) {
      pack.addItem(new Item({ id, name: id, category: 'weapon', weight: 500, bulk: 300, quality: 'normal', identified: false, value: 50 }));
    }
    shop.close();
    shop.open(new NPC({ id: 'npc_sage', name: 'Sage', position: { x: 6, y: 5 }, role: 'sage', dialogText: 'Ask.' }), null, engine);
    const first = el('[data-choice="0"]');
    first.focus();
    shop.handleKeyDown(key('ArrowDown'), engine);
    expect(first.isConnected).toBe(false);
    expect(doc.activeElement?.getAttribute('data-choice')).toBe('1');
    expect(doc.activeElement?.className).toContain('is-selected');
  });

  it('leaves focus on a control that is not a row when the selection moves', () => {
    el('#shop-trade').focus();
    shop.handleKeyDown(key('ArrowDown'), engine);
    expect(doc.activeElement?.id).toBe('shop-trade');
  });

  it('gives focus back to the same list tab and trade button after a list switch', () => {
    engine.player.inventory.primaryPack.addItem(ware('boot', 'Old Boot'));
    el('[data-act="tab-buy"]').focus();
    shop.handleKeyDown(key('s'), engine);
    expect(shop.activeTab).toBe('sell');
    expect(doc.activeElement?.getAttribute('data-act')).toBe('tab-buy');
    expect(scrim().contains(doc.activeElement)).toBe(true);

    el('#shop-trade').focus();
    shop.handleKeyDown(key('b'), engine);
    expect(doc.activeElement?.id).toBe('shop-trade');
    expect(scrim().contains(doc.activeElement)).toBe(true);
  });

  it('gives focus to the list, with nothing selected, when the focused row was sold out (D1-8)', () => {
    const pack = engine.player.inventory.primaryPack;
    pack.addItem(ware('axe', 'Spare Axe'));
    pack.addItem(ware('lantern', 'Old Lantern'));
    vi.mocked(engine.commandBus.dispatch).mockImplementation(() => {
      pack.removeItem('lantern');
      return { success: true, message: 'Sold.' };
    });
    shop.handleKeyDown(key('s'), engine);
    shop.handleKeyDown(key('ArrowDown'), engine);
    el('[data-row="1"]').focus();
    shop.handleKeyDown(key('Enter'), engine);
    expect(scrim().querySelector('[data-row="1"]')).toBeNull();
    expect(doc.activeElement).not.toBe(doc.body);
    expect(doc.activeElement?.getAttribute('data-list')).toBe('rows');
    expect(scrim().contains(doc.activeElement)).toBe(true);
    expect(scrim().querySelector('.shop-row.is-selected')).toBeNull();
    // The first arrow picks the row now standing where the sold one stood, and focus follows.
    shop.handleKeyDown(key('ArrowDown'), engine);
    expect(doc.activeElement?.getAttribute('data-row')).toBe('0');
    expect(doc.activeElement?.className).toContain('is-selected');
  });

  it('gives focus to the dialog itself when nothing like the focused control is left', () => {
    el('#shop-trade').focus();
    shop.handleKeyDown(key('s'), engine); // an empty pack: no rows, no trade button
    expect(scrim().querySelector('#shop-trade')).toBeNull();
    expect(doc.activeElement).toBe(scrim());
    expect(scrim().tabIndex).toBe(-1);
  });

  it('keeps focus on the dialog itself when it had it', () => {
    scrim().focus();
    shop.handleKeyDown(key('ArrowDown'), engine);
    expect(doc.activeElement).toBe(scrim());
  });

  it("never takes focus from another dialog's control outside the shop", () => {
    const other = doc.createElement('button');
    doc.body.appendChild(other);
    other.focus();
    shop.handleKeyDown(key('ArrowDown'), engine);
    shop.handleKeyDown(key('Enter'), engine);
    shop.handleKeyDown(key('s'), engine);
    expect(doc.activeElement).toBe(other);
  });

  it('passes focus on when the control it finds again is disabled', () => {
    const root = doc.createElement('div');
    doc.body.appendChild(root);
    root.innerHTML = '<button data-act="heal"></button><button class="shop-choice is-selected" data-choice="0"></button>';
    root.querySelector<HTMLElement>('[data-act="heal"]')!.focus();
    const mark = focusMark(root);
    root.innerHTML = '<button data-act="heal" disabled></button><button class="shop-choice is-selected" data-choice="0"></button>';
    restoreFocus(root, mark, '.shop-choice.is-selected');
    expect(doc.activeElement?.getAttribute('data-choice')).toBe('0');
  });
});

/**
 * A service panel (temple, sage) keeps focus on the Choose button its click rebuilt, and
 * the dialog let Enter and Space through: the browser clicked that button again on every
 * press and every auto-repeat, past the arming and repeat guard (R6-4).
 */
describe('Service panel: Enter or Space on a focused button', () => {
  let doc: Document;
  let engine: GameEngine;
  let shop: ShopDialog;
  let now: number;

  beforeEach(() => {
    doc = installDom();
    now = 0;
    vi.spyOn(Date, 'now').mockImplementation(() => (now += 1000));
    engine = new GameEngine({
      map: new GameMap(20, 20),
      player: new Player({ id: 'hero', name: 'Hero', position: { x: 5, y: 5 } }),
      floor: 0,
    });
    vi.spyOn(engine.commandBus, 'dispatch').mockReturnValue({ success: true, message: 'Done.' });
    shop = new ShopDialog();
    const priest = new NPC({ id: 'npc_priest', name: 'Priest', position: { x: 6, y: 5 }, role: 'priest', dialogText: 'Peace.' });
    shop.open(priest, null, engine);
  });

  afterEach(() => {
    removeDom();
    vi.restoreAllMocks();
  });

  const scrim = () => shop.root as HTMLElement;
  /** Counts the clicks an element gets from now on. */
  const clickCounter = (target: Element) => {
    let n = 0;
    target.addEventListener('click', () => n++);
    return () => n;
  };
  const press = (k: string, repeat = false) => {
    const event = { key: k, code: k === ' ' ? 'Space' : k, repeat, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    shop.handleKeyDown(event as unknown as KeyboardEvent, engine);
    return event;
  };

  it('keeps focus on the rebuilt offer button, and swallows Enter and Space so the browser does not click it', () => {
    const btn = scrim().querySelector<HTMLElement>('[data-act]');
    expect(btn).not.toBeNull();
    btn!.focus();
    // A redraw (as after a click on Choose) puts focus back on the rebuilt button...
    (shop as unknown as { render(): void }).render();
    expect(doc.activeElement?.hasAttribute('data-act')).toBe(true);
    // ...so the browser would turn Enter into a click on it unless the dialog swallows the key.
    expect(press('Enter').defaultPrevented).toBe(true);
    expect(press(' ').defaultPrevented).toBe(true);
  });

  it('presses the focused button once per key press, never on an auto-repeat', () => {
    const btn = scrim().querySelector<HTMLElement>('[data-act]')!;
    const clicks = clickCounter(btn);
    btn.focus();
    press('Enter');
    expect(clicks()).toBe(1);
    expect(press('Enter', true).defaultPrevented).toBe(true);
    expect(press(' ', true).defaultPrevented).toBe(true);
    expect(clicks()).toBe(1);
  });

  it('holds Enter back in the first moment after the dialog opened', () => {
    vi.mocked(Date.now).mockImplementation(() => now); // the clock stands still
    const btn = scrim().querySelector<HTMLElement>('[data-act]')!;
    const clicks = clickCounter(btn);
    btn.focus();
    expect(press('Enter').defaultPrevented).toBe(true);
    expect(clicks()).toBe(0);
  });

  it('presses nothing when focus is on the dialog itself or outside it', () => {
    const other = doc.createElement('button');
    doc.body.appendChild(other);
    const counts = [scrim().querySelector('[data-act]')!, scrim(), other].map(clickCounter);
    scrim().focus();
    press('Enter');
    other.focus();
    press('Enter');
    expect(counts.map((count) => count())).toEqual([0, 0, 0]);
  });
});
