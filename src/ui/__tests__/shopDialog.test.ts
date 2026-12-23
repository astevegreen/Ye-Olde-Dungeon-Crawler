import { describe, it, expect, beforeEach, afterEach, vi, type MockInstance } from 'vitest';
import {
  Companion,
  Container,
  GameEngine,
  GameMap,
  Item,
  Merchant,
  NPC,
  Player,
  addCoinsToContainer,
  formatCurrency,
  getMaxCarryWeight,
  getPlayerTotalCp,
  getItemSellPrice,
  type GameContentManifest,
  type NpcRole,
} from '../../engine';
import { COTW_PACTS } from '../../content/cotw/pacts';
import { COTW_GRIMOIRES } from '../../content/cotw/grimoires';
import { cotwManifest } from '../../content/cotw';
import { ShopDialog } from '../shop/shopDialog';
import { formatLoad } from '../units';
import { installDom, removeDom } from '../../../tests/setup/happyDom';
import { servicePanelFor, servicePanelHtml, type ShopAction } from '../shop/shopPanels';

// These run on a happy-dom page (tests/setup/happyDom.ts): the dialog renders into the real #app.

const key = (k: string, repeat = false) => ({ key: k, code: k, repeat, preventDefault: () => {} }) as unknown as KeyboardEvent;

// The dialog ignores trading keys for a moment after it opens (R-ui-7). Each read of the
// clock moves it on a second, so the other tests' keys land well after that; the R-ui-7
// tests stop it and move it by hand.
let now = 0;
let tick = 1000;

function testEngine(): GameEngine {
  return new GameEngine({
    map: new GameMap(20, 20),
    player: new Player({ id: 'hero', name: 'Hero', position: { x: 5, y: 5 } }),
    floor: 0,
  });
}

function npc(role: NpcRole, dialogText = 'Well met, traveler.'): NPC {
  return new NPC({ id: `npc_${role}`, name: `Test ${role}`, position: { x: 6, y: 5 }, role, dialogText });
}

function ware(id: string, name: string): Item {
  return new Item({ id, name, category: 'misc', weight: 800, bulk: 600, quality: 'normal', identified: true, value: 5 });
}

describe('ShopDialog', () => {
  let doc: Document;
  let engine: GameEngine;
  let dispatch: MockInstance<GameEngine['commandBus']['dispatch']>;

  beforeEach(() => {
    doc = installDom();
    const app = doc.createElement('div');
    app.id = 'app';
    doc.body.appendChild(app);
    now = 0;
    tick = 1000;
    vi.spyOn(Date, 'now').mockImplementation(() => (now += tick));
    engine = testEngine();
    dispatch = vi.spyOn(engine.commandBus, 'dispatch').mockReturnValue({ success: true, message: 'Done.' });
  });

  afterEach(() => {
    removeDom();
    vi.restoreAllMocks();
  });

  const html = () => doc.getElementById('shop-dialog')?.innerHTML ?? '';
  const commandTypes = () => dispatch.mock.calls.map((c) => (c[0] as { type: string }).type);

  // Each offer's key must reach its own command, so a swapped wiring fails here.
  const EXPECTED: Partial<Record<ShopAction, string>> = {
    cleanse: 'temple_cleanse',
    heal: 'temple_heal',
    identify: 'sage_identify',
    advise: 'sage_advisory',
    compact: 'bank_compact',
    stash: 'bank_stash',
    take: 'bank_withdraw',
    revive: 'trainer_revive_companion',
    teach: 'trainer_teach_skill',
  };

  const hound = () =>
    new Companion({
      id: 'hound',
      name: 'Garm',
      position: { x: 6, y: 5 },
      stats: { hp: 20, maxHp: 20, attack: 5, defense: 1 },
      speed: 100,
      companionDefinitionId: 'test_hound',
      packWeightCapacity: 10000,
      packBulkCapacity: 8000,
    });

  for (const role of ['priest', 'banker', 'trainer'] as NpcRole[]) {
    it(`runs each ${role} offer from its own key`, () => {
      // Loose copper, so the banker has something to exchange.
      addCoinsToContainer(engine.player.inventory.primaryPack, 'copper', 50);
      // The trainer revives only a fallen companion.
      if (role === 'trainer') engine.deadCompanionRecord = hound();
      const shop = new ShopDialog();
      const who = npc(role);
      shop.open(who, null, engine);
      const offers = servicePanelFor(engine, who)!.offers.filter((o) => !o.disabled);
      expect(offers.length).toBeGreaterThan(0);
      for (const offer of offers) {
        dispatch.mockClear();
        shop.handleKeyDown(key(offer.key.toLowerCase()), engine);
        expect(commandTypes(), `${role} ${offer.key}`).toEqual([EXPECTED[offer.act]]);
      }
    });
  }

  it("keeps the hero's things at the bank: → lists the pack, D deposits the chosen item, → again lists what is kept", () => {
    dispatch.mockRestore();
    engine.player.inventory.primaryPack.addItem(ware('w1', 'Spare Axe'));
    engine.player.inventory.primaryPack.addItem(ware('w2', 'Old Lantern'));
    addCoinsToContainer(engine.player.inventory.primaryPack, 'copper', 50);
    const shop = new ShopDialog();
    shop.open(npc('banker'), null, engine);
    expect(shop.serviceView).toBe('');
    shop.handleKeyDown(key('ArrowRight'), engine);
    expect(shop.serviceView).toBe('stash');
    // Coins aren't kept: they are the exchange's.
    expect(html()).toContain('Spare Axe');
    expect(html()).not.toContain('Copper');
    shop.handleKeyDown(key('ArrowDown'), engine);
    shop.handleKeyDown(key('d'), engine);
    expect(engine.player.inventory.findItemById('w2')).toBeUndefined();
    expect(html()).toContain('1</b> of');
    shop.handleKeyDown(key('ArrowRight'), engine);
    expect(shop.serviceView).toBe('take');
    expect(html()).toContain('Old Lantern');
    shop.handleKeyDown(key('t'), engine);
    expect(engine.player.inventory.findItemById('w2')).toBeDefined();
  });

  it("ignores a service's key held into the dialog, or pressed in its first moment (R-ui-7)", () => {
    tick = 0;
    const shop = new ShopDialog();
    shop.open(npc('priest'), null, engine);
    // Vi H (move west) held into the priest is his Heal.
    shop.handleKeyDown(key('h'), engine);
    now += 300;
    shop.handleKeyDown(key('h', true), engine);
    expect(dispatch).not.toHaveBeenCalled();
    shop.handleKeyDown(key('h'), engine);
    expect(commandTypes()).toEqual(['temple_heal']);
  });

  it("teaches the companion skills the pack lists, and offers none it doesn't (R-ui-18)", () => {
    expect(servicePanelFor(engine, npc('trainer'))!.offers.some((o) => o.act === 'teach')).toBe(false);
    const base = testEngine().manifest;
    const taught = new GameEngine({
      map: new GameMap(20, 20),
      player: new Player({ id: 'hero', name: 'Hero', position: { x: 5, y: 5 } }),
      floor: 0,
      manifest: {
        ...base,
        town: { ...base.town, services: { trainerSkills: [{ id: 'test_song', name: 'Test Song', description: 'Sings the pack on.' }] } },
      } as GameContentManifest,
    });
    taught.attachCompanion(hound());
    const sent = vi.spyOn(taught.commandBus, 'dispatch').mockReturnValue({ success: true, message: 'Done.' });
    const shop = new ShopDialog();
    shop.open(npc('trainer'), null, taught);
    expect(html()).toContain('Teach Test Song');
    expect(html()).toContain('Sings the pack on.');
    shop.handleKeyDown(key('w'), taught);
    expect(sent.mock.calls.map((c) => c[0])).toEqual([
      { type: 'trainer_teach_skill', payload: { skillId: 'test_song', skillName: 'Test Song' } },
    ]);
  });

  it('greys out the trainer offers that cannot apply, and frees them when they can', () => {
    const base = testEngine().manifest;
    const make = () =>
      new GameEngine({
        map: new GameMap(20, 20),
        player: new Player({ id: 'hero', name: 'Hero', position: { x: 5, y: 5 } }),
        floor: 0,
        manifest: {
          ...base,
          town: { ...base.town, services: { trainerSkills: [{ id: 'test_song', name: 'Test Song', description: 'Sings the pack on.' }] } },
        } as GameContentManifest,
      });
    const state = (e: GameEngine) => Object.fromEntries(servicePanelFor(e, npc('trainer'))!.offers.map((o) => [o.act, o.disabled]));

    const none = make();
    expect(state(none)).toEqual({ revive: true, teach: true });

    const alive = make();
    alive.attachCompanion(hound());
    expect(state(alive)).toEqual({ revive: true, teach: false });
    alive.companion!.unlockSkill('test_song');
    expect(state(alive)).toEqual({ revive: true, teach: true });

    const fallen = make();
    fallen.deadCompanionRecord = hound();
    expect(state(fallen)).toEqual({ revive: false, teach: true });
  });

  it('shows no purse or pack in the window of a townsperson who only talks', () => {
    const shop = new ShopDialog();
    shop.open(npc('priest'), null, engine);
    expect(html()).toContain('shop-purse');
    shop.open(npc('villager'), null, engine);
    expect(html()).not.toContain('shop-purse');
  });

  it("leaves a disabled offer's key inert (nothing to identify)", () => {
    const shop = new ShopDialog();
    shop.open(npc('sage'), null, engine);
    shop.handleKeyDown(key('i'), engine);
    expect(dispatch).not.toHaveBeenCalled();
    shop.handleKeyDown(key('a'), engine);
    expect(commandTypes()).toEqual(['sage_advisory']);
  });

  it('identifies the item the hero chooses, not the first one in the pack (N25)', () => {
    const unknown = (id: string, category: 'weapon' | 'boots' | 'ring') =>
      new Item({ id, name: id, category, weight: 500, bulk: 300, quality: 'normal', identified: false, value: 50 });
    const pack = engine.player.inventory.primaryPack;
    for (const item of [unknown('spear', 'weapon'), unknown('boots', 'boots'), unknown('ring', 'ring')]) pack.addItem(item);
    // A container is never identified, so the sage doesn't offer it (or charge for it).
    pack.addItem(new Item({ id: 'frame', name: 'Tool-Frame', category: 'container', weight: 900, bulk: 900, quality: 'normal', identified: false, value: 50 }));

    const shop = new ShopDialog();
    shop.open(npc('sage'), null, engine);
    expect(html().match(/data-choice=/g)).toHaveLength(3);
    expect(html()).not.toContain('Tool-Frame');
    shop.handleKeyDown(key('ArrowDown'), engine);
    shop.handleKeyDown(key('ArrowDown'), engine);
    shop.handleKeyDown(key('ArrowDown'), engine); // stays on the last row
    expect(html()).toMatch(/is-selected[^>]*data-choice="2"/);
    shop.handleKeyDown(key('i'), engine);
    const sent = dispatch.mock.calls.map((c) => c[0] as { type: string; payload?: { item?: Item } });
    expect(sent.map((c) => [c.type, c.payload?.item?.id])).toEqual([['sage_identify', 'ring']]);
  });

  it.each([
    ['banker', 'stash', true],
    ['sage', 'items', false],
  ] as const)('lists a stack as "Name ×N" for the %s', (role, view, identified) => {
    engine.player.inventory.primaryPack.addItem(new Item({ id: 't', name: 'Torch', category: identified ? 'misc' : 'weapon', weight: 100, bulk: 50, quantity: 5, quality: 'normal', identified, value: 5 }));
    const list = servicePanelFor(engine, npc(role), 0, view)!.choices!.join('');
    expect(list).toContain('×5');
    expect(list).not.toContain('5x');
  });

  it('lets only the pact keeper seal and renounce pacts, one number key each', () => {
    const keeperEngine = new GameEngine({
      map: new GameMap(20, 20),
      player: new Player({ id: 'hero', name: 'Hero', position: { x: 5, y: 5 } }),
      floor: 0,
      manifest: { ...testEngine().manifest, pacts: COTW_PACTS, pactKeeperNpcId: 'npc_sage' } as GameContentManifest,
    });
    const keeperDispatch = vi.spyOn(keeperEngine.commandBus, 'dispatch').mockReturnValue({ success: true, message: 'Sealed.' });
    expect(servicePanelFor(engine, npc('sage'))!.offers.some((o) => o.act === 'pact')).toBe(false);

    const shop = new ShopDialog();
    shop.open(npc('sage'), null, keeperEngine);
    // The pacts have a tab of their own, away from the sage's other list.
    expect(html()).toContain('data-arg="pacts"');
    expect(html()).not.toContain('Seal the Pact of the Blood Moon');
    shop.handleKeyDown(key('ArrowRight'), keeperEngine);
    expect(shop.serviceView).toBe('pacts');
    expect(html()).toContain('Seal the Pact of the Blood Moon');
    shop.handleKeyDown(key('2'), keeperEngine);
    expect(keeperDispatch.mock.calls.map((c) => c[0])).toEqual([{ type: 'pact_toggle', payload: { pactId: COTW_PACTS[1].id } }]);
  });

  it("keeps the pact keeper's pacts as the last tab, after the lists he keeps, and the others without it", () => {
    const keeperEngine = new GameEngine({
      map: new GameMap(20, 20),
      player: new Player({ id: 'hero', name: 'Hero', position: { x: 5, y: 5 } }),
      floor: 0,
      manifest: cotwManifest,
    });
    const keeper = new NPC({ id: cotwManifest.pactKeeperNpcId!, name: 'Keeper', position: { x: 6, y: 5 }, role: 'sage', dialogText: 'Hail.' });
    const tabs = (view = '') => servicePanelFor(keeperEngine, keeper, 0, view)!.views!.map((v) => v.id);
    expect(tabs()).toEqual(['items', 'study', 'rumors', 'pacts']);

    const pacts = servicePanelFor(keeperEngine, keeper, 0, 'pacts')!;
    expect(pacts.view).toBe('pacts');
    expect(pacts.offers.every((o) => o.act === 'pact')).toBe(true);
    expect(pacts.choices).toBeUndefined();
    expect(servicePanelFor(keeperEngine, keeper)!.offers.some((o) => o.act === 'pact')).toBe(false);
    // Another sage keeps his lists, with no Pacts tab.
    expect(servicePanelFor(keeperEngine, npc('sage'))!.views!.map((v) => v.id)).toEqual(['items', 'study', 'rumors']);
  });

  it('tells the HUD after a service ran, and not for a move through the lists (a click gets no keys\' refresh)', () => {
    const onServed = vi.fn();
    const shop = new ShopDialog({ onServed });
    shop.open(npc('priest'), null, engine);
    shop.handleKeyDown(key('Tab'), engine);
    expect(onServed).not.toHaveBeenCalled();
    shop.run('heal', engine);
    expect(onServed).toHaveBeenCalledTimes(1);
  });

  it("puts the last result under the greeting, above the offers it answers", () => {
    const shop = new ShopDialog();
    shop.open(npc('priest'), null, engine);
    shop.run('heal', engine);
    const markup = html();
    const status = markup.indexOf('class="shop-status is-good"');
    expect(status).toBeGreaterThan(markup.indexOf('shop-greet'));
    expect(status).toBeLessThan(markup.indexOf('shop-service'));
    expect(markup).toContain('Done.');
  });

  it('holds no result line for a townsperson with nothing to sell or do', () => {
    new ShopDialog().open(npc('guard'), null, engine);
    expect(html()).not.toContain('shop-status');
    new ShopDialog().open(npc('priest'), null, engine);
    expect(html()).toContain('shop-status');
  });

  it('seals a pact through the command bus, and renounces it the second time', () => {
    const keeperEngine = new GameEngine({
      map: new GameMap(20, 20),
      player: new Player({ id: 'hero', name: 'Hero', position: { x: 5, y: 5 } }),
      floor: 0,
      manifest: { ...testEngine().manifest, pacts: COTW_PACTS } as GameContentManifest,
    });
    const id = COTW_PACTS[0].id;
    expect(keeperEngine.commandBus.dispatch({ type: 'pact_toggle', payload: { pactId: id } }).message).toBe(`Sealed: ${COTW_PACTS[0].name}.`);
    expect(keeperEngine.pacts.isPactActive(id)).toBe(true);
    expect(keeperEngine.commandBus.dispatch({ type: 'pact_toggle', payload: { pactId: id } }).message).toBe(`Renounced: ${COTW_PACTS[0].name}.`);
    expect(keeperEngine.pacts.isPactActive(id)).toBe(false);
    expect(keeperEngine.commandBus.dispatch({ type: 'pact_toggle', payload: { pactId: 'nope' } }).success).toBe(false);
  });

  it('greets with a 40-pixel picture, or the size a portrait pack asks for', () => {
    new ShopDialog().open(npc('sage'), null, engine);
    expect(html()).toContain('style="--shop-portrait: 40px"');
    expect(html()).toContain('<canvas class="shop-portrait" width="40" height="40"');
    new ShopDialog({ portraitPx: () => 96 }).open(npc('sage'), null, engine);
    expect(html()).toContain('style="--shop-portrait: 96px"');
    expect(html()).toContain('<canvas class="shop-portrait" width="96" height="96"');
  });

  it("opens the bestiary from the sage's B, which the canvas shop read as its Buy tab", () => {
    const shop = new ShopDialog();
    const onOpenCompendium = vi.fn();
    shop.onOpenCompendium = onOpenCompendium;
    shop.open(npc('sage'), null, engine);
    shop.handleKeyDown(key('b'), engine);
    expect(onOpenCompendium).toHaveBeenCalledTimes(1);
    expect(shop.isOpen).toBe(false);
  });

  it('closes on Escape, tells the stack, and swallows other keys while open', () => {
    const shop = new ShopDialog();
    const onClose = vi.fn();
    shop.onClose = onClose;
    shop.open(npc('guard'), null, engine);
    expect(shop.handleKeyDown(key('q'), engine)).toBe(true);
    expect(shop.handleKeyDown(key('Escape'), engine)).toBe(true);
    expect(shop.isOpen).toBe(false);
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(shop.handleKeyDown(key('q'), engine)).toBe(false);
  });

  describe('merchant', () => {
    const merchant = () =>
      new Merchant('shop', 'Trader', 'General Store', 'general', 'Welcome!', [
        ware('torch', 'Wooden Torch'),
        ware('bread', 'Travel Bread'),
        ware('rope', 'Rope'),
      ]);

    it('buys the selected item by its id with Enter; a number picks its row and buys nothing until Enter', () => {
      const shop = new ShopDialog();
      shop.open(npc('merchant'), merchant(), engine);
      shop.handleKeyDown(key('ArrowDown'), engine);
      shop.handleKeyDown(key('Enter'), engine);
      shop.handleKeyDown(key('3'), engine);
      expect(commandTypes()).toEqual(['buy_item']);
      shop.handleKeyDown(key('9'), engine); // no ninth row: the pick stays
      shop.handleKeyDown(key('Enter'), engine);
      const ids = dispatch.mock.calls.map((c) => (c[0] as unknown as { payload: { itemIndex: string } }).payload.itemIndex);
      expect(commandTypes()).toEqual(['buy_item', 'buy_item']);
      expect(ids).toEqual(['bread', 'rope']);
    });

    it('stacks identical goods into one row with a count, and a trade takes one of them', () => {
      const shop = new ShopDialog();
      const stocked = new Merchant('shop', 'Trader', 'General Store', 'general', 'Welcome!', [
        ware('torch-1', 'Wooden Torch'),
        ware('torch-2', 'Wooden Torch'),
        ware('torch-3', 'Wooden Torch'),
        ware('bread', 'Travel Bread'),
      ]);
      shop.open(npc('merchant'), stocked, engine);
      const markup = html();
      expect(markup.match(/data-row=/g)).toHaveLength(2);
      expect(markup).toContain('×3');
      expect(markup).toContain('price each');
      expect(doc.querySelector('[data-act="tab-buy"] .ui-faint')?.textContent).toBe('2'); // the count is of rows
      for (const row of ['2', '1']) {
        shop.handleKeyDown(key(row), engine);
        shop.handleKeyDown(key('Enter'), engine);
      }
      const ids = dispatch.mock.calls.map((c) => (c[0] as unknown as { payload: { itemIndex: string } }).payload.itemIndex);
      expect(ids).toEqual(['bread', 'torch-1']);
    });

    it('counts a stack once: two stacks of five torches read "×10", and a press moves one stack at its own price', () => {
      const torch = (id: string) => new Item({ id, name: 'Torch', category: 'misc', weight: 100, bulk: 50, quantity: 5, identified: true, value: 5 });
      const shop = new ShopDialog();
      shop.open(npc('merchant'), new Merchant('shop', 'Trader', 'General Store', 'general', 'Welcome!', [torch('t1'), torch('t2')]), engine);
      const markup = html();
      expect(markup).toContain('Torch ×10');
      expect(markup).toContain('price per 5');
      expect(markup).not.toContain('(5x)');
      expect(markup).toContain('Buy ×5 for');
      shop.handleKeyDown(key('Enter'), engine);
      expect((dispatch.mock.calls[0][0] as unknown as { payload: { itemIndex: string } }).payload.itemIndex).toBe('t1');
    });

    it('shows Pack (the backpack) and Load (all carried, over what pins the hero) and both follow a buy, a sell and a change of gear', () => {
      dispatch.mockRestore();
      const { player } = engine;
      const pack = player.inventory.primaryPack;
      addCoinsToContainer(pack, 'copper', 500);
      const shop = new ShopDialog();
      shop.open(npc('merchant'), merchant(), engine);
      // One row, "Pack <figure> · Load <figure>": a reader of the text hears both labels.
      const figures = () => /<dt>Pack<\/dt><dd[^>]*>([^<]*)<span[^>]*>· Load<\/span>([^<]*)<\/dd>/.exec(html());
      const read = (label: string) => figures()?.[label === 'Pack' ? 1 : 2].trim() ?? '';
      const expected = () => ({
        pack: formatLoad(pack.totalWeight(), pack.maxWeightCapacity),
        load: formatLoad(player.inventory.totalWeight(), getMaxCarryWeight(player.carryStrength)),
      });
      const shows = () => {
        const want = expected();
        expect({ pack: read('Pack'), load: read('Load') }).toEqual(want);
        return want;
      };
      const start = shows();
      shop.handleKeyDown(key('Enter'), engine);
      const bought = shows();
      expect(bought.pack).not.toBe(start.pack);
      expect(bought.load).not.toBe(start.load);
      // Wearing a helm moves weight from nowhere into the Load only: the pack's figure stays.
      player.inventory.paperdoll.equip(new Item({ id: 'helm', name: 'Iron Helm', category: 'helmet', slot: 'head', weight: 1500, bulk: 400 }), 'head');
      shop.handleKeyDown(key('s'), engine);
      const worn = shows();
      expect(worn.pack).toBe(bought.pack);
      expect(worn.load).not.toBe(bought.load);
      shop.handleKeyDown(key('Enter'), engine);
      const sold = shows();
      expect(sold.pack).not.toBe(worn.pack);
      expect(sold.load).not.toBe(worn.load);
    });

    // AI playtest round 11, 4 of 4 testers: heavy armor went to the pack and slowed the hero at the counter.
    describe('putting on a purchase', () => {
      const helm = () => new Item({ id: 'helm', name: 'Iron Helm', category: 'helmet', slot: 'head', weight: 1500, bulk: 400, identified: true, value: 5 });
      const seller = (...stock: Item[]) => {
        dispatch.mockRestore();
        addCoinsToContainer(engine.player.inventory.primaryPack, 'copper', 500);
        const shop = new ShopDialog();
        shop.open(npc('merchant'), new Merchant('shop', 'Trader', 'General Store', 'general', 'Welcome!', stock), engine);
        return shop;
      };
      const offer = () => doc.querySelector<HTMLElement>('#shop-wear');
      const worn = () => engine.player.inventory.paperdoll.getItem('head')?.id;

      it.each([['W', false], ['its button', true]])('is offered beside the sale, and %s does it', (_how, click) => {
        const shop = seller(helm(), ware('rope', 'Rope'));
        expect(offer()).toBeNull();
        shop.handleKeyDown(key('Enter'), engine);
        expect(offer()?.textContent).toContain('Put it on');
        expect(worn()).toBeUndefined();
        if (click) offer()!.click();
        else shop.handleKeyDown(key('w'), engine);
        expect(worn()).toBe('helm');
        expect(shop.isOpen).toBe(true);
        expect(shop.statusMessage).toContain('Equipped');
        expect(offer()).toBeNull();
      });

      it('is not offered for what cannot be worn, nor after another trade or a change of list', () => {
        const shop = seller(ware('rope', 'Rope'), helm(), ware('cup', 'Cup'));
        shop.handleKeyDown(key('Enter'), engine);
        expect(offer()).toBeNull();
        shop.handleKeyDown(key('1'), engine);
        shop.handleKeyDown(key('Enter'), engine);
        expect(offer()).not.toBeNull();
        shop.handleKeyDown(key('s'), engine);
        expect(offer()).toBeNull();
        shop.handleKeyDown(key('w'), engine);
        expect(worn()).toBeUndefined();
      });

      it('stays offered when it is refused, beside the reason', () => {
        const shop = seller(helm());
        shop.handleKeyDown(key('Enter'), engine);
        vi.spyOn(engine.commandBus, 'dispatch').mockReturnValueOnce({ success: false, message: 'Your helmet will not come off.' });
        shop.handleKeyDown(key('w'), engine);
        expect(shop.statusMessage).toBe('Your helmet will not come off.');
        expect(offer()).not.toBeNull();
        shop.handleKeyDown(key('w'), engine);
        expect(worn()).toBe('helm');
      });

      it('ignores W held down', () => {
        const shop = seller(helm());
        shop.handleKeyDown(key('Enter'), engine);
        shop.handleKeyDown(key('w', true), engine);
        expect(worn()).toBeUndefined();
      });
    });

    it('says at what load the hero is slowed: half of what pins them', () => {
      new ShopDialog().open(npc('merchant'), merchant(), engine);
      expect(html()).toContain(`over ${getMaxCarryWeight(engine.player.carryStrength) / 2000} kg`);
    });

    it('keeps the trade button outside the description that scrolls', () => {
      new ShopDialog().open(npc('merchant'), merchant(), engine);
      expect(doc.querySelector('.shop-detail > .shop-detail-text .inv-desc')).not.toBeNull();
      expect(doc.querySelector('.shop-detail > #shop-trade')).not.toBeNull();
    });

    it('reads Load from the strength the hero carries with, so a carry-multiplier perk moves it', () => {
      dispatch.mockRestore();
      const shop = new ShopDialog();
      shop.open(npc('merchant'), merchant(), engine);
      const limit = () => /· Load<\/span>[^/]*\/ ([\d.]+) kg/.exec(html())?.[1];
      const plain = limit();
      engine.player.grantPerk({ id: 'ox', name: 'ox', description: 'ox', source: 'saga', effects: { carryMultiplier: 1.5 } } as Parameters<Player['grantPerk']>[0]);
      expect(getMaxCarryWeight(engine.player.carryStrength)).toBeGreaterThan(getMaxCarryWeight(engine.player.strength));
      shop.handleKeyDown(key('ArrowDown'), engine); // a redraw
      expect(limit()).not.toBe(plain);
      expect(limit()).toBe((getMaxCarryWeight(engine.player.carryStrength) / 1000).toString());
    });

    it('sells a stack whole: two stacks of unequal size are two rows, and the button names the amount it moves', () => {
      dispatch.mockRestore();
      const torch = (id: string, quantity: number) => new Item({ id, name: 'Torch', category: 'misc', weight: 100, bulk: 50, quantity, identified: true, value: 5 });
      engine.player.inventory.primaryPack.addItem(torch('t5', 5));
      engine.player.inventory.primaryPack.addItem(torch('t3', 3));
      const shop = new ShopDialog();
      shop.open(npc('merchant'), merchant(), engine);
      shop.handleKeyDown(key('s'), engine);
      const names = Array.from(html().matchAll(/class="bs-name[^"]*">([^<]*)</g), (m) => m[1].trim());
      expect(names).toEqual(expect.arrayContaining(['Torch ×5', 'Torch ×3']));
      expect(html()).toContain('price for all 5');
      const label = () => doc.getElementById('shop-trade')?.textContent ?? '';
      const row = names.indexOf('Torch ×5');
      (doc.querySelector(`[data-row="${row}"]`) as HTMLElement).click();
      expect(label()).toMatch(/^Sell ×5 for /);
      (doc.querySelector(`[data-row="${names.indexOf('Torch ×3')}"]`) as HTMLElement).click();
      expect(label()).toMatch(/^Sell ×3 for /);
    });

    describe('after a row sells out (D1-8)', () => {
      const stocked = () =>
        new Merchant('shop', 'Trader', 'General Store', 'general', 'Welcome!', [
          ware('a', 'Alpha Cap'),
          ware('b', 'Bravo Cap'),
          ware('b2', 'Bravo Cap'),
          ware('c', 'Charlie Cap'),
          ware('d', 'Delta Cap'),
        ]);
      // The real command bus: a buy takes the ware off the shelf, a sale puts it in the stock.
      const open = (merch = stocked()) => {
        dispatch.mockRestore();
        addCoinsToContainer(engine.player.inventory.primaryPack, 'copper', 200);
        const shop = new ShopDialog();
        shop.open(npc('merchant'), merch, engine);
        return shop;
      };
      const rowNames = () => Array.from(html().matchAll(/class="bs-name[^"]*">([^<]*)</g), (m) => m[1].trim());
      const selectedRow = () => /class="bs-row shop-row is-selected"[^>]*data-row="(\d+)"/.exec(html())?.[1];
      const button = () => /<button[^>]*id="shop-trade"[^>]*>/.exec(html())?.[0] ?? '';
      const coins = () => getPlayerTotalCp(engine.player);

      it.each([
        ['Enter', 'Enter'],
        ['Space', ' '],
      ])('buys nothing on a stray %s once the bought row is gone, and the rows close up', (_name, press) => {
        const shop = open();
        shop.handleKeyDown(key('ArrowDown'), engine);
        shop.handleKeyDown(key('ArrowDown'), engine);
        // Charlie Cap, row 2 (the two Bravo caps are one row): sells out on the first press.
        shop.handleKeyDown(key(press), engine);
        expect(rowNames()).toEqual(['Alpha Cap', 'Bravo Cap ×2', 'Delta Cap']);
        const purse = coins();
        expect(selectedRow()).toBeUndefined();
        shop.handleKeyDown(key(press), engine);
        shop.handleKeyDown(key('Enter'), engine);
        expect(coins()).toBe(purse);
        expect(rowNames()).toHaveLength(3);
      });

      it('shows no ware and names none on the button while nothing is selected, and the button does nothing', () => {
        const shop = open();
        shop.handleKeyDown(key('ArrowDown'), engine);
        shop.handleKeyDown(key('Enter'), engine);
        shop.handleKeyDown(key('Enter'), engine);
        expect(doc.querySelector('.shop-detail')?.textContent).not.toContain('Cap');
        expect(html()).toContain('Choose an item to see it here.');
        expect(button()).toContain('disabled');
        expect(doc.getElementById('shop-trade')?.textContent?.trim()).toMatch(/^Buy\s*Enter$|^Buy$/);
        expect(html()).not.toContain('role="option" aria-selected="true"');
        const purse = coins();
        (doc.getElementById('shop-trade') as HTMLElement).click();
        expect(coins()).toBe(purse);
      });

      it.each([
        ['Down picks the row now standing in its place', 'ArrowDown', '2', 'Delta Cap'],
        ['Up picks the one above it', 'ArrowUp', '1', 'Bravo Cap ×2'],
      ])('%s', (_name, arrow, row, name) => {
        const shop = open();
        shop.handleKeyDown(key('ArrowDown'), engine);
        shop.handleKeyDown(key('ArrowDown'), engine);
        shop.handleKeyDown(key('Enter'), engine); // Charlie Cap sells out from row 2
        shop.handleKeyDown(key(arrow), engine);
        expect(selectedRow()).toBe(row);
        expect(doc.querySelector('.shop-detail')?.textContent).toContain(name.replace(' ×2', ''));
      });

      it('keeps the selection while the row still has stock, so Enter buys a run of them', () => {
        const shop = open();
        shop.handleKeyDown(key('ArrowDown'), engine);
        shop.handleKeyDown(key('Enter'), engine);
        expect(rowNames()).toContain('Bravo Cap');
        expect(selectedRow()).toBe('1');
        shop.handleKeyDown(key('Enter'), engine);
        expect(rowNames()).toEqual(['Alpha Cap', 'Charlie Cap', 'Delta Cap']);
        expect(selectedRow()).toBeUndefined();
      });

      it('a number key or a click picks a row, and only Enter then buys it', () => {
        const shop = open();
        shop.handleKeyDown(key('ArrowDown'), engine);
        shop.handleKeyDown(key('Enter'), engine);
        shop.handleKeyDown(key('Enter'), engine); // Bravo gone, nothing selected
        (doc.querySelector('[data-row="2"]') as HTMLElement).click();
        expect(selectedRow()).toBe('2');
        expect(doc.getElementById('shop-trade')?.textContent).toContain('Buy for');
        shop.handleKeyDown(key('1'), engine);
        expect(rowNames()).toEqual(['Alpha Cap', 'Charlie Cap', 'Delta Cap']);
        expect(selectedRow()).toBe('0');
        shop.handleKeyDown(key('Enter'), engine); // Alpha Cap sells out
        expect(rowNames()).toEqual(['Charlie Cap', 'Delta Cap']);
      });

      it('handles the last row, an emptied list and a switch of lists', () => {
        const shop = open(new Merchant('shop', 'Trader', 'General Store', 'general', 'Welcome!', [ware('a', 'Alpha Cap'), ware('b', 'Bravo Cap')]));
        shop.handleKeyDown(key('ArrowDown'), engine);
        shop.handleKeyDown(key('Enter'), engine); // the last row sells out
        expect(rowNames()).toEqual(['Alpha Cap']);
        expect(selectedRow()).toBeUndefined();
        shop.handleKeyDown(key('ArrowDown'), engine); // the gap was past the end: the last row left
        expect(selectedRow()).toBe('0');
        shop.handleKeyDown(key('Enter'), engine);
        expect(html()).toContain('Sold out for now.');
        shop.handleKeyDown(key('Enter'), engine);
        shop.handleKeyDown(key('ArrowDown'), engine);
        shop.handleKeyDown(key('ArrowUp'), engine);
        expect(rowNames()).toEqual([]);
        // The Sell list starts at its top, and so does Buy when it is entered again.
        shop.handleKeyDown(key('s'), engine);
        expect(selectedRow()).toBe('0');
        shop.handleKeyDown(key('Enter'), engine);
        expect(html()).not.toContain('is-selected"');
        shop.handleKeyDown(key('b'), engine);
        expect(shop.selectedBuyIndex).toBe(0);
      });

      const clickRow = (index: number, detail: number) =>
        doc.querySelector(`[data-row="${index}"]`)!.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }));

      it('trades on an even click count only: a quick third click on what moved into a sold-out row only selects', () => {
        const shop = open();
        clickRow(0, 1);
        expect(selectedRow()).toBe('0');
        const purse = coins();
        clickRow(0, 2); // Alpha Cap has one in stock: it sells out
        expect(rowNames()).toEqual(['Bravo Cap ×2', 'Charlie Cap', 'Delta Cap']);
        const afterDouble = coins();
        expect(afterDouble).toBeLessThan(purse);
        clickRow(0, 3);
        expect(coins()).toBe(afterDouble);
        expect(selectedRow()).toBe('0');
        clickRow(0, 4); // repeated double-clicks still buy a run
        expect(coins()).toBeLessThan(afterDouble);
        expect(shop.isOpen).toBe(true);
      });

      it('lands Down on the ware that really follows the gap when junk above it was sold too', () => {
        const junk = (id: string, name: string) => Object.assign(ware(id, name), { junk: true });
        const shop = open(new Merchant('shop', 'Trader', 'General Store', 'general', 'Welcome!', []));
        const pack = engine.player.inventory.primaryPack;
        for (const item of [junk('a', 'Aged Boot'), junk('b', 'Bent Nail'), ware('c', 'Clean Cloak'), ware('d', 'Dull Dagger')]) pack.addItem(item);
        shop.handleKeyDown(key('s'), engine);
        shop.handleKeyDown(key('ArrowDown'), engine); // Bent Nail
        shop.handleKeyDown(key('j'), engine); // sells it and the junk above it
        expect(rowNames()).toEqual(['Clean Cloak', 'Dull Dagger']);
        expect(selectedRow()).toBeUndefined();
        shop.handleKeyDown(key('ArrowDown'), engine);
        expect(selectedRow()).toBe('0');
      });

      it('picks by the number a row shows now, after a sell-out renumbered the list', () => {
        const merch = new Merchant('shop', 'Trader', 'General Store', 'general', 'Welcome!', ['Alpha', 'Bravo', 'Charlie', 'Delta', 'Echo'].map((n) => ware(n, `${n} Cap`)));
        const shop = open(merch);
        shop.handleKeyDown(key('ArrowDown'), engine);
        shop.handleKeyDown(key('ArrowDown'), engine);
        shop.handleKeyDown(key('Enter'), engine); // Charlie Cap sells out
        expect(rowNames()).toEqual(['Alpha Cap', 'Bravo Cap', 'Delta Cap', 'Echo Cap']);
        shop.handleKeyDown(key('3'), engine);
        expect(selectedRow()).toBe('2');
        expect(doc.querySelector('.shop-detail')?.textContent).toContain('Delta Cap');
      });

      it("keeps Buy's gap when Sell sells out too, and J on a sold-out Sell list picks nothing", () => {
        const shop = open(new Merchant('shop', 'Trader', 'General Store', 'general', 'Welcome!', ['Alpha', 'Bravo', 'Charlie'].map((n) => ware(n, `${n} Cap`))));
        const pack = engine.player.inventory.primaryPack;
        pack.addItem(ware('x', 'Old Boot'));
        shop.handleKeyDown(key('Enter'), engine); // Alpha Cap sells out: Buy's gap is at the top
        shop.handleKeyDown(key('s'), engine);
        while (shop.selectedSellIndex >= 0) shop.handleKeyDown(key('Enter'), engine); // Sell empties too
        shop.handleKeyDown(key('j'), engine);
        expect(shop.selectedSellIndex).toBe(-1);
        shop.selectedBuyIndex = -1;
        shop.activeTab = 'buy';
        shop.handleKeyDown(key('ArrowDown'), engine);
        expect(selectedRow()).toBe('0');
      });

      it("enters Sell at its top when J is pressed from Buy, as S would", () => {
        const shop = open(new Merchant('shop', 'Trader', 'General Store', 'general', 'Welcome!', []));
        const pack = engine.player.inventory.primaryPack;
        pack.addItem(ware('x', 'Old Boot'));
        pack.addItem(ware('y', 'Odd Sock'));
        shop.handleKeyDown(key('s'), engine);
        shop.handleKeyDown(key('Enter'), engine); // the selected ware sells out
        expect(shop.selectedSellIndex).toBe(-1);
        shop.handleKeyDown(key('b'), engine);
        shop.handleKeyDown(key('j'), engine); // nothing marked: it only shows the list
        expect(shop.selectedSellIndex).toBe(0);
      });

      it('holds for selling: the sold-out row leaves nothing selected, and a stray Enter sells nothing', () => {
        const shop = open(new Merchant('shop', 'Trader', 'General Store', 'general', 'Welcome!', []));
        const pack = engine.player.inventory.primaryPack;
        pack.addItem(ware('x', 'Old Boot'));
        pack.addItem(ware('y', 'Odd Sock'));
        shop.handleKeyDown(key('s'), engine);
        const before = rowNames();
        expect(before).toEqual(['Old Boot', 'Odd Sock']);
        shop.handleKeyDown(key('Enter'), engine);
        expect(rowNames()).toEqual(['Odd Sock']);
        expect(selectedRow()).toBeUndefined();
        const purse = coins();
        shop.handleKeyDown(key('Enter'), engine);
        expect(coins()).toBe(purse);
        expect(rowNames()).toEqual(['Odd Sock']);
        shop.handleKeyDown(key('ArrowUp'), engine);
        expect(selectedRow()).toBe('0');
      });
    });

    it('ignores a trading key held into the shop: its repeats, and any press in the first moment (R-ui-7)', () => {
      const pack = engine.player.inventory.primaryPack;
      const marked = ware('junk-boot', 'Old Boot');
      marked.junk = true;
      pack.addItem(marked);
      tick = 0;
      const shop = new ShopDialog();
      shop.open(npc('merchant'), merchant(), engine);
      // The bump that opened the shop: the key's next press lands at once.
      for (const k of ['Enter', ' ', 'j', 'm']) expect(shop.handleKeyDown(key(k), engine)).toBe(true);
      now += 100;
      shop.handleKeyDown(key('Enter'), engine);
      expect(dispatch).not.toHaveBeenCalled();
      // Past the moment, a held key's repeats still do nothing; a fresh press trades.
      now += 200;
      for (const k of ['Enter', ' ', 'j', 'm']) shop.handleKeyDown(key(k, true), engine);
      expect(dispatch).not.toHaveBeenCalled();
      // Navigation, a number's pick of a row included, is never held back, and trades nothing.
      shop.handleKeyDown(key('ArrowDown', true), engine);
      expect(shop.selectedBuyIndex).toBe(1);
      shop.handleKeyDown(key('3', true), engine);
      expect(shop.selectedBuyIndex).toBe(2);
      expect(dispatch).not.toHaveBeenCalled();
      shop.handleKeyDown(key('Enter'), engine);
      shop.handleKeyDown(key('j'), engine);
      expect(commandTypes()).toEqual(['buy_item', 'sell_junk']);
    });

    it('keeps the selection inside the list', () => {
      const shop = new ShopDialog();
      shop.open(npc('merchant'), merchant(), engine);
      for (let i = 0; i < 6; i++) shop.handleKeyDown(key('ArrowDown'), engine);
      expect(shop.selectedBuyIndex).toBe(2);
      for (let i = 0; i < 6; i++) shop.handleKeyDown(key('ArrowUp'), engine);
      expect(shop.selectedBuyIndex).toBe(0);
    });

    it('switches lists with B, S and Tab, and sells from the pack', () => {
      engine.player.inventory.primaryPack.addItem(ware('old-boot', 'Old Boot'));
      const shop = new ShopDialog();
      shop.open(npc('merchant'), merchant(), engine);
      shop.handleKeyDown(key('s'), engine);
      expect(shop.activeTab).toBe('sell');
      shop.handleKeyDown(key('Tab'), engine);
      expect(shop.activeTab).toBe('buy');
      shop.handleKeyDown(key('Tab'), engine);
      shop.handleKeyDown(key('Enter'), engine);
      expect(commandTypes()).toEqual(['sell_item']);
      shop.handleKeyDown(key('b'), engine);
      expect(shop.activeTab).toBe('buy');
    });

    it('sells all junk with J and its button, and shows junk apart in the Sell list (2.5)', () => {
      const pack = engine.player.inventory.primaryPack;
      const marked = ware('junk-boot', 'Old Boot');
      marked.junk = true;
      pack.addItem(marked);
      pack.addItem(ware('good-boot', 'Old Boot'));
      const shop = new ShopDialog();
      shop.open(npc('merchant'), merchant(), engine);
      shop.handleKeyDown(key('s'), engine);
      const markup = html();
      // The junk boot is its own row, tagged, and the button names how many and what they fetch.
      expect(markup.match(/data-row=/g)).toHaveLength(2);
      expect(markup).toContain('shop-junk');
      expect(markup).toContain('data-act="sell-junk"');
      expect(markup).toMatch(/Sell all junk \(1\)/);
      shop.handleKeyDown(key('j'), engine);
      expect(commandTypes()).toEqual(['sell_junk']);
    });

    it('counts in the junk bar only what Sell Junk sells: not a junk container filled since (R-econ-19)', () => {
      const pack = engine.player.inventory.primaryPack;
      const belt = new Container({
        id: 'belt', name: 'Spare Belt', category: 'container', slot: 'belt', containerType: 'belt',
        weight: 300, bulk: 300, maxWeightCapacity: 5000, maxBulkCapacity: 5000, identified: true, value: 30,
      });
      pack.addItem(belt);
      belt.junk = true;
      belt.addItem(ware('ring', 'Copper Ring'));
      const shop = new ShopDialog();
      shop.open(npc('merchant'), merchant(), engine);
      shop.handleKeyDown(key('s'), engine);
      // Only the filled belt is marked: no bar, but J still asks, and the merchant says why it stays.
      expect(html()).not.toContain('data-act="sell-junk"');
      shop.handleKeyDown(key('j'), engine);
      expect(commandTypes()).toEqual(['sell_junk']);

      const boot = ware('junk-boot', 'Old Boot');
      boot.junk = true;
      pack.addItem(boot);
      shop.handleKeyDown(key('s'), engine);
      expect(html()).toContain(`Sell all junk (1) for ${formatCurrency(getItemSellPrice(boot))}`);
    });

    it('offers no junk sale when nothing is marked', () => {
      engine.player.inventory.primaryPack.addItem(ware('good-boot', 'Old Boot'));
      const shop = new ShopDialog();
      shop.open(npc('merchant'), merchant(), engine);
      shop.handleKeyDown(key('s'), engine);
      expect(html()).not.toContain('data-act="sell-junk"');
      shop.handleKeyDown(key('j'), engine);
      expect(commandTypes()).toEqual([]);
    });

    it("shows a ware's stats, its slot and how it compares with what is worn (N20)", () => {
      const worn = new Item({ id: 'old-sword', name: 'Old Sword', category: 'weapon', slot: 'mainHand', weight: 1500, bulk: 900, identified: true, stats: { attackBonus: 2 } });
      engine.player.inventory.paperdoll.equip(worn);
      const sword = new Item({ id: 'sword', name: 'Fine Sword', category: 'weapon', slot: 'mainHand', weight: 1600, bulk: 900, identified: true, value: 90, stats: { attackBonus: 5 }, description: 'A fine blade.' });
      const shop = new ShopDialog();
      shop.open(npc('merchant'), new Merchant('arm', 'Smith', 'Armory', 'armory', 'Hi', [sword]), engine);
      const markup = html();
      expect(markup).toContain('<dt>Attack</dt><dd class="ui-num">+5</dd>');
      expect(markup).toMatch(/Goes on: Main Hand</i);
      expect(markup).toContain('Against your');
      expect(markup).toContain('Old Sword');
      expect(markup).toMatch(/<dt>Attack<\/dt><dd class="ui-num ui-up">\+3<\/dd>/);
      expect(markup).toContain('A fine blade.');
    });

    it("keeps an unidentified ware's description and stats to itself (N20)", () => {
      const blade = new Item({ id: 'blade', name: 'Cursed Cleaver', unidentifiedName: 'Heavy Blade', category: 'weapon', slot: 'mainHand', weight: 1600, bulk: 900, identified: false, value: 90, stats: { attackBonus: 7 }, description: 'Its cursed rot inhibits natural healing.' });
      const shop = new ShopDialog();
      shop.open(npc('merchant'), new Merchant('arm', 'Smith', 'Armory', 'armory', 'Hi', [blade]), engine);
      const markup = html();
      expect(markup).not.toContain('cursed rot');
      expect(markup).not.toContain('+7');
      expect(markup).toContain('unidentified');
    });

    it('shows one price format, the whole greeting, and no internal role label', () => {
      const greeting =
        'Stock up on torches and rations, traveler. The depths do not forgive the unprepared, and neither do I.';
      const shop = new ShopDialog();
      shop.open(npc('merchant', greeting), merchant(), engine);
      const markup = html();
      expect(markup).toContain(greeting);
      expect(markup).not.toMatch(/\(MERCHANT\)|merchant\)/i);
      expect(markup).toContain('General Store');
      expect(markup).toMatch(/\d CP</);
      expect(markup).not.toMatch(/\b(SP|GP|PP)\b/);
      expect(markup).not.toContain('CP total');
    });
  });

  it('renders a disabled offer as a disabled button', () => {
    const markup = servicePanelHtml(servicePanelFor(engine, npc('sage'))!);
    expect(markup).toMatch(/data-act="identify" disabled/);
    expect(markup).toMatch(/data-act="advise">/);
  });

  describe('the temple (2.6)', () => {
    const cotwEngine = () => {
      const e = new GameEngine({ map: new GameMap(20, 20), player: new Player({ id: 'hero', name: 'Hero', position: { x: 5, y: 5 } }), floor: 0, manifest: cotwManifest });
      dispatch = vi.spyOn(e.commandBus, 'dispatch').mockReturnValue({ success: true, message: 'Done.' });
      return e;
    };
    const cursedRing = (id: string) => {
      const ring = new Item({ id, name: 'Iron Band', category: 'ring', slot: 'fingerLeft', weight: 50, bulk: 40, identified: true });
      ring.addModifier({ id: `${id}-m`, name: 'Cursed', alignment: 'negative', category: 'cursed', prefix: 'Cursed', binds: true });
      return ring;
    };
    const payloads = () => dispatch.mock.calls.map((c) => c[0] as { type: string; payload?: Record<string, unknown> });

    it("shows the price the temple charges this hero, and why it won't heal one it has turned from", () => {
      const e = cotwEngine();
      const offer = (act: string) => servicePanelFor(e, npc('priest'))!.offers.find((o) => o.act === act)!;
      expect([offer('cleanse').priceCp, offer('heal').priceCp]).toEqual([300, 100]);
      e.worldState.factions.temple_standing = 10;
      expect([offer('cleanse').priceCp, offer('heal').priceCp]).toEqual([150, 50]);
      e.worldState.factions.temple_standing = -10;
      expect(offer('cleanse').priceCp).toBe(600);
      expect(offer('heal')).toMatchObject({ disabled: true, priceCp: undefined, detail: e.manifest.town!.services!.templeRefusalMessage });
    });

    it('offers the chosen cursed item with O, and shows the piety the blessings need', () => {
      const e = cotwEngine();
      e.player.inventory.primaryPack.addItem(cursedRing('a'));
      const second = cursedRing('b');
      e.player.inventory.primaryPack.addItem(second);
      const shop = new ShopDialog();
      shop.open(npc('priest'), null, e);
      expect(html()).toContain('Piety');
      expect(html()).toContain("Eir's Mercy");
      shop.handleKeyDown(key('ArrowDown'), e);
      shop.handleKeyDown(key('o'), e);
      expect(payloads()).toEqual([{ type: 'temple_offer', payload: { item: second } }]);
    });

    it('receives the next blessing with R, on the chosen gear for a hallowing', () => {
      const e = cotwEngine();
      dispatch.mockRestore();
      for (let i = 0; i < 12; i++) {
        const ring = cursedRing(`o${i}`);
        e.player.inventory.primaryPack.addItem(ring);
        e.commandBus.dispatch({ type: 'temple_offer', payload: { item: ring } });
      }
      dispatch = vi.spyOn(e.commandBus, 'dispatch').mockReturnValue({ success: true, message: 'Done.' });
      const shop = new ShopDialog();
      shop.open(npc('priest'), null, e);
      shop.handleKeyDown(key('r'), e);
      expect(payloads()[0]).toEqual({ type: 'temple_bless', payload: { blessingId: 'eirs_mercy', item: undefined } });
      // With Eir's Mercy granted, Thor's Hallowing is next: R takes the chosen plain gear.
      dispatch.mockRestore();
      e.commandBus.dispatch({ type: 'temple_bless', payload: { blessingId: 'eirs_mercy' } });
      const sword = new Item({ id: 'sword', name: 'Sword', category: 'weapon', slot: 'mainHand', weight: 1000, bulk: 500, quantity: 3, identified: true });
      e.player.inventory.primaryPack.addItem(sword);
      dispatch = vi.spyOn(e.commandBus, 'dispatch').mockReturnValue({ success: true, message: 'Done.' });
      shop.close();
      shop.open(npc('priest'), null, e);
      expect(html()).toContain('to hallow');
      // A stack reads "Name ×N", in the list and on the blessing's button.
      expect(html()).toContain('>Sword ×3</span>');
      expect(html()).toContain("Receive Thor's Hallowing on Sword ×3");
      shop.handleKeyDown(key('r'), e);
      expect(payloads()).toEqual([{ type: 'temple_bless', payload: { blessingId: 'thors_hallowing', item: sword } }]);
    });
  });

  describe("Gunther's forge (2.7)", () => {
    const gunther = new NPC({ id: 'npc-gunther', name: 'Gunther', position: { x: 6, y: 5 }, role: 'merchant', dialogText: 'Steel?' });
    const armory = () => new Merchant('merchant-gunther', 'Gunther', "Gunther's Armory", 'armory', 'Steel?', [ware('nail', 'Nail')]);
    const blade = (id: string, extra: Partial<ConstructorParameters<typeof Item>[0]> = {}) =>
      new Item({ id, name: 'Broadsword', category: 'weapon', slot: 'mainHand', weight: 2000, bulk: 900, identified: true, stats: { attackBonus: 4 }, ...extra });
    const forgeEngine = () => {
      const e = new GameEngine({ map: new GameMap(20, 20), player: new Player({ id: 'hero', name: 'Hero', position: { x: 5, y: 5 } }), floor: 0, manifest: cotwManifest });
      dispatch = vi.spyOn(e.commandBus, 'dispatch').mockReturnValue({ success: true, message: 'Done.' });
      return e;
    };
    const sent = () => dispatch.mock.calls.map((c) => c[0] as { type: string; payload?: Record<string, unknown> });

    it('opens the Forge with F, cycles three lists with Tab, and raises the chosen piece with Enter', () => {
      const e = forgeEngine();
      const first = blade('a');
      const second = blade('b', { enchantmentLevel: 2, stats: { attackBonus: 8 } });
      e.player.inventory.primaryPack.addItem(first);
      e.player.inventory.primaryPack.addItem(second);
      const shop = new ShopDialog();
      shop.open(gunther, armory(), e);
      expect(html()).toContain('data-act="tab-forge"');
      shop.handleKeyDown(key('Tab'), e);
      shop.handleKeyDown(key('Tab'), e);
      expect(shop.activeTab).toBe('forge');
      shop.handleKeyDown(key('b'), e);
      shop.handleKeyDown(key('f'), e);
      expect(shop.activeTab).toBe('forge');
      // A +2 sword's next step is the 2,000 CP one.
      expect(html()).toContain('+2 → +3');
      shop.handleKeyDown(key('ArrowDown'), e);
      shop.handleKeyDown(key('Enter'), e);
      expect(sent()).toEqual([{ type: 'smith_upgrade', payload: { npcId: 'npc-gunther', item: second } }]);
    });

    it("offers Ivalda's masterwork with M once she works in town, even on a +3", () => {
      const e = forgeEngine();
      const top = blade('top', { enchantmentLevel: 3, stats: { attackBonus: 10 } });
      e.player.inventory.primaryPack.addItem(top);
      const shop = new ShopDialog();
      shop.open(gunther, armory(), e);
      shop.handleKeyDown(key('f'), e);
      expect(shop.getForgeItems(e)).toEqual([]);
      shop.handleKeyDown(key('m'), e);
      expect(sent()).toEqual([]);
      e.worldState.factions.iron_clans = 0;
      e.setWorldFlag('ivalda_in_town', true);
      shop.close();
      shop.open(gunther, armory(), e);
      shop.handleKeyDown(key('f'), e);
      expect(shop.getForgeItems(e)).toEqual([top]);
      expect(html()).toContain('data-act="masterwork"');
      shop.handleKeyDown(key('m'), e);
      expect(sent()).toEqual([{ type: 'smith_masterwork', payload: { npcId: 'npc-gunther', item: top } }]);
    });

    it('gives a merchant without a forge no Forge list', () => {
      const e = forgeEngine();
      const shop = new ShopDialog();
      shop.open(npc('merchant'), armory(), e);
      expect(html()).not.toContain('data-act="tab-forge"');
      shop.handleKeyDown(key('f'), e);
      expect(shop.activeTab).toBe('buy');
    });
  });

  it('keeps Study and Rumors as the sage\'s second and third lists, picked with ← →, each acting on the chosen row (tracker 4.1)', () => {
    const e = new GameEngine({
      map: new GameMap(20, 20),
      player: new Player({ id: 'hero', name: 'Hero', position: { x: 5, y: 5 } }),
      floor: 0,
      manifest: cotwManifest,
    });
    const sent = vi.spyOn(e.commandBus, 'dispatch').mockReturnValue({ success: true, message: 'Done.' });
    const known = e.registries.monsters.getAll().filter((m) => (m.minFloor ?? 1) >= 1).slice(0, 2);
    for (const m of known) e.compendium.recordEncounter(m.id, m.name, 1);

    const shop = new ShopDialog();
    shop.open(npc('sage'), null, e);
    expect(html()).toContain('data-arg="study"');
    expect(html()).toContain('data-act="identify"');

    shop.handleKeyDown(key('ArrowRight'), e);
    expect(shop.serviceView).toBe('study');
    expect(html()).toContain(known[0].name);
    expect(html().match(/data-choice=/g)).toHaveLength(2);
    shop.handleKeyDown(key('ArrowDown'), e);
    shop.handleKeyDown(key('s'), e);

    shop.handleKeyDown(key('ArrowRight'), e);
    expect(shop.serviceView).toBe('rumors');
    expect(html()).toContain('A creature of floor');
    // A rumor's row never names what it reveals.
    const unmet = e.registries.monsters.getAll().filter((m) => e.compendium.getTier(m.id) === 0 && (m.minFloor ?? 1) >= 1);
    expect(unmet.some((m) => html().includes(`>${m.name}<`))).toBe(false);
    shop.handleKeyDown(key('r'), e);

    const calls = sent.mock.calls.map((c) => c[0] as { type: string; payload?: { definitionId?: string } });
    const studied = [...known].sort((a, b) => (a.minFloor ?? 1) - (b.minFloor ?? 1) || a.name.localeCompare(b.name))[1];
    expect(calls[0]).toEqual({ type: 'sage_study', payload: { definitionId: studied.id } });
    expect(calls[1].type).toBe('sage_rumor');

    shop.handleKeyDown(key('ArrowRight'), e);
    expect(shop.serviceView).toBe('items');
  });

  it("keeps Grimoires as the sage's last list: G rearranges once a stat is picked that changes something (plan 2b-2)", () => {
    const e = new GameEngine({
      map: new GameMap(20, 20),
      player: new Player({ id: 'hero', name: 'Hero', position: { x: 5, y: 5 }, spellsKnown: ['magic_arrow', 'firebolt'], grimoireSystem: COTW_GRIMOIRES }),
      floor: 0,
      manifest: cotwManifest,
    });
    e.player.assignGrimoireStat('mani', 'x', 'power');
    const sent = vi.spyOn(e.commandBus, 'dispatch').mockReturnValue({ success: true, message: 'Done.' });
    expect(servicePanelFor(e, npc('sage'))!.views!.map((v) => v.id)).toEqual(['items', 'study', 'rumors', 'grimoires']);

    const shop = new ShopDialog();
    shop.open(npc('sage'), null, e);
    for (let i = 0; i < 3; i++) shop.handleKeyDown(key('ArrowRight'), e);
    expect(shop.serviceView).toBe('grimoires');
    expect(html()).toContain('data-restat-grimoire="mani"');
    expect(html()).toContain('keeps the stats it has');
    shop.handleKeyDown(key('g'), e);
    expect(sent).not.toHaveBeenCalled();

    doc.querySelector<HTMLElement>('[data-restat-stat="swift"][data-restat-axis="x"]')!.click();
    expect(html()).toContain('<b>Swift</b>');
    expect(html()).toContain(formatCurrency(330));
    shop.handleKeyDown(key('g'), e);
    expect(sent.mock.calls.map((c) => c[0])).toEqual([{ type: 'sage_restat', payload: { grimoireId: 'mani', x: 'swift' } }]);
  });

  it("shows a townsperson's advice from the pack, and nothing but the greeting without it", () => {
    const guard = npc('guard');
    expect(servicePanelFor(engine, guard)).toBeNull();
    // Its own manifest to edit: engines built without one share the engine's default object.
    (engine as { manifest: GameEngine['manifest'] }).manifest = { ...engine.manifest };
    (engine.manifest as { town: unknown }).town = {
      name: 'Testford',
      npcs: [{ id: guard.id, name: guard.name, role: 'guard', position: { x: 0, y: 0 }, greeting: 'Hail.', advice: 'Mind the well.' }],
    };
    expect(servicePanelHtml(servicePanelFor(engine, guard)!)).toContain('Mind the well.');
  });
});
