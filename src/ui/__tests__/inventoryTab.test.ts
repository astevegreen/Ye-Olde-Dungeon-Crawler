import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { installDom, removeDom } from '../../../tests/setup/happyDom';
import { InventoryTab } from '../inventory/inventoryTab';
import { BURDENED_AT, COIN_BULK_CM3, COIN_VALUES, Companion, CoinItem, Container, GameEngine, GameMap, Item, ItemFactory, Player, formatCurrency, getMaxCarryWeight } from '../../engine';
import type { GameState } from '../characterMenu/gameState';

describe('InventoryTab', () => {
  let engine: GameEngine;
  let player: Player;
  let tab: InventoryTab;
  let el: HTMLElement;

  const state = (): GameState =>
    ({ engine, worldState: engine.worldState, player: engine.player, map: engine.map }) as unknown as GameState;

  beforeEach(() => {
    el = installDom().createElement('div');
    player = new Player({ id: 'hero', name: 'Hero', position: { x: 5, y: 5 } });
    engine = new GameEngine({ map: GameMap.createBoxRoom(10, 10), player });
    player.inventory.paperdoll.equip(new Item({ id: 'helm', name: 'Iron Helm', category: 'helmet', slot: 'head', weight: 1500, bulk: 400 }), 'head');
    player.inventory.primaryPack.addItem(new Item({ id: 'rope', name: 'Coil of Rope', category: 'misc', weight: 2500, bulk: 900 }));
    tab = new InventoryTab();
    tab.mount(el);
    tab.onActivate(state());
  });

  afterEach(() => {
    removeDom();
  });

  it('names every paperdoll slot in full, weighs in kg, and shows no stats strip', () => {
    const html = el.innerHTML;
    for (const def of player.inventory.paperdoll.getSlotDefinitions()) {
      expect(html).toContain(`<span class="inv-slot-name">${def.name}</span>`);
    }
    expect(html).not.toMatch(/>(HD|CK|NK|BLT|PRS)</);
    expect(html).toMatch(/\d+(\.\d+)? \/ \d+(\.\d+)? kg/);
    expect(html).not.toMatch(/\bSTR:|\bATK:|\bDEF:/);
    expect(html).toContain('Coil of Rope');
  });

  it('compares effects as well as stats on the hover card (AI playtest round 9)', () => {
    const helm = (id: string, effect: string) =>
      new Item({
        id, name: id, category: 'helmet', slot: 'head', weight: 1500, bulk: 400, identified: true,
        modifiers: [{ id: effect, name: effect, alignment: 'positive', category: 'enchanted', description: `${effect}: does something.` }],
      });
    player.inventory.paperdoll.unequip('head');
    player.inventory.paperdoll.equip(helm('worn', 'Blessed'), 'head');
    player.inventory.primaryPack.addItem(helm('found', 'Enchanted'));
    tab.onActivate(state());
    el.querySelectorAll('[data-panel="backpack"] [data-cell]').forEach((cell) => cell.dispatchEvent(new Event('mouseenter')));
    const card = el.querySelector('.inv-hover')!.textContent;
    expect(card).toContain('same stats');
    expect(card).toContain('Adds: Enchanted');
    expect(card).toContain('Gives up: Blessed: does something.');
  });

  it('compares what two belts hold on the hover card (AI playtest rounds 12-13)', () => {
    const belt = (id: string, maxSlots: number, room: number) =>
      new Container({ id, name: id, category: 'container', containerType: 'belt', slot: 'waist', weight: 100, bulk: 100, maxSlots, maxWeightCapacity: room, maxBulkCapacity: room, identified: true });
    player.inventory.paperdoll.unequip('waist');
    player.inventory.paperdoll.equip(belt('worn', 2, 1000), 'waist');
    player.inventory.primaryPack.addItem(belt('found', 5, 3000));
    tab.onActivate(state());
    el.querySelectorAll('[data-panel="backpack"] [data-cell]').forEach((cell) => cell.dispatchEvent(new Event('mouseenter')));
    const card = el.querySelector('.inv-hover')!.textContent;
    expect(card).toContain('Slots +3');
    expect(card).toMatch(/Holds \+2(\.0+)? kg/);
    expect(card).toContain('Room +2000 cm³');
    expect(card).not.toContain('same stats');
  });

  it("shows the companion's portrait above its pack only when the pack paints one", () => {
    engine.attachCompanion(
      new Companion({
        id: 'hound',
        name: 'Garm',
        position: { x: 6, y: 5 },
        stats: { hp: 20, maxHp: 20, attack: 5, defense: 1 },
        speed: 100,
        companionDefinitionId: 'test_hound',
        packWeightCapacity: 10000,
        packBulkCapacity: 8000,
      })
    );
    const portrait = '<canvas class="inv-companion-portrait"';
    tab.controller.setColumn3View('companion');
    expect(el.innerHTML).toContain('Garm carries nothing.');
    expect(el.innerHTML).not.toContain(portrait);

    const asked: string[] = [];
    const drawn = new InventoryTab({ hasPortrait: (who) => (asked.push(who.name), true) });
    drawn.mount(el);
    drawn.onActivate(state());
    expect(el.innerHTML).not.toContain(portrait);
    drawn.controller.setColumn3View('companion');
    expect(el.innerHTML).toContain(portrait);
    expect(asked).toContain('Garm');
  });

  it("draws the pack's figure behind the paperdoll slots, once (N6, tracker 4.7)", () => {
    const figures = el.innerHTML.match(/<i class="ui-icon inv-doll-figure" data-icon="doll"/g) ?? [];
    expect(figures).toHaveLength(1);
    // Behind the slots: the first thing in the slot grid.
    expect(el.innerHTML).toMatch(/<div class="inv-doll">\s*<i class="ui-icon inv-doll-figure"/);
  });

  it('drags a stack under its interface name, not the engine\'s "(5x)" tag', () => {
    player.inventory.primaryPack.addItem(new Item({ id: 'torches', name: 'Torch', category: 'misc', weight: 100, bulk: 50, quantity: 5, identified: true }));
    tab.onActivate(state());
    const cell = Array.from(el.querySelectorAll<HTMLElement>('[data-cell]')).find((c) => c.innerHTML.includes('Torch'));
    expect(cell).toBeDefined();
    const data: Record<string, string> = {};
    const event = new Event('dragstart', { bubbles: true, cancelable: true });
    Object.assign(event, { dataTransfer: { setData: (type: string, value: string) => (data[type] = value), effectAllowed: '' } });
    cell!.dispatchEvent(event);
    expect(data['text/plain']).toBe('Torch ×5');
  });

  it.each([
    ['a count of coins against the room', 62, 300, '62 / 300 coins'],
    ['the thousands separator', 62, 1000, '62 / 1,000 coins'],
    ['the singular', 1, 1, '1 / 1 coin'],
  ])('reads the purse as %s, not as money', (_name, held, capacity, expected) => {
    player.inventory.paperdoll.equip(ItemFactory.createCoinPurse('purse'), 'purse');
    const purse = player.inventory.purse!;
    Object.defineProperty(purse, 'maxBulkCapacity', { value: capacity * COIN_BULK_CM3 });
    player.inventory.storeItem(new CoinItem({ id: 'copper', denomination: 'copper', count: held }));
    tab.onActivate(state());
    expect(/<dt>Purse<\/dt><dd class="ui-num">([^<]*)</.exec(el.innerHTML)?.[1]).toBe(expected);
  });

  it('shows the +N badge on a worn item only once it is identified', () => {
    player.inventory.paperdoll.equip(
      new Item({ id: 'ring', name: 'Band', category: 'ring', slot: 'fingerLeft', weight: 20, bulk: 10, enchantmentLevel: 3, identified: false }),
      'fingerLeft'
    );
    tab.onActivate(state());
    expect(el.innerHTML).not.toContain('inv-plus');
    player.inventory.paperdoll.getItem('fingerLeft')!.identified = true;
    tab.onActivate(state());
    expect(el.innerHTML).toContain('>+3</span>');
  });

  it('marks an identified +N on its pack cell and details line, never in the name', () => {
    player.inventory.primaryPack.addItem(
      new Item({ id: 'blade', name: 'Iron Dagger', category: 'weapon', weight: 500, bulk: 100, enchantmentLevel: 2, identified: true })
    );
    tab.onActivate(state());
    expect(el.innerHTML).toContain('inv-cell-plus');
    expect(el.innerHTML).toContain('>+2</span>');
    expect(el.innerHTML).not.toContain('Iron Dagger +2');
  });

  it('shows the selected item beside the lists, and says Esc backs out of it', () => {
    expect(tab.footer().escLabel).toBe('close');
    tab.controller.selectCell('backpack', 0);
    expect(el.innerHTML).toContain('inv-detail-name');
    expect(el.innerHTML).toContain('2.5 kg');
    expect(tab.footer().escLabel).toBe('back');
  });

  it('claims Tab for its panels and enters on the last one from Shift+Tab', () => {
    expect(tab.claimsTabKey).toBe(true);
    tab.onActivate(state(), 'backward');
    expect(tab.controller.inspector.focusedPanel).toBe('inspector');
  });
  const torches = () => new Item({ id: 'torches', name: 'Torch', category: 'misc', weight: 100, bulk: 50, quantity: 5, identified: true });
  const stepper = (delta: number) => el.querySelector<HTMLButtonElement>(`[data-split="${delta}"]`)!;

  it('keeps focus on a split window button when a stepper reaches its limit, never on OK', () => {
    document.body.appendChild(el);
    const stack = torches();
    player.inventory.primaryPack.addItem(stack);
    tab.onActivate(state());
    tab.controller.splitDialog = { item: stack, amount: 3, maxQuantity: 5, mode: 'split' };
    (tab as unknown as { render(): void }).render();
    stepper(1).focus();
    stepper(1).click(); // 4: the most a split can take off five
    expect(stepper(1).disabled).toBe(true);
    expect(document.activeElement).toBe(stepper(-1));
  });

  it("acts on an even click only, so a quick third click leaves what moved into the cell alone", () => {
    const activate = vi.spyOn(tab.controller, 'activateCell').mockImplementation(() => {});
    const click = (detail: number) => el.querySelector('[data-cell]')!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }));
    click(2);
    click(3);
    expect(activate).toHaveBeenCalledTimes(1);
  });

  it('guards a worn slot against a triple click the same way', () => {
    const activate = vi.spyOn(tab.controller, 'activateSlot').mockImplementation(() => {});
    const click = (detail: number) => el.querySelector('[data-slot]')!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }));
    click(2);
    click(3);
    expect(activate).toHaveBeenCalledTimes(1);
  });

  it('takes the number pad Enter as Enter in the split window', () => {
    const stack = torches();
    player.inventory.primaryPack.addItem(stack);
    tab.controller.splitDialog = { item: stack, amount: 2, maxQuantity: 5, mode: 'split' };
    expect(tab.controller.handleKeyDown({ code: 'NumpadEnter', preventDefault: () => {} } as unknown as KeyboardEvent)).toBe(true);
    expect(tab.controller.splitDialog).toBeNull();
  });

  // AI playtest round 2: testers read the purse's coin count as their money.
  it('shows what every coin the hero holds is worth, purse and pack alike, beside the purse', () => {
    player.inventory.paperdoll.equip(ItemFactory.createCoinPurse('purse'), 'purse');
    player.inventory.storeItem(new CoinItem({ id: 'gold', denomination: 'gold', count: 3 }));
    player.inventory.primaryPack.addItem(new CoinItem({ id: 'silver', denomination: 'silver', count: 4 }));
    tab.onActivate(state());
    const money = /<dt>Money<\/dt><dd class="ui-num">([^<]*)</.exec(el.innerHTML)?.[1];
    expect(money).toBe(formatCurrency(3 * COIN_VALUES.gold + 4 * COIN_VALUES.silver));
    expect(el.innerHTML.indexOf('<dt>Money</dt>')).toBeLessThan(el.innerHTML.indexOf('<dt>Purse</dt>'));
  });

  it('marks where Burdened begins on the weight bar', () => {
    const tick = el.querySelector<HTMLElement>('.inv-load-tick.is-warn');
    expect(tick?.style.left).toBe(`${BURDENED_AT * 100}%`);
    expect(tick?.title).toBe('Burdened past here');
    expect(el.querySelectorAll('.inv-load-tick')).toHaveLength(2);
  });

  it('tags only an empty slot is-empty, the class its faint, dashed style hangs on', () => {
    expect(el.querySelector('[data-slot-id="head"]')?.classList.contains('is-empty')).toBe(false);
    expect(el.querySelector('[data-slot-id="feet"]')?.classList.contains('is-empty')).toBe(true);
  });

  it('limits the load by the Strength the hero carries with', () => {
    vi.spyOn(player, 'carryStrength', 'get').mockReturnValue(player.strength * 2);
    expect(tab.controller.load().maxGrams).toBe(getMaxCarryWeight(player.strength * 2));
  });

});
