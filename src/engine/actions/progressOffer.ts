import type { GameEngine } from '../engine';
import type { Player } from '../entities/player';
import type { ChoiceDefinition } from '../types/choice';
import { ExecuteChoiceAction } from './choiceAction';
import { openChoice } from './tileMeeting';

/** The `<id>_offered` flags of choices whose window opened and has had no answer yet. */
const unanswered = new WeakMap<GameEngine, Set<string>>();

/**
 * Opens a choice that comes once (a story trigger's, a milestone's) and marks it offered.
 * True when a window opened. Until the player answers or steps away, a save leaves the mark
 * out (`unansweredOffers`), so the loaded run offers the choice again on the next step.
 */
export function offerOnce(engine: GameEngine, hero: Player, triggerId: string, choice: ChoiceDefinition): boolean {
  const offeredFlag = `${triggerId}_offered`;
  engine.setWorldFlag(offeredFlag, true);
  if (!engine.onChoiceInteract) {
    engine.log(`You stand before ${choice.title}. It awaits your decision.`);
    return false;
  }
  const waiting = unanswered.get(engine) ?? new Set<string>();
  unanswered.set(engine, waiting.add(offeredFlag));
  openChoice(
    engine,
    choice,
    (optionId) => {
      waiting.delete(offeredFlag);
      engine.handlePlayerAction(new ExecuteChoiceAction(hero, choice, optionId));
    },
    () => waiting.delete(offeredFlag)
  );
  return true;
}

/** The offered flags a save must not carry: their choice is still waiting for its answer. */
export function unansweredOffers(engine: GameEngine): Iterable<string> {
  return unanswered.get(engine) ?? [];
}
