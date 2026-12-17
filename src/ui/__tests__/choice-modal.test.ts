import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { ChoiceModal } from '../choiceModal';
import { InputHandler } from '../../rendering/input-handler';
import { GameEngine } from '../../engine';
import { Player } from '../../engine';
import { GameMap } from '../../engine';
import { TILES } from '../../engine';
import type { ChoiceDefinition } from '../../engine';
import { installDom, removeDom } from '../../../tests/setup/happyDom';

describe('ChoiceModal UI Component', () => {
  let engine: GameEngine;
  let player: Player;

  beforeEach(() => {
    installDom();

    const map = new GameMap(10, 10, TILES.FLOOR);
    player = new Player({
      position: { x: 5, y: 5 },
      stats: { hp: 30, maxHp: 30, attack: 5, defense: 2 },
    });
    engine = new GameEngine({ map, player, floor: 3 });
  });

  afterEach(() => {
    removeDom();
  });

  it('renders modal with title, narrative text, and options', () => {
    const modal = new ChoiceModal();

    const choice: ChoiceDefinition = {
      id: 'altar_tyr',
      title: 'Ancient Altar of Tyr',
      description: 'You stand before a sacred runic altar.',
      options: [
        {
          id: 'purify',
          label: 'Purify with Holy Waters',
          consequences: [],
        },
        {
          id: 'desecrate',
          label: 'Desecrate for Dark Power',
          consequences: [],
        },
      ],
    };

    const onSelect = vi.fn();
    const onCancel = vi.fn();

    modal.open(choice, engine, onSelect, onCancel);

    expect(modal.isOpen).toBe(true);
    const overlay = document.getElementById('choice-modal-overlay');
    expect(overlay).not.toBeNull();
    expect(overlay?.style.display).toBe('flex');
    expect(overlay?.innerHTML).toContain('Ancient Altar of Tyr');
    expect(overlay?.innerHTML).toContain('Purify with Holy Waters');
    expect(overlay?.innerHTML).toContain('Desecrate for Dark Power');

    // Clicking an option only highlights it
    const optRow = document.getElementById('choice-opt-purify');
    expect(optRow).not.toBeNull();
    optRow?.click();
    expect(onSelect).not.toHaveBeenCalled();
    expect(modal.isOpen).toBe(true);

    // The Confirm button locks it in
    document.getElementById('btn-choice-confirm')?.click();
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith('purify');
    expect(modal.isOpen).toBe(false);
  });

  it('R-cotw-5 · fills {mana} in option text with the pack’s spell-resource name', () => {
    const modal = new ChoiceModal();
    const seidr = new GameEngine({ map: new GameMap(10, 10, TILES.FLOOR), player: new Player({ position: { x: 5, y: 5 } }), manifest: { id: 'probe', name: 'Probe', description: 'x', branding: { manaName: 'Seidr', manaUnit: 'SP' } } as never });
    const choice: ChoiceDefinition = {
      id: 'saga',
      title: 'The First Path',
      description: 'Choose.',
      options: [{ id: 'woven', label: 'Seidr-Woven', description: 'Spells cost 20% less {mana}.', consequences: [] }],
    };

    modal.open(choice, seidr, vi.fn());

    const html = document.getElementById('choice-modal-overlay')?.innerHTML ?? '';
    expect(html).toContain('Spells cost 20% less Seidr.');
    expect(html).not.toContain('{mana}');
  });

  it('renders disabled options with reason when predicate fails', () => {
    const modal = new ChoiceModal();

    const choice: ChoiceDefinition = {
      id: 'locked_choice',
      title: 'Locked Vault Choice',
      description: 'Choose to open.',
      options: [
        {
          id: 'unlocked_opt',
          label: 'Normal Choice',
          consequences: [],
        },
        {
          id: 'locked_opt',
          label: 'Secret Option',
          disabledReason: 'Requires 10 Temple Standing',
          predicate: { type: 'minFaction', faction: 'temple_standing', value: 10 },
          consequences: [],
        },
      ],
    };

    modal.open(choice, engine, vi.fn(), vi.fn());

    const overlay = document.getElementById('choice-modal-overlay');
    expect(overlay?.innerHTML).toContain('Requires 10 Temple Standing');
    expect(overlay?.innerHTML).toContain('choice-option-disabled');
  });

  it('handles cancellation via close button', () => {
    const modal = new ChoiceModal();

    const choice: ChoiceDefinition = {
      id: 'test_choice',
      title: 'Test',
      description: 'Desc',
      options: [{ id: 'opt1', label: 'Opt 1', consequences: [] }],
      cancelable: true,
    };

    const onSelect = vi.fn();
    const onCancel = vi.fn();

    modal.open(choice, engine, onSelect, onCancel);

    const cancelBtn = document.getElementById('btn-choice-cancel');
    expect(cancelBtn).not.toBeNull();
    cancelBtn?.click();

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();
    expect(modal.isOpen).toBe(false);
  });
});

const keydown = (code: string, key = code) => new KeyboardEvent('keydown', { code, key, repeat: false, cancelable: true });

/**
 * A choice opens only in game, so it takes keys only through the modal stack, which
 * InputHandler's window listener routes to (ARCHITECTURE.md §6). Its own window listener
 * was a second path, and because the stack entry had no handleKeyDown, the stack's default
 * Escape pop closed every choice — even one that cannot be cancelled — without onCancel.
 */
describe('ChoiceModal input through the modal stack', () => {
  let keydownListeners: number;
  let input: InputHandler;
  let engine: GameEngine;
  let modal: ChoiceModal;
  let closed: ReturnType<typeof vi.fn<() => void>>;
  let onSelect: ReturnType<typeof vi.fn<(optionId: string) => void>>;
  let onCancel: ReturnType<typeof vi.fn<() => void>>;

  const choice = (cancelable: boolean): ChoiceDefinition => ({
    id: 'crossroads',
    title: 'Crossroads',
    description: 'Pick a road.',
    options: [
      { id: 'left', label: 'Left', consequences: [] },
      { id: 'right', label: 'Right', consequences: [] },
    ],
    cancelable,
  });

  beforeEach(() => {
    installDom();
    // Counts the window keydown listeners added from here on (InputHandler's, built below).
    keydownListeners = 0;
    const addListener = window.addEventListener.bind(window);
    vi.spyOn(window, 'addEventListener').mockImplementation(((type: string, ...rest: unknown[]) => {
      if (type === 'keydown') keydownListeners++;
      (addListener as (...a: unknown[]) => void)(type, ...rest);
    }) as typeof window.addEventListener);

    engine = new GameEngine({
      map: new GameMap(10, 10, TILES.FLOOR),
      player: new Player({ position: { x: 5, y: 5 }, stats: { hp: 30, maxHp: 30, attack: 5, defense: 2 } }),
    });
    input = new InputHandler(engine, vi.fn());

    // Wired as main.ts wires it: the closed callback removes the stack entry.
    closed = vi.fn(() => {
      input.modalStack.remove('choice');
    });
    modal = new ChoiceModal(closed);
    onSelect = vi.fn<(optionId: string) => void>();
    onCancel = vi.fn<() => void>();
  });

  afterEach(() => {
    input.destroy();
    vi.restoreAllMocks();
    removeDom();
  });

  const openAsMainDoes = (cancelable: boolean) => {
    modal.open(choice(cancelable), engine, onSelect, onCancel);
    (modal as any).openedAt = 0; // past the open debounce
    input.modalStack.push(modal);
  };
  const overlay = () => document.getElementById('choice-modal-overlay') as HTMLElement;

  it('holds one stack entry and adds no window keydown listener of its own', () => {
    openAsMainDoes(true);

    expect(input.modalStack.getStackIds()).toEqual(['choice']);
    expect(keydownListeners).toBe(1); // InputHandler's
  });

  it('ignores number keys, so number-pad movement cannot pick an option', () => {
    openAsMainDoes(true);
    const handle = vi.spyOn(modal, 'handleKeyDown');

    window.dispatchEvent(keydown('Digit2', '2'));
    window.dispatchEvent(keydown('Numpad1', '1'));

    expect(handle).toHaveBeenCalledTimes(2);
    expect(onSelect).not.toHaveBeenCalled();
    expect(modal.isOpen).toBe(true);
  });

  it('opens with the first option highlighted, so Enter alone confirms it', () => {
    openAsMainDoes(true);
    window.dispatchEvent(keydown('Enter'));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith('left');
  });

  it('swallows keys in flight when it opens', () => {
    modal.open(choice(true), engine, onSelect, onCancel);
    input.modalStack.push(modal);
    window.dispatchEvent(keydown('ArrowDown'));
    window.dispatchEvent(keydown('Enter'));
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('moves focus with the arrows and selects the focused option on Enter', () => {
    openAsMainDoes(true);

    window.dispatchEvent(keydown('ArrowDown'));
    expect(onSelect).not.toHaveBeenCalled();
    window.dispatchEvent(keydown('Enter'));

    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith('right');
    expect(input.modalStack.isEmpty()).toBe(true);
  });

  it('cancels a cancelable choice on Escape through its onCancel, once', () => {
    openAsMainDoes(true);

    window.dispatchEvent(keydown('Escape'));

    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled();
    expect(closed).toHaveBeenCalledTimes(1);
    expect(overlay().style.display).toBe('none');
    expect(input.modalStack.isEmpty()).toBe(true);
  });

  it('keeps a choice that cannot be cancelled open on Escape', () => {
    openAsMainDoes(false);

    window.dispatchEvent(keydown('Escape'));

    expect(onCancel).not.toHaveBeenCalled();
    expect(modal.isOpen).toBe(true);
    expect(overlay().style.display).toBe('flex');
    expect(input.modalStack.getStackIds()).toEqual(['choice']);

    window.dispatchEvent(keydown('Enter'));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith('left');
    expect(input.modalStack.isEmpty()).toBe(true);
  });

  it('keeps gameplay keys from the simulation while open', () => {
    openAsMainDoes(true);
    const turn = engine.turnCount;
    const pos = { x: engine.player.x, y: engine.player.y };

    window.dispatchEvent(keydown('KeyL', 'l'));
    window.dispatchEvent(keydown('Period', '.'));

    expect(engine.turnCount).toBe(turn);
    expect({ x: engine.player.x, y: engine.player.y }).toEqual(pos);
    expect(modal.isOpen).toBe(true);
  });

  // The stack clears isOpen before it calls close(); the overlay must still hide.
  it('hides when the modal stack closes it, running the closed callback once and answering nothing', () => {
    openAsMainDoes(true);

    input.modalStack.closeAll();

    expect(overlay().style.display).toBe('none');
    expect(modal.isOpen).toBe(false);
    expect(closed).toHaveBeenCalledTimes(1);
    expect(onSelect).not.toHaveBeenCalled(); // the run's end closes the stack: a choice stays unanswered
    expect(onCancel).not.toHaveBeenCalled();
  });
});
