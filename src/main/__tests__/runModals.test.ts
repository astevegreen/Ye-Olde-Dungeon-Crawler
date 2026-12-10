import { describe, it, expect, vi } from 'vitest';
import { getAltarDefinition, PerformAltarRiteAction, type GameEngine, type GameEvent } from '../../engine';
import type { AltarModal } from '../../ui/altarModal';
import type { ChoiceModal } from '../../ui/choiceModal';
import type { LearningStoneCard } from '../../ui/learningStoneCard';
import type { MasteryChoiceModal } from '../../ui/masteryChoiceModal';
import type { ModalStackManager } from '../../ui/modalStack';
import type { RuneOfReturnDiscoveryModal } from '../../ui/runeOfReturnDiscoveryModal';
import { createRunModals } from '../runModals';

vi.mock('../../engine', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../engine')>()),
  getAltarDefinition: vi.fn(),
}));

const engine = { player: { id: 'hero' }, handlePlayerAction: vi.fn() } as unknown as GameEngine;
const event = (type: string, extra: Record<string, unknown> = {}) => ({ type, turn: 1, ...extra }) as unknown as GameEvent;

function setup(withStack = true) {
  const stack = { push: vi.fn() };
  const m = {
    choiceModal: { open: vi.fn() },
    altarModal: { id: 'altar', open: vi.fn() },
    runeDiscoveryModal: { id: 'rune', open: vi.fn(), setModalStack: vi.fn() },
    stoneCard: { id: 'stone', open: vi.fn(), isOpen: false },
    masteryModal: { enqueue: vi.fn() },
  };
  const deps = {
    choiceModal: m.choiceModal as unknown as ChoiceModal,
    altarModal: m.altarModal as unknown as AltarModal,
    runeDiscoveryModal: m.runeDiscoveryModal as unknown as RuneOfReturnDiscoveryModal,
    stoneCard: m.stoneCard as unknown as LearningStoneCard,
    masteryModal: m.masteryModal as unknown as MasteryChoiceModal,
    modalStack: () => (withStack ? (stack as unknown as ModalStackManager) : undefined),
    pushModal: vi.fn(),
    popModal: vi.fn(),
    render: vi.fn(),
    showPendingMastery: vi.fn(),
    afterChoice: vi.fn(),
    afterRite: vi.fn(),
  };
  return { modals: createRunModals(deps), deps, m, stack };
}

describe('createRunModals', () => {
  it.each([
    ['picks an option', 0, ['opt-a']],
    ['cancels', 1, []],
  ])('a story choice the player %s: the dialog leaves the stack and the HUD refreshes', (_, callbackIndex, args) => {
    const { modals, deps, m, stack } = setup();
    const onOption = vi.fn();
    const onCancel = vi.fn();
    modals.choiceHandler(engine)({ id: 'c' } as never, onOption, onCancel);
    expect(stack.push).toHaveBeenCalledWith(m.choiceModal);
    const callbacks = m.choiceModal.open.mock.calls[0].slice(2) as Array<(...a: unknown[]) => void>;
    callbacks[callbackIndex](...args);
    expect(deps.popModal).toHaveBeenCalledWith('choice');
    expect(callbackIndex === 0 ? onOption : onCancel).toHaveBeenCalledWith(...args);
    expect(deps.afterChoice).toHaveBeenCalledTimes(1);
  });

  it("opens the rune's discovery on the stack, and its close offers a waiting mastery", () => {
    const { modals, deps, m, stack } = setup();
    modals.openRuneDiscovery(engine);
    expect(m.runeDiscoveryModal.setModalStack).toHaveBeenCalledWith(stack);
    expect(deps.pushModal).toHaveBeenCalledWith('rune', m.runeDiscoveryModal);
    (m.runeDiscoveryModal.open.mock.calls[0][1] as () => void)();
    expect(deps.popModal).toHaveBeenCalledWith('rune');
    expect(deps.showPendingMastery).toHaveBeenCalled();
  });

  it('opens the discovery bare before any modal stack exists', () => {
    const { modals, deps, m } = setup(false);
    modals.openRuneDiscovery(engine);
    expect(m.runeDiscoveryModal.open).toHaveBeenCalledWith(engine);
    expect(deps.pushModal).not.toHaveBeenCalled();
  });

  it("performs an altar's rite as a player action, then refreshes the HUD", () => {
    vi.mocked(getAltarDefinition).mockReturnValue({ id: 'altar-1' } as never);
    const { modals, deps, m, stack } = setup();
    modals.openAltar(engine, event('altar_reached', { data: { altarId: 'altar-1', x: 4, y: 5 } }));
    expect(stack.push).toHaveBeenCalledWith(m.altarModal);
    (m.altarModal.open.mock.calls[0][2] as (r: unknown) => void)({ kind: 'bless' });
    expect(deps.popModal).toHaveBeenCalledWith('altar');
    const action = vi.mocked(engine.handlePlayerAction).mock.calls[0][0] as PerformAltarRiteAction;
    expect(action).toBeInstanceOf(PerformAltarRiteAction);
    expect(action).toMatchObject({ altarId: 'altar-1', x: 4, y: 5 });
    expect(deps.afterRite).toHaveBeenCalledWith(engine);
  });

  it('opens no altar dialog for an altar the pack does not define', () => {
    vi.mocked(getAltarDefinition).mockReturnValue(undefined);
    const { modals, deps, m, stack } = setup();
    modals.openAltar(engine, event('altar_reached', { data: { altarId: 'gone' } }));
    expect(m.altarModal.open).not.toHaveBeenCalled();
    expect(stack.push).not.toHaveBeenCalled();
    expect(deps.render).not.toHaveBeenCalled();
  });

  it('queues an unlocked mastery with its four facts, and offers it', () => {
    const { modals, deps, m } = setup();
    const unlocked = event('mastery_unlocked', { scope: 'weapon', masteryId: 'axe', name: 'Axe', kills: 50, data: {} });
    modals.queueMastery(unlocked as Extract<GameEvent, { type: 'mastery_unlocked' }>);
    expect(m.masteryModal.enqueue).toHaveBeenCalledWith({ scope: 'weapon', masteryId: 'axe', name: 'Axe', kills: 50 });
    expect(deps.showPendingMastery).toHaveBeenCalledTimes(1);
  });
});
