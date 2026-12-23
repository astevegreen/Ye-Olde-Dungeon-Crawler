import { describe, it, expect, afterEach, vi } from 'vitest';
import { getCarriedPotionKinds, potionKindKey, resolvePotionSlots, POTION_ROW_SLOT_COUNT, PotionPicker, PotionRow } from '../potionRow';
import { installDom, removeDom } from '../../../tests/setup/happyDom';
import { GameEngine, GameMap, TILES, Player, PotionItem, Item, serializeGame, deserializeGame } from '../../engine';

function buildEngine() {
  const map = new GameMap(10, 10, TILES.FLOOR);
  const player = new Player({ id: 'hero', name: 'Hero', position: { x: 3, y: 3 }, stats: { hp: 10, maxHp: 10, attack: 1, defense: 1 } });
  return new GameEngine({ map, player });
}

function potion(id: string, name: string, identified = true, unidentifiedName?: string) {
  const p = new PotionItem({ id, name, unidentifiedName, weight: 100, bulk: 50, potionType: 'health', potency: 10 });
  p.identified = identified;
  return p;
}

describe('getCarriedPotionKinds', () => {
  it('groups carried potions by kind and counts them', () => {
    const engine = buildEngine();
    const pack = engine.player.inventory.primaryPack;
    pack.addItem(potion('p1', 'Potion of Healing'));
    pack.addItem(potion('p2', 'Potion of Healing'));
    pack.addItem(new Item({ id: 'gem', name: 'Ruby', category: 'misc', weight: 10, bulk: 5, value: 100 }));

    expect(getCarriedPotionKinds(engine)).toEqual([
      { key: 'Potion of Healing', itemId: 'p1', name: 'Potion of Healing', count: 2, identified: true },
    ]);
  });

  it('shows an unidentified kind by its appearance, keyed by what it really is', () => {
    const engine = buildEngine();
    const murky = potion('u1', 'Potion of Speed', false, 'Murky Flask');
    engine.player.inventory.primaryPack.addItem(murky);

    const [kind] = getCarriedPotionKinds(engine);
    expect(kind.name).toBe('Murky Flask');
    expect(kind.key).toBe(potionKindKey(murky));
  });

  it('a known and an unknown bottle of one kind are two kinds, each under its own name, in either order (R-econ-8)', () => {
    const bottle = (id: string, identified: boolean) => {
      const p = new PotionItem({ id, definitionId: 'tonic', name: 'Bog-Myrtle Tonic', unidentifiedName: 'Murky Amber Draft', weight: 100, bulk: 50, potionType: 'health', potency: 10 });
      p.identified = identified;
      return p;
    };
    for (const order of [[true, false], [false, true]]) {
      const engine = buildEngine();
      order.forEach((known, i) => engine.player.inventory.primaryPack.addItem(bottle(`t${i}`, known)));

      const kinds = getCarriedPotionKinds(engine).map((k) => [k.name, k.count, k.identified]);

      expect(kinds).toEqual([
        ['Bog-Myrtle Tonic', 1, true],
        ['Murky Amber Draft', 1, false],
      ]);
    }
  });
});

describe('resolvePotionSlots', () => {
  it('pins what the hero carries the first time, then leaves pins to the player', () => {
    const engine = buildEngine();
    const pack = engine.player.inventory.primaryPack;
    pack.addItem(potion('h1', 'Potion of Healing'));
    pack.addItem(potion('m1', 'Potion of Mana'));

    const first = resolvePotionSlots(engine);
    expect(first.map((s) => s.key)).toEqual(['Potion of Healing', 'Potion of Mana', null, null]);

    // The player empties slot 1; a new kind picked up does not refill it.
    engine.player.setQuickPotion(0, null, POTION_ROW_SLOT_COUNT);
    pack.addItem(potion('x1', 'Potion of Extra'));
    expect(resolvePotionSlots(engine).map((s) => s.key)).toEqual([null, 'Potion of Mana', null, null]);
  });

  it('keeps a pinned kind in its slot after the last one is drunk', () => {
    const engine = buildEngine();
    engine.player.setQuickPotion(2, 'Potion of Healing', POTION_ROW_SLOT_COUNT);

    const slots = resolvePotionSlots(engine);
    expect(slots[2]).toEqual({ key: 'Potion of Healing', carried: null });
  });

  it('moves a kind rather than pinning it twice', () => {
    const engine = buildEngine();
    engine.player.setQuickPotion(0, 'Potion of Healing', POTION_ROW_SLOT_COUNT);
    engine.player.setQuickPotion(3, 'Potion of Healing', POTION_ROW_SLOT_COUNT);
    expect(engine.player.quickPotions).toEqual([null, null, null, 'Potion of Healing']);
  });

  it('survives a save and load', () => {
    const engine = buildEngine();
    engine.player.setQuickPotion(1, 'Potion of Mana', POTION_ROW_SLOT_COUNT);
    const restored = deserializeGame(JSON.parse(JSON.stringify(serializeGame(engine))));
    expect(restored.engine.player.quickPotions).toEqual([null, 'Potion of Mana', null, null]);
  });
});

/**
 * The picker arms its outside-click listener a tick after it opens, so the click that
 * opened it can't close it (fuzz audit A-29). These run on a happy-dom page,
 * counting the document's mousedown listeners.
 */
describe('PotionPicker', () => {
  afterEach(() => {
    vi.useRealTimers();
    removeDom();
  });

  /** Counts the mousedown listeners the document holds, through its own add and remove. */
  function page() {
    const doc = installDom();
    const mousedown = new Set<unknown>();
    const add = doc.addEventListener.bind(doc);
    const remove = doc.removeEventListener.bind(doc);
    doc.addEventListener = ((type: string, fn: never, opts?: never) => {
      if (type === 'mousedown') mousedown.add(fn);
      add(type, fn, opts);
    }) as typeof doc.addEventListener;
    doc.removeEventListener = ((type: string, fn: never, opts?: never) => {
      if (type === 'mousedown') mousedown.delete(fn);
      remove(type, fn, opts);
    }) as typeof doc.removeEventListener;
    const parent = doc.createElement('div');
    doc.body.appendChild(parent);
    const anchor = doc.createElement('button');
    parent.appendChild(anchor);
    return { mousedown, anchor };
  }

  it('listens for a click outside only once its opening tick has passed, until it closes', () => {
    vi.useFakeTimers();
    const { mousedown, anchor } = page();
    const picker = new PotionPicker(() => undefined);

    picker.open(buildEngine(), 0, anchor);
    expect(mousedown.size).toBe(0);
    vi.runAllTimers();
    expect(mousedown.size).toBe(1);

    picker.close();
    expect(mousedown.size).toBe(0);
  });

  it('closed before that tick, it never starts listening', () => {
    vi.useFakeTimers();
    const { mousedown, anchor } = page();
    const picker = new PotionPicker(() => undefined);

    picker.open(buildEngine(), 0, anchor);
    picker.handleKeyDown({ key: 'Escape' } as KeyboardEvent);
    vi.runAllTimers();

    expect(picker.isOpen).toBe(false);
    expect(mousedown.size).toBe(0);
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe('the potion row tooltip', () => {
  afterEach(() => removeDom());

  it('says what a known potion does, and nothing of an unknown one', () => {
    const doc = installDom();
    const engine = buildEngine();
    const pack = engine.player.inventory.primaryPack;
    const bottle = (id: string, name: string, identified: boolean) => {
      const p = new PotionItem({ id, name, unidentifiedName: 'Murky Flask', description: `${name} mends wounds.`, weight: 100, bulk: 50, potionType: 'health', potency: 10 });
      p.identified = identified;
      pack.addItem(p);
    };
    bottle('known', 'Red Tonic', true);
    bottle('unknown', 'Blue Tonic', false);
    const row = new PotionRow({ onDrinkSlot: () => {}, onPinsChanged: () => {}, keyLabel: () => '' });
    row.mount(doc.body);
    row.update(engine);
    const [known, unknown] = [...doc.querySelectorAll('.potion-slot')];
    const hover = (slot: Element) => {
      slot.dispatchEvent(new (doc.defaultView as unknown as typeof globalThis).Event('mouseenter'));
      return doc.querySelector('.potion-tooltip')?.textContent;
    };
    expect(hover(known)).toContain('Red Tonic mends wounds.');
    expect(hover(unknown)).not.toContain('mends wounds');
  });
});
