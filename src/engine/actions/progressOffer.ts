import type { GameEngine } from '../engine';
import type { Player } from '../entities/player';
import { evaluatePredicate } from '../predicates/predicateEvaluator';
import { isPrologueHoldingChoices } from '../quest/prologue';
import type { ChoiceDefinition } from '../types/choice';
import type { StoryChoiceTrigger } from '../types/manifest';
import { ExecuteChoiceAction } from './choiceAction';
import { openChoice } from './tileMeeting';

/** The `<id>_offered` flags of choices whose window opened and has had no answer yet. */
const unanswered = new WeakMap<GameEngine, Set<string>>();

/**
 * Opens a choice that comes once (a story trigger's, a milestone's) and marks it offered.
 * True when a window opened. Until the player answers or steps away, a save leaves the mark
 * out (`unansweredOffers`), so the loaded run offers the choice again on the next step.
 */
function offerOnce(engine: GameEngine, hero: Player, triggerId: string, choice: ChoiceDefinition): boolean {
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

/** Offers the first of these that is due and not yet offered, if any. True when its window opened. */
function offerFirstDue<T extends { id: string; choiceId: string }>(engine: GameEngine, hero: Player, triggers: readonly T[] | undefined, isDue: (trigger: T) => boolean): boolean {
  for (const trigger of triggers ?? []) {
    if (!isDue(trigger) || engine.getWorldFlag(`${trigger.id}_offered`)) continue;
    const choice = engine.manifest?.choices?.[trigger.choiceId];
    if (choice) return offerOnce(engine, hero, trigger.id, choice);
  }
  return false;
}

/** Whether a story trigger's kills and predicate are met. The first kill sets its progress flag, once. */
function storyChoiceDue(engine: GameEngine, trigger: StoryChoiceTrigger): boolean {
  const kills = trigger.monsterDefinitionId ? engine.compendium.getEntry(trigger.monsterDefinitionId).kills : 0;
  if (trigger.progressStartFlag && kills >= 1 && !engine.getWorldFlag(trigger.progressStartFlag)) {
    engine.setWorldFlag(trigger.progressStartFlag, true);
    if (trigger.progressStartMessage) engine.log(trigger.progressStartMessage);
  }
  return kills >= (trigger.killsRequired ?? 0) && (!trigger.when || evaluatePredicate(trigger.when, engine.worldState));
}

/**
 * The choices the hero's progress has earned (ARCHITECTURE.md §3), checked every player move
 * rather than on a tile, since the condition is progress, not location: story triggers (kills),
 * then level milestones (cotw's Saga perks), then attribute milestones. The last are not checked
 * inside `Player.allocateAttribute`: that is a pure mutator with no engine handle and must not gain
 * one, and a choice would open on top of the still-open level-up modal.
 *
 * `choiceOpened` says the tile already opened one, which holds the milestones back. A run that
 * just ended (the victory portal) offers none; a prologue's scene and its aftermath hold them
 * until they are over, so a milestone never breaks into them.
 */
export function offerProgressChoices(engine: GameEngine, hero: Player, choiceOpened: boolean): void {
  if (engine.gameState && engine.gameState.runStatus !== 'active') return;
  if (isPrologueHoldingChoices(engine.worldState, engine.manifest?.prologue, engine.currentFloor)) return;

  const { storyChoiceTriggers, levelMilestones, attributeMilestones } = engine.manifest ?? {};
  const storyOpened = offerFirstDue(engine, hero, storyChoiceTriggers, (t) => storyChoiceDue(engine, t));
  if (choiceOpened || storyOpened) return;
  const levelOpened = offerFirstDue(engine, hero, levelMilestones, (m) => hero.level >= m.level && (!m.when || evaluatePredicate(m.when, engine.worldState)));
  if (levelOpened) return;
  offerFirstDue(engine, hero, attributeMilestones, (m) => hero[m.attribute] >= m.threshold);
}
