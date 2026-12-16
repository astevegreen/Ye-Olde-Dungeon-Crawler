import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { GameEngine, GameMap, Player, TILES, type ChoiceDefinition } from '../../engine';
import { InputHandler } from '../../rendering/input-handler';
import { ChoiceModal } from '../choiceModal';
import { ControlsPrimer } from '../controlsPrimer';
import { MasteryChoiceModal } from '../masteryChoiceModal';
import { RuneOfReturnDiscoveryModal } from '../runeOfReturnDiscoveryModal';
import { installDom, removeDom } from '../../../tests/setup/happyDom';

/**
 * Dialogs that used to take Enter (and swallow Space) before the modal stack could press
 * the button with focus. The key presses what visibly has focus; with focus on the dialog
 * itself, Enter keeps doing what the dialog always did with it.
 */
const KEYS = [
  ['Enter', 'Enter'],
  ['Space', ' '],
  ['NumpadEnter', 'Enter'],
] as const;
const ENTERS = KEYS.filter(([, key]) => key === 'Enter');

describe('dialogs that handled Enter themselves', () => {
  let doc: Document;
  let engine: GameEngine;
  let input: InputHandler;
  let ran: string[];
  const did = (what: string) => () => {
    ran.push(what);
  };

  beforeEach(() => {
    doc = installDom();
    ran = [];
    engine = new GameEngine({
      map: new GameMap(10, 10, TILES.FLOOR),
      player: new Player({ id: 'p', name: 'Hero', position: { x: 5, y: 5 } }),
      floor: 2,
      manifest: {
        id: 'test',
        name: 'Test',
        monsters: [],
        items: [],
        spells: [],
        monsterCategories: [{ id: 'wolf', name: 'Wolves', members: ['wolf'], masteryKills: 15 }],
      } as never,
    });
    for (let i = 0; i < 15; i++) engine.compendium.recordKill('wolf', 'Wolf');
    const log = engine.log.bind(engine);
    vi.spyOn(engine, 'log').mockImplementation((m: string) => {
      if (m.includes('deferred')) ran.push('deferred');
      log(m);
    });
    input = new InputHandler(engine, vi.fn());
    doc.body.appendChild(doc.createElement('button')).focus();
  });

  afterEach(() => {
    input.destroy();
    removeDom();
  });

  const button = (selector: string) => {
    const found = doc.querySelector<HTMLElement>(selector);
    expect(found, selector).not.toBeNull();
    return found!;
  };
  const keydown = ([code, key]: readonly [string, string], repeat = false) => {
    const e = new KeyboardEvent('keydown', { code, key, repeat, bubbles: true, cancelable: true });
    (doc.activeElement ?? doc.body).dispatchEvent(e);
    return e;
  };

  function openChoice() {
    const modal = new ChoiceModal();
    const choice: ChoiceDefinition = {
      id: 'fork',
      title: 'A fork',
      description: 'Left or right.',
      options: [
        { id: 'left', label: 'Left', consequences: [] },
        { id: 'right', label: 'Right', consequences: [] },
      ],
    };
    modal.open(choice, engine, (id) => ran.push(`picked ${id}`), did('stepped away'));
    (modal as unknown as { openedAt: number }).openedAt = 0;
    input.modalStack.push(modal);
    return modal;
  }
  function openMastery() {
    const modal = new MasteryChoiceModal();
    modal.enqueue({ scope: 'category', masteryId: 'wolf', name: 'Wolves', kills: 15 });
    modal.open(engine);
    (modal as unknown as { openedAt: number }).openedAt = 0;
    input.modalStack.push(modal);
    return modal;
  }
  function openPrimer() {
    const primer = new ControlsPrimer({
      keyFor: () => undefined,
      spellNames: () => [],
      manaName: () => 'Mana',
      onOpenControls: did('controls'),
      onHideForGood: () => {},
      onClose: () => {
        ran.push('closed');
        input.modalStack.remove(primer.id);
      },
    });
    primer.open();
    input.modalStack.push(primer);
    return primer;
  }
  function openRune() {
    const modal = new RuneOfReturnDiscoveryModal({ onClose: did('closed'), onOpenTree: did('ranks') });
    modal.setModalStack(input.modalStack);
    modal.open(engine);
    input.modalStack.push(modal);
    return modal;
  }

  /** Each dialog: its secondary button and what that does, then what the dialog itself does. */
  const DIALOGS: Array<{ name: string; open: () => unknown; secondary: string; pressed: string[]; root: string; onRoot: Array<[string, string[]]> }> = [
    { name: 'choice', open: openChoice, secondary: '#btn-choice-cancel', pressed: ['stepped away'], root: '#choice-modal-overlay', onRoot: [['Enter', ['picked left']]] },
    { name: 'mastery', open: openMastery, secondary: '#btn-mastery-later', pressed: ['deferred'], root: '#mastery-choice-modal', onRoot: [['Enter', []]] },
    { name: 'controls primer', open: openPrimer, secondary: '#controls-primer-keys', pressed: ['closed', 'controls'], root: '#controls-primer', onRoot: [['Enter', ['closed']]] },
    { name: 'rune of return', open: openRune, secondary: '#rune-discovery-tree-btn', pressed: ['closed', 'ranks'], root: '#rune-of-return-discovery-modal', onRoot: [['Enter', ['closed']], ['Space', ['closed']]] },
  ];

  describe.each(DIALOGS)('$name', ({ open, secondary, pressed, root, onRoot }) => {
    it.each(KEYS)('%s presses the focused secondary button, once however long it is held', (...key) => {
      open();
      button(secondary).focus();
      expect(keydown(key).defaultPrevented).toBe(true);
      expect(ran).toEqual(pressed);
      const turn = engine.turnCount;
      for (let i = 0; i < 3; i++) keydown(key, true);
      expect(ran).toEqual(pressed);
      expect(engine.turnCount).toBe(turn);
    });

    // Focus is where the dialog opened it, which the test leaves alone: on the dialog itself.
    it.each(onRoot)('%s on a freshly opened dialog does what it always did', (name, expected) => {
      open();
      expect(doc.activeElement?.matches(root), 'focus opens on the dialog').toBe(true);
      keydown(KEYS.find(([n]) => n === name)!);
      expect(ran).toEqual(expected);
    });
  });

  // An arrow redraws the dialog, and focus does not survive a redraw (no keepFocus, unlike the
  // altar's): Enter then confirms the row. Keeping focus on the button would press it instead.
  it('choice: ArrowDown from the focused Step away, then Enter, picks the row', () => {
    openChoice();
    button('#btn-choice-cancel').focus();
    keydown(['ArrowDown', 'ArrowDown']);
    keydown(KEYS[0]);
    expect(ran).toEqual(['picked right']);
  });

  it('mastery: ArrowDown from the focused Decide later, then Enter, picks the perk', () => {
    const modal = openMastery();
    button('#btn-mastery-later').focus();
    keydown(['ArrowDown', 'ArrowDown']);
    keydown(KEYS[0]);
    expect(engine.compendium.getCategoryPerk('wolf')).toBeDefined();
    expect(modal.isOpen).toBe(false);
  });

  it('choice: Enter on a highlighted row keeps picking it, from the keyboard or the number pad', () => {
    for (const key of ENTERS) {
      ran = [];
      const modal = openChoice();
      keydown(['ArrowDown', 'ArrowDown']);
      keydown(key);
      expect(ran).toEqual(['picked right']);
      expect(modal.isOpen).toBe(false);
    }
  });

  it('mastery: Enter on the focused Decide later locks in no perk, even with one highlighted', () => {
    const modal = openMastery();
    modal.highlight(1);
    button('#btn-mastery-later').focus();
    keydown(KEYS[0]);
    expect(engine.compendium.getCategoryPerk('wolf')).toBeUndefined();
    expect(modal.isOpen).toBe(false);
  });

  it('mastery: Enter with the highlight and focus on the dialog still locks the perk in', () => {
    const modal = openMastery();
    modal.highlight(1);
    button('#mastery-choice-modal').focus();
    keydown(KEYS[0]);
    expect(engine.compendium.getCategoryPerk('wolf')).toBeDefined();
    expect(modal.isOpen).toBe(false);
  });

  it('mastery: Space on the focused Confirm locks in the highlighted perk', () => {
    const modal = openMastery();
    modal.highlight(0);
    button('#btn-mastery-confirm').focus();
    keydown(KEYS[1]);
    expect(engine.compendium.getCategoryPerk('wolf')).toBeDefined();
    expect(modal.isOpen).toBe(false);
  });
});
