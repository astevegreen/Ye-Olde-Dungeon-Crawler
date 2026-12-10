import {
  getAltarDefinition,
  learningStoneCard,
  PerformAltarRiteAction,
  type GameEngine,
  type GameEvent,
} from '../engine';
import type { AltarModal } from '../ui/altarModal';
import type { ChoiceModal } from '../ui/choiceModal';
import type { LearningStoneCard } from '../ui/learningStoneCard';
import type { MasteryChoiceModal } from '../ui/masteryChoiceModal';
import type { ModalStackManager } from '../ui/modalStack';
import type { RuneOfReturnDiscoveryModal } from '../ui/runeOfReturnDiscoveryModal';
import type { LegacyModal } from './modalAdapter';

interface RunModalsDeps {
  choiceModal: ChoiceModal;
  altarModal: AltarModal;
  runeDiscoveryModal: RuneOfReturnDiscoveryModal;
  stoneCard: LearningStoneCard;
  masteryModal: MasteryChoiceModal;
  /** The input handler's modal stack, once the first run has built it (§6). */
  modalStack: () => ModalStackManager | undefined;
  pushModal: (id: string, target: LegacyModal) => void;
  popModal: (id: string) => void;
  render: () => void;
  /** Shows a queued mastery choice once nothing drawn above it is open. */
  showPendingMastery: () => void;
  /** The HUD after a story choice: the header's renown and title may have changed. */
  afterChoice: () => void;
  /** The HUD after an altar's rite: spells, sidebar and header, then the rite's effects. */
  afterRite: (engine: GameEngine) => void;
}

/** The dialogs the engine opens on a run: its story choices, and those its domain events call for. */
export function createRunModals(deps: RunModalsDeps) {
  const { choiceModal, altarModal, runeDiscoveryModal, stoneCard, masteryModal, pushModal, popModal, render } = deps;

  return {
    /** The engine's `onChoiceInteract`: the choice dialog, on the modal stack. */
    choiceHandler(engine: GameEngine): NonNullable<GameEngine['onChoiceInteract']> {
      return (choice, onOptionSelected, onCancel) => {
        choiceModal.open(
          choice,
          engine,
          (optionId) => {
            popModal('choice');
            onOptionSelected(optionId);
            deps.afterChoice();
          },
          () => {
            popModal('choice');
            if (onCancel) onCancel();
            deps.afterChoice();
          }
        );
        deps.modalStack()?.push(choiceModal);
        render();
      };
    },

    /** The Rune of Return's discovery, on the modal stack once one exists; its close offers a waiting mastery. */
    openRuneDiscovery(engine: GameEngine): void {
      const stack = deps.modalStack();
      if (stack) {
        runeDiscoveryModal.setModalStack(stack);
        runeDiscoveryModal.open(engine, () => {
          popModal(runeDiscoveryModal.id);
          render();
          deps.showPendingMastery();
        });
        pushModal(runeDiscoveryModal.id, runeDiscoveryModal);
      } else {
        runeDiscoveryModal.open(engine);
      }
      render();
    },

    /** The learning stone underfoot: its card, unless one is open already. */
    openLearningStone(engine: GameEngine): void {
      const card = learningStoneCard(engine);
      if (card && !stoneCard.isOpen) {
        stoneCard.open(card);
        pushModal(stoneCard.id, stoneCard);
      }
    },

    /** A spell altar underfoot: its rite; performing it is a replayable player action. */
    openAltar(engine: GameEngine, event: GameEvent): void {
      const altar = getAltarDefinition(engine, String(event.data?.altarId ?? ''));
      const x = Number(event.data?.x);
      const y = Number(event.data?.y);
      if (!altar) return;
      altarModal.open(
        engine,
        altar,
        (request) => {
          popModal(altarModal.id);
          engine.handlePlayerAction(new PerformAltarRiteAction(engine.player, altar.id, x, y, request));
          deps.afterRite(engine);
        },
        () => {
          popModal(altarModal.id);
          render();
        }
      );
      deps.modalStack()?.push(altarModal);
      render();
    },

    /** An unlocked mastery: queued, and shown once nothing drawn above it is open. */
    queueMastery(event: Extract<GameEvent, { type: 'mastery_unlocked' }>): void {
      masteryModal.enqueue({
        scope: event.scope,
        masteryId: event.masteryId,
        name: event.name,
        kills: event.kills,
      });
      deps.showPendingMastery();
    },
  };
}
