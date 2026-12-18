import type { GameEngine } from '../engine';
import type { Entity } from '../entities/entity';
import type { Player } from '../entities/player';
import { altarWaitReason, getAltarDefinition, isAltarSpent } from '../magic/altars';
import { stepOntoLearningStone } from '../magic/learningStones';
import { formatMagicMessage } from '../magic/magicConfig';
import { evaluatePredicate } from '../predicates/predicateEvaluator';
import { getRunningTimedEvents } from '../quest/timedEvents';
import { StatusHandlerRegistry } from '../status/statusHandlers';
import { HOLD_STATUSES, type StatusEffect } from '../status/types';
import { ExecuteChoiceAction } from './choiceAction';

/** The engines with a choice window open: opened and not yet answered or stepped away from. */
const windowOpen = new WeakSet<GameEngine>();

/**
 * Opens a choice through presentation's `onChoiceInteract`, inside its own failure boundary (§4),
 * and marks a window open until it is answered or stepped away from (`choiceWindowOpen`).
 */
export function openChoice(engine: GameEngine, ...[choice, onSelect, onCancel]: Parameters<NonNullable<GameEngine['onChoiceInteract']>>): void {
  const open = engine.onChoiceInteract;
  if (!open) return;
  windowOpen.add(engine);
  const settle = () => windowOpen.delete(engine);
  engine.notifyPresentation('onChoiceInteract', () =>
    open(
      choice,
      (optionId) => {
        settle();
        onSelect(optionId);
      },
      () => {
        settle();
        onCancel?.();
      }
    )
  );
}

/**
 * Whether a choice window waits for the player. A window closed some other way (the run ended)
 * leaves the mark, so a step clears it (`forgetChoiceWindow`): the hero cannot step while one is open.
 */
export function choiceWindowOpen(engine: GameEngine): boolean {
  return windowOpen.has(engine);
}

export function forgetChoiceWindow(engine: GameEngine): void {
  windowOpen.delete(engine);
}

/**
 * What the tile the hero stands on offers: a learning stone's card, an altar's rite, a choice.
 * True when it opened a choice. `turnsToPass` is 1 on a step, whose turn passes before a choice
 * is answered, and 0 as a hold ends, once its turn is counted.
 */
export function meetTile(engine: GameEngine, hero: Player, turnsToPass = 1): boolean {
  const { x, y } = hero;
  const tile = engine.map.getTile(x, y);
  const handlerId = tile?.interactionHandlerId ?? tile?.type;
  // A learning stone, its shard in hand: the presentation layer opens its card on the event.
  if (stepOntoLearningStone(engine, x, y) || !handlerId) return false;

  // Spell altar (manifest.magic.altars): the presentation layer opens its rite on this event.
  const altar = getAltarDefinition(engine, handlerId);
  if (altar) {
    const wait = altarWaitReason(altar, engine.player);
    if (isAltarSpent(engine, x, y)) {
      engine.log(formatMagicMessage(altar.spentMessage, { altar: altar.name }));
    } else if (wait) {
      engine.log(wait);
    } else {
      engine.log(`You stand before ${altar.name}.`);
      engine.emitGameEvent({ type: 'altar_reached', turn: engine.turnCount, actorId: hero.id, data: { altarId: altar.id, x, y } });
    }
    return false;
  }

  // Generic tile-triggered choice (ARCHITECTURE.md §3): any tile whose
  // interactionHandlerId matches a manifest.choices key becomes an interactive
  // decision point, with zero campaign-specific names baked into engine code.
  const choiceDef = engine.manifest?.choices?.[handlerId];
  if (!choiceDef) return false;
  const resolved = choiceDef.resolvedStates?.find((state) => {
    if (state.flag !== undefined) return engine.getWorldFlag(state.flag);
    if (state.timedEventEnding !== undefined) return getRunningTimedEvents(engine).some((e) => e.id === state.timedEventEnding && e.turnsRemaining <= turnsToPass);
    return !!state.when && evaluatePredicate(state.when, engine.worldState);
  });
  if (resolved?.message) {
    engine.log(resolved.message);
    return false;
  }
  if (engine.getWorldFlag(`${handlerId}_resolved`)) return false;
  if (!engine.onChoiceInteract) {
    engine.log(`You stand before ${choiceDef.title}. It awaits your decision.`);
    return false;
  }
  // Stepping away keeps the step a paid turn: it already advanced the world, and a
  // refund let the hero act again before the monsters answered it (and broke replay).
  openChoice(engine, choiceDef, (optionId: string) => {
    if (!choiceDef.options.find((o) => o.id === optionId)?.keepsOpen) {
      engine.setWorldFlag(`${handlerId}_resolved`, true);
    }
    engine.handlePlayerAction(new ExecuteChoiceAction(hero, choiceDef, optionId));
  });
  return true;
}

/**
 * Puts off `meetTile` until the hero's holds end: a held hero's answer would be a forced pass,
 * and lost. The tile is kept on the hold itself, so a save made in between keeps it too.
 */
export function meetTileAfterHold(hero: Player): void {
  for (const effect of hero.statusManager.getAll()) {
    if (HOLD_STATUSES.includes(effect.type)) effect.data = { ...effect.data, tileX: hero.x, tileY: hero.y };
  }
}

function onHoldEnd(entity: Entity, effect: StatusEffect, engine: GameEngine): void {
  const hero = engine.player;
  if (entity !== hero || !hero.isAlive()) return;
  if (effect.data?.tileX !== hero.x || effect.data.tileY !== hero.y) return;
  if (hero.statusManager.isHeld()) meetTileAfterHold(hero); // another hold outlives this one
  else meetTile(engine, hero, 0);
}

function registerHoldEnds(): void {
  for (const hold of HOLD_STATUSES) {
    StatusHandlerRegistry.register(hold, { ...StatusHandlerRegistry.get(hold), onEnd: onHoldEnd });
  }
}

registerHoldEnds();
StatusHandlerRegistry.addDefaultRegistrar(registerHoldEnds);
