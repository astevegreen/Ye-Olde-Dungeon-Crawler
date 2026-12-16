import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { GameEngine, GameMap, Item, Player, PotionItem, TILES, getAltarDefinition, type CharacterProfile, type ProfileManager } from '../../engine';
import { COTW_ESSENCE_RUNES } from '../../content/cotw/items/essences';
import { COTW_MAGIC } from '../../content/cotw/magic';
import { COTW_GRIMOIRES } from '../../content/cotw/grimoires';
import { COTW_SPELLS } from '../../content/cotw/spells';
import { toUIModal, type LegacyModal } from '../../main/modalAdapter';
import { InputHandler } from '../../rendering/input-handler';
import { AltarModal } from '../altarModal';
import { ForgeOfferCard } from '../forgeOfferCard';
import { LearningStoneCard } from '../learningStoneCard';
import { PotionPicker } from '../potionRow';
import { SaveQuitModal } from '../saveQuitModal';
import { SpellOfferCard } from '../spellOfferCard';
import { installDom, removeDom } from '../../../tests/setup/happyDom';

/**
 * Enter and Space press the dialog button that has focus. `InputHandler` cancels both keys,
 * so the browser never does it, and the modal stack clicks the button itself. happy-dom turns
 * no key into a click, so every click here is the stack's; `defaultPrevented` is what stops
 * a browser from adding a second one.
 */
const KEYS = [
  ['Enter', 'Enter'],
  ['Space', ' '],
  ['NumpadEnter', 'Enter'],
] as const;

describe('Enter and Space on a focused dialog button', () => {
  let doc: Document;
  let engine: GameEngine;
  let input: InputHandler;
  /** What the dialogs did, in order. */
  let ran: string[];
  const did = (what: string) => (...args: unknown[]) => {
    ran.push([what, ...args].join(' '));
  };

  beforeEach(() => {
    doc = installDom();
    ran = [];
    const player = new Player({
      id: 'hero',
      name: 'Hero',
      position: { x: 5, y: 5 },
      spellsKnown: ['magic_arrow', 'firebolt'],
      grimoireSystem: COTW_GRIMOIRES,
    });
    engine = new GameEngine({
      map: new GameMap(15, 15, TILES.FLOOR),
      player,
      manifest: { id: 'test_pack', name: 'Test Pack', spells: COTW_SPELLS, monsters: [], items: COTW_ESSENCE_RUNES, magic: COTW_MAGIC } as never,
    });
    const rune = COTW_ESSENCE_RUNES.find((d) => d.id === 'essence_kenaz')!;
    player.inventory.primaryPack.addItem(
      new Item({ id: 'kenaz', name: rune.name, category: 'quest', definitionId: rune.id, weight: rune.weight, bulk: rune.bulk, quality: 'normal', identified: true, value: 0 })
    );
    player.inventory.primaryPack.addItem(new PotionItem({ id: 'p1', name: 'Potion of Healing', weight: 100, bulk: 50, potionType: 'health', potency: 10 }));
    input = new InputHandler(engine, vi.fn());
  });

  afterEach(() => {
    input.destroy();
    removeDom();
  });

  /** A button outside every dialog, as the HUD's are. */
  function hudButton(): HTMLElement {
    const button = doc.createElement('button');
    button.addEventListener('click', did('hud'));
    doc.body.appendChild(button);
    return button;
  }
  const button = (selector: string) => {
    const found = doc.querySelector<HTMLElement>(selector);
    expect(found, selector).not.toBeNull();
    return found!;
  };
  /** Sends one key down to whatever has focus, as the browser does. */
  const keydown = ([code, key]: readonly [string, string], repeat = false) => {
    const e = new KeyboardEvent('keydown', { code, key, repeat, bubbles: true, cancelable: true });
    (doc.activeElement ?? doc.body).dispatchEvent(e);
    return e;
  };
  const push = (id: string, modal: LegacyModal) => input.modalStack.push(toUIModal(id, modal));
  const leave = (id: string) => () => {
    input.modalStack.remove(id);
  };

  function openPause() {
    const modal = new SaveQuitModal({ profileManager: {} as ProfileManager, onSaveAndExit: did('save-exit'), onResume: leave('save-quit'), onOpenSettings: did('settings') });
    modal.open(engine, { id: 'hero', name: 'Hero' } as CharacterProfile);
    input.modalStack.push(modal);
  }
  function openSpellOffer(canPlace: boolean) {
    const card = new SpellOfferCard({ onLearn: did('learn'), onForgetAndLearn: did('forget'), onClose: leave('spell-offer-card') });
    card.open({ id: 'frost_nova', name: 'Frost Nova', description: '', canPlace, known: [{ id: 'arrow', name: 'Magic Arrow' }, { id: 'spark', name: 'Spark' }] });
    push(card.id, card);
  }
  function openForge() {
    const card = new ForgeOfferCard({ preview: () => ({ html: 'ok', ok: true }), onForge: did('forge'), onClose: leave('forge-offer-card') });
    card.open({ index: 0, source: 'A forge', elements: ['cold', 'fire'], known: [{ id: 'firebolt', name: 'Firebolt' }, { id: 'slow', name: 'Slow' }] });
    push(card.id, card);
  }
  function openStone() {
    const card = new LearningStoneCard({ onRead: did('read'), onClose: leave('learning-stone-card') });
    card.open({ stoneName: 'Stone', faces: [{ id: 'firebolt', name: 'Firebolt', description: '' }], shortcut: false, costShare: 1, runeName: 'Fire Rune' });
    push(card.id, card);
  }
  function openPotions() {
    const anchor = hudButton();
    const picker = new PotionPicker(did('pin'));
    picker.setModalStack(input.modalStack);
    picker.open(engine, 1, anchor);
  }
  function openAltar(altarId = 'galdr_altar_odin') {
    const modal = new AltarModal();
    modal.open(
      engine,
      getAltarDefinition(engine, altarId)!,
      (r) => (r.restat ? did('restat')(r.restat.grimoireId, r.restat.stats.x) : did('rite')(r.offeringId, r.targetSpellId)),
      did('leave')
    );
    push(modal.id, modal);
  }

  const DIALOGS: Array<[string, () => void, string, string]> = [
    ['pause menu', openPause, '#btn-savequit-save-exit', 'save-exit'],
    ['pause menu, a window it opens', openPause, '#btn-savequit-settings', 'settings'],
    ['spell offer', () => openSpellOffer(true), '#spell-offer-learn', 'learn frost_nova'],
    ['learning stone', openStone, '#stone-rune', 'read '],
    ['potion picker', openPotions, '.potion-picker-row', 'pin 1 unidentified:Potion of Healing'],
    ['altar', () => openAltar(), '#btn-altar-leave', 'leave'],
  ];

  describe.each(DIALOGS)('%s', (_name, open, selector, action) => {
    it.each(KEYS)('%s runs the focused button once, however long it is held', (...key) => {
      hudButton().focus();
      open();
      button(selector).focus();

      expect(keydown(key).defaultPrevented).toBe(true);
      expect(ran).toEqual([action]);
      const turn = engine.turnCount;
      // The dialog has closed and focus is back on the HUD: the held key presses nothing
      // there either, and passes no turn.
      for (let i = 0; i < 3; i++) expect(keydown(key, true).defaultPrevented).toBe(true);
      expect(ran).toEqual([action]);
      expect(engine.turnCount).toBe(turn);
    });
  });

  /** Dialogs that redraw on a pick: the buttons pressed in turn, and what the last one does. */
  const PICKS: Array<[string, () => void, string[], string]> = [
    ['spell offer', () => openSpellOffer(false), ['[data-forget-pick="spark"]', '#spell-offer-forget'], 'forget spark frost_nova'],
    ['forge', openForge, ['[data-forge-spell="slow"]', '[data-forge-element="cold"]', '#forge-offer-forge'], 'forge 0 slow cold'],
    ['altar', () => openAltar(), ['[data-offering]:last-of-type', '[data-spell="magic_arrow"]', '#btn-altar-confirm'], 'rite essence_kenaz magic_arrow'],
  ];

  describe.each(PICKS)('%s', (_name, open, steps, action) => {
    it.each(KEYS)('%s picks, keeps focus through the redraw, then commits', (...key) => {
      open();
      for (const step of steps.slice(0, -1)) {
        const picked = button(step);
        picked.focus();
        keydown(key);
        expect(picked.isConnected, 'the dialog redrew').toBe(false);
        expect(doc.activeElement).toBe(button(step));
      }
      expect(ran).toEqual([]);

      button(steps[steps.length - 1]).focus();
      keydown(key);
      expect(ran).toEqual([action]);
    });
  });

  describe('the altar, its rite ready', () => {
    const ready = () => {
      openAltar();
      button('[data-offering]:last-of-type').click();
      button('[data-spell="magic_arrow"]').focus();
      keydown(KEYS[0]);
    };

    it.each([
      ['Leave', '#btn-altar-leave', ['leave']],
      ['a row not picked', '[data-spell="firebolt"]', []],
      ['the row just picked', '[data-spell="magic_arrow"]', ['rite essence_kenaz magic_arrow']],
      ['the dialog itself', '#altar-modal-overlay', ['rite essence_kenaz magic_arrow']],
    ])('Enter with focus on %s', (_name, selector, expected) => {
      ready();
      button(selector).focus();
      keydown(KEYS[0]);
      expect(ran).toEqual(expected);
    });

    // Re-picking a grimoire puts its stats back to the ones it has, so that press does change
    // something, unlike one on any other row already picked: Enter there is the button's.
    it.each([
      ['a picked grimoire starts its stats over, and performs nothing', '[data-restat-grimoire="mani"]', 'power', []],
      ['a picked stat performs the rite', '[data-restat-stat="range"]', 'range', ['restat mani range']],
    ])('re-picking stats: Enter on %s', (_name, selector, picked, expected) => {
      engine.currentFloor = 7; // this altar re-picks stats on the upper floors
      engine.player.assignGrimoireStat('mani', 'x', 'power');
      openAltar('galdr_altar_hel');
      button('[data-restat-grimoire="mani"]').click();
      button('[data-restat-stat="range"]').click();
      expect(button('#btn-altar-confirm').hasAttribute('disabled')).toBe(false);

      button(selector).focus();
      keydown(KEYS[0]);
      expect(ran).toEqual(expected);
      expect(button('[data-restat-stat].is-selected').dataset.restatStat).toBe(picked);
    });

    it('a held Enter, or Space on the picked row, never performs it', () => {
      ready();
      keydown(KEYS[0], true);
      keydown(KEYS[1]);
      keydown(KEYS[0], true);
      expect(ran).toEqual([]);
    });
  });

  it('a key already held when the dialog opens presses nothing, and the next press does', () => {
    openStone();
    button('#stone-rune').focus();
    expect(keydown(KEYS[2], true).defaultPrevented).toBe(true);
    expect(ran).toEqual([]);
    keydown(KEYS[2]);
    expect(ran).toEqual(['read ']);
  });

  it('a key held after a press acts again once it is let go and pressed', () => {
    openStone();
    button('#stone-rune').focus();
    keydown(KEYS[1]);
    const waited = vi.spyOn(engine, 'handlePlayerAction');
    keydown(KEYS[1], true);
    expect(waited).not.toHaveBeenCalled();
    keydown(KEYS[1]);
    keydown(KEYS[1], true);
    expect(waited).toHaveBeenCalledTimes(2);
  });

  it.each(KEYS)('%s never presses a HUD button, with no dialog open or behind one', (...key) => {
    const hud = hudButton();
    hud.focus();
    expect(keydown(key).defaultPrevented).toBe(true);
    openStone();
    hud.focus();
    expect(keydown(key).defaultPrevented).toBe(true);
    expect(ran).toEqual([]);
  });

  it('presses nothing when focus is on the dialog itself', () => {
    openStone();
    expect(doc.activeElement).toBe(button('#learning-stone-card'));
    for (const key of KEYS) keydown(key);
    expect(ran).toEqual([]);
    expect(input.modalStack.size).toBe(1);
  });
});
